import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildSetSubpartPivotScript,
  buildValidateArticulationScript,
} from "../src/blender/articulationRigScript.ts";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import {
  PBR_PRESET_NAMES,
  buildApplyPbrPresetScript,
  buildBakePbrTexturesScript,
} from "../src/blender/pbrBakeScript.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "../src/blender/renderRigScript.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import { ARTICULATED_PROP_CONTROLLER_LUAU } from "../src/roblox/articulationRuntime.ts";
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

test("Milestone 2 generates valid Blender pivot, articulation, PBR preset, and Cycles bake scripts", () => {
  const pivotScript = buildSetSubpartPivotScript({
    objectName: "ScramCover_Glass",
    mode: "back_bottom_hinge",
  });
  assert.ok(pivotScript.includes("back_bottom_hinge"));
  assert.ok(pivotScript.includes("Matrix.Translation(-local_delta)"));

  const valScript = buildValidateArticulationScript([
    { objectName: "ScramCover_Glass", motionType: "hinge", axis: "X", minRange: 0, maxRange: 105 },
  ]);
  assert.ok(valScript.includes("distanceFromBoundsMeters"));

  assert.equal(PBR_PRESET_NAMES.length, 10);
  const presetScript = buildApplyPbrPresetScript({
    objectNames: ["ReactorConsole_Base"],
    preset: "hazard_stripes",
    wearIntensity: 0.4,
  });
  assert.ok(presetScript.includes("ShaderNodeTexWave"));
  assert.ok(presetScript.includes("ShaderNodeAmbientOcclusion"));

  const bakeScript = buildBakePbrTexturesScript({
    assetName: "ReactorConsole",
    objectNames: ["ReactorConsole_Base"],
    outputDir: "/tmp/envelope-bake-test",
    resolution: 1024,
    samples: 16,
    repackUvs: true,
  });
  assert.ok(bakeScript.includes("route_socket_to_emission"));
  assert.ok(bakeScript.includes("bpy.ops.object.bake(type='EMIT')"));
  assert.ok(bakeScript.includes("bpy.ops.object.bake(type='NORMAL')"));
  assert.ok(ARTICULATED_PROP_CONTROLLER_LUAU.includes("--!strict"));
  assert.ok(ARTICULATED_PROP_CONTROLLER_LUAU.includes("EnvelopeArticulationJson"));
});

test("Milestone 2 MCP tools run pivot snap, articulation audit, PBR preset, Cycles bake, and Luau runtime install", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-m2-"));
  try {
    const config = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    });
    const layoutManager = new LayoutManager(path.join(tmp, "layout.json"));

    const fakeBlender: BlenderExecutor = {
      async ping() {
        return true;
      },
      async getSceneInfo() {
        return { objects: ["ReactorConsole_Base", "Lever_Rod1"] };
      },
      async executePython(code: string) {
        if (code.includes("newOriginMeters")) {
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({
            objectName: "Lever_Rod1",
            mode: "bottom_center",
            newOriginMeters: [0.1, -0.2, 0.9],
            boundsMinMeters: [0, -0.25, 0.9],
            boundsMaxMeters: [0.2, -0.15, 1.2],
          })}\n${ENVELOPE_JSON_END}`;
        }
        if (code.includes("distanceFromBoundsMeters")) {
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({
            ok: true,
            checks: [
              {
                objectName: "Lever_Rod1",
                motionType: "hinge",
                exists: true,
                isSeparateMesh: true,
                scaleApplied: true,
                originMeters: [0.1, -0.2, 0.9],
                distanceFromBoundsMeters: 0,
                warnings: [],
              },
            ],
          })}\n${ENVELOPE_JSON_END}`;
        }
        if (code.includes("appliedTo")) {
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({
            material: "Mat_brushed_steel",
            preset: "brushed_steel",
            appliedTo: ["ReactorConsole_Base"],
          })}\n${ENVELOPE_JSON_END}`;
        }
        if (code.includes("bakedMaterial")) {
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({
            resolution: 1024,
            outputDir: path.join(tmp, "bakes"),
            objectsBaked: ["ReactorConsole_Base"],
            bakedMaterial: "ReactorConsole_BakedPBR",
            maps: {
              baseColor: path.join(tmp, "bakes/baseColor.png"),
              roughness: path.join(tmp, "bakes/roughness.png"),
              metallic: path.join(tmp, "bakes/metallic.png"),
              normal: path.join(tmp, "bakes/normal.png"),
            },
          })}\n${ENVELOPE_JSON_END}`;
        }
        if (code.includes("export_scene")) {
          const m = /EXPORT_PATH = ("[^"]+")/.exec(code);
          const fp = m ? (JSON.parse(m[1]!) as string) : path.join(tmp, "out.glb");
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, Buffer.from("glTF-mock-baked"));
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({ exportPath: fp, objects: ["ReactorConsole_Base", "Lever_Rod1"], bytes: 15 })}\n${ENVELOPE_JSON_END}`;
        }
        return "ok";
      },
    };

    const studioCalls: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const fakeStudio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getLatestSnapshot: () => undefined,
      getRecentLogs: () => [],
      getActivePlaceInfo: () => ({ placeId: "1", placeName: "TestPlace", activeStyleId: "medium-realism" }),
      setActiveStyle: () => {},
      sendCommand: async (type, payload = {}) => {
        studioCalls.push({ type, payload });
        return { ok: true };
      },
    };

    const mcp = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager,
      blender: fakeBlender,
      studio: fakeStudio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json")), path.join(tmp, "q.json")),
    });

    // 1. Declare articulated standard prop for quick pipeline test
    const decl = await mcp.callToolByName("declare_assets", {
      assets: [
        {
          name: "ControlValveBox",
          description: "Wall valve box with hinged lever",
          tier: "standard",
          role: "hero",
          blenderObjects: ["ReactorConsole_Base", "Lever_Rod1"],
          articulatedSubParts: [
            {
              objectName: "Lever_Rod1",
              motionType: "hinge",
              axis: "X",
              minRange: -40,
              maxRange: 40,
              defaultValue: 0,
            },
          ],
        },
      ],
    });
    assert.ok(!decl.isError);
    const assetId = (JSON.parse(decl.content[0]!.type === "text" ? decl.content[0]!.text : "{}") as {
      declared: Array<{ id: string }>;
    }).declared[0]!.id;

    // 2. Pivot snap + articulation validation
    const piv = await mcp.callToolByName("blender_set_subpart_pivot", {
      objectName: "Lever_Rod1",
      mode: "bottom_center",
    });
    assert.ok(!piv.isError);

    const val = await mcp.callToolByName("blender_validate_articulation", { assetId });
    assert.ok(!val.isError);
    assert.equal(JSON.parse(val.content[0]!.type === "text" ? val.content[0]!.text : "{}").ok, true);

    // 3. Apply PBR preset + Bake Cycles PBR maps
    const pbr = await mcp.callToolByName("blender_apply_pbr_preset", {
      objectNames: ["ReactorConsole_Base"],
      preset: "brushed_steel",
    });
    assert.ok(!pbr.isError);

    const bake = await mcp.callToolByName("blender_bake_pbr_textures", {
      assetId,
      objectNames: ["ReactorConsole_Base"],
      resolution: 1024,
    });
    assert.ok(!bake.isError);
    assert.equal(pipeline.getAsset(assetId)?.pbrBake?.resolution, 1024);

    // 4. Install ArticulatedPropController Luau runtime in Studio
    const runtime = await mcp.callToolByName("studio_install_articulation_runtime", {});
    assert.ok(!runtime.isError);
    assert.equal(studioCalls[0]?.type, "write_script");
    assert.equal(
      studioCalls[0]?.payload.path,
      "ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController",
    );

    // 5. Export attaches EnvelopeArticulationJson automatically to Studio placement!
    const exp = await mcp.callToolByName("export_asset_to_roblox", { assetId });
    assert.ok(!exp.isError);
    const placement = studioCalls.find((c) => c.type === "place_staging_placeholder");
    assert.ok(placement);
    assert.ok(String(placement.payload.articulationJson).includes("Lever_Rod1"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
