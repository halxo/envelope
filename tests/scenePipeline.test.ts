import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "../src/blender/renderRigScript.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import type { SceneCritiquePassRecord } from "../src/core/types.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import type { SceneCritic } from "../src/gemini/sceneCritic.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";
import { ScenePipeline } from "../src/world/scenePipeline.ts";

test("ScenePipeline executes 4-angle Blender scene render rig, Gemini critique, and MCP anchor placement", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-scene-"));
  try {
    const config = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");

    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const layoutManager = new LayoutManager(path.join(tmp, "layout.json"));
    const fakeSceneCritic = {
      async critiqueScene(params) {
        const record: SceneCritiquePassRecord = {
          passNumber: params.passNumber,
          layoutId: params.layout.id,
          worldName: params.layout.worldName,
          styleId: params.layout.styleId,
          timestamp: new Date().toISOString(),
          modelUsed: "gemini-scene-mock",
          score: 91,
          verdict: "approved",
          summary: "Control room shell is well-enclosed with clear sightline to console and core.",
          weakPoints: [],
          renders: params.renders,
          sceneStats: params.sceneStats,
          styleReferenceIdsUsed: ["medium-realism-lantern"],
        };
        return record;
      },
    } as SceneCritic;

    const scenePipeline = new ScenePipeline(fakeSceneCritic, {
      storePath: path.join(tmp, "scene-critiques.json"),
      rendersRoot: path.join(tmp, "scene-renders"),
    });

    const fakeBlender: BlenderExecutor = {
      async ping() {
        return true;
      },
      async getSceneInfo() {
        return { objects: ["ControlRoom_Shell", "ReactorConsole"] };
      },
      async executePython(code: string) {
        if (code.includes("export_scene")) {
          const m = /EXPORT_PATH = ("[^"]+")/.exec(code);
          const fp = m ? (JSON.parse(m[1]!) as string) : path.join(tmp, "out.glb");
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, Buffer.from("glTF-mock-binary"));
          return `${ENVELOPE_JSON_START}\n${JSON.stringify({ exportPath: fp, objects: ["ControlRoom_Shell"], bytes: 16 })}\n${ENVELOPE_JSON_END}`;
        }
        const m = /OUT_DIR = ("[^"]+")/.exec(code);
        const outDir = m ? (JSON.parse(m[1]!) as string) : tmp;
        fs.mkdirSync(outDir, { recursive: true });
        const angles = ["player_eye", "hero_three_quarter", "opposite_corner", "top_floorplan"] as const;
        const renders = angles.map((angle) => {
          const fp = path.join(outDir, `${angle}.png`);
          fs.writeFileSync(fp, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
          return { angle, filePath: fp };
        });
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({
          sceneStats: {
            meshObjectCount: 6,
            totalTriangles: 18400,
            boundingBoxStuds: [28, 24, 14],
          },
          renders,
        })}\n${ENVELOPE_JSON_END}`;
      },
    };

    const recordedStudioCommands: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const fakeStudio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getLatestSnapshot: () => undefined,
      getRecentLogs: () => [],
      getActivePlaceInfo: () => ({ placeId: "1", placeName: "Place1", activeStyleId: "medium-realism" }),
      setActiveStyle: () => {},
      sendCommand: async (type, payload = {}) => {
        recordedStudioCommands.push({ type, payload });
        return { ok: true, type };
      },
    };

    const mcp = createEnvelopeMcpServer({
      config,
      vault,
      pipeline: new AssetPipeline(new AssetCritic(vault), {
        storePath: path.join(tmp, "assets.json"),
        rendersRoot: path.join(tmp, "renders"),
      }),
      layoutManager,
      scenePipeline,
      blender: fakeBlender,
      studio: fakeStudio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json")), path.join(tmp, "queue.json")),
    });

    // 1. Declare valid spatial layout via MCP
    const layoutRes = await mcp.callToolByName("declare_world_layout", {
      worldName: "ReactorFacility",
      settingType: "indoor",
      rooms: [
        {
          id: "control_room",
          name: "Control Room",
          centerStuds: [0, 0, 0],
          sizeStuds: [28, 24, 14],
          environmentAssets: ["ControlRoom_Shell"],
        },
      ],
      spawnPoint: { roomId: "control_room", positionStuds: [0, 0, 8], lookAtStuds: [0, 3, -6] },
      anchors: [
        {
          id: "bunker_origin",
          roomId: "control_room",
          surface: "floor",
          positionStuds: [0, 0, 0],
          rotationDeg: [0, 90, 0],
          expectedAssetName: "CeilingLight",
        },
      ],
    });
    assert.ok(!layoutRes.isError);

    // 2. Scaffold anchors in Roblox Studio
    const scaffoldRes = await mcp.callToolByName("studio_scaffold_world_anchors", {});
    assert.ok(!scaffoldRes.isError);
    assert.equal(recordedStudioCommands[0]?.type, "scaffold_world_anchors");

    // 3. Run whole-scene visual critique
    const critiqueRes = await mcp.callToolByName("critique_assembled_scene", {});
    assert.ok(!critiqueRes.isError);
    const critiqueData = JSON.parse(critiqueRes.content[0]!.type === "text" ? critiqueRes.content[0]!.text : "{}") as {
      score: number;
      verdict: string;
    };
    assert.equal(critiqueData.score, 91);
    assert.equal(critiqueData.verdict, "approved");

    // 4. Declare dressing asset bound to anchorId -> export auto-snaps position & rotationDeg!
    const declRes = await mcp.callToolByName("declare_assets", {
      assets: [
        {
          name: "CeilingLight",
          description: "Industrial caged fixture",
          tier: "standard",
          role: "dressing",
          anchorId: "bunker_origin",
        },
      ],
    });
    const declared = JSON.parse(declRes.content[0]!.type === "text" ? declRes.content[0]!.text : "{}") as {
      declared: Array<{ id: string }>;
    };
    const expRes = await mcp.callToolByName("export_asset_to_roblox", {
      assetId: declared.declared[0]!.id,
    });
    assert.ok(!expRes.isError);
    const placementCmd = recordedStudioCommands.find((c) => c.type === "place_staging_placeholder");
    assert.ok(placementCmd);
    assert.equal(placementCmd.payload.parentPath, "Workspace.ReactorFacility");
    assert.deepEqual(placementCmd.payload.rotationDeg, [0, 90, 0]);
    assert.equal(placementCmd.payload.anchorId, "bunker_origin");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
