import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetLibrary } from "../src/blender/assetLibrary.ts";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import {
  HeadlessBlenderPool,
  type HeadlessRunnerFn,
} from "../src/blender/headlessWorkerPool.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "../src/blender/renderRigScript.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import type { CritiquePassRecord, EnvelopeConfig } from "../src/core/types.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { PromptRefiner } from "../src/gemini/promptRefiner.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import { validateLuauSyntax } from "../src/roblox/luauValidator.ts";
import { StudioBridgeServer, type StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import {
  WORLD_SYSTEMS_MODULES,
  WORLD_SYSTEMS_MODULE_NAMES,
  buildWorldZonesConfigLuau,
} from "../src/roblox/worldSystemsRuntime.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

function makeConcurrentFakeRunner(
  tempDir: string,
  state: { active: number; maxObserved: number },
): HeadlessRunnerFn {
  return async (params) => {
    state.active++;
    if (state.active > state.maxObserved) state.maxObserved = state.active;
    await new Promise((r) => setTimeout(r, 35));

    try {
      const code = params.pythonScript;
      if (code.includes("export_scene")) {
        const match = /EXPORT_PATH = ("[^"]+")/.exec(code);
        const exportPath = match ? (JSON.parse(match[1]!) as string) : path.join(tempDir, "out.glb");
        fs.mkdirSync(path.dirname(exportPath), { recursive: true });
        fs.writeFileSync(exportPath, Buffer.from("glTF-parallel-worker-binary"));
        return {
          stdout: `${ENVELOPE_JSON_START}\n${JSON.stringify({ exportPath, objects: ["ParallelMesh"], bytes: 27 })}\n${ENVELOPE_JSON_END}`,
          stderr: "",
          exitCode: 0,
        };
      }

      const dirMatch = /OUT_DIR = ("[^"]+")/.exec(code);
      const outDir = dirMatch ? (JSON.parse(dirMatch[1]!) as string) : tempDir;
      fs.mkdirSync(outDir, { recursive: true });

      const blendMatch = /SAVE_BLEND_PATH = ("[^"]+")/.exec(code);
      let blendSnapshotPath: string | null = null;
      if (blendMatch) {
        blendSnapshotPath = JSON.parse(blendMatch[1]!) as string;
        fs.mkdirSync(path.dirname(blendSnapshotPath), { recursive: true });
        fs.writeFileSync(blendSnapshotPath, Buffer.from("BLENDER-HEADLESS-SNAPSHOT"));
      }

      const angles = ["front", "back", "side_right", "three_quarter", "top", "wireframe"] as const;
      const renders = angles.map((angle) => {
        const fp = path.join(outDir, `${angle}.png`);
        fs.writeFileSync(fp, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        return { angle, filePath: fp };
      });

      return {
        stdout: `${ENVELOPE_JSON_START}\n${JSON.stringify({
          diagnostics: {
            objectNames: ["ParallelMesh"],
            triangleCount: 1850,
            vertexCount: 990,
            dimensionsMeters: [1.1, 0.7, 1.4],
            dimensionsStuds: [3.93, 2.5, 5.0],
            nonManifoldEdges: 0,
            invertedNormalFaces: 0,
            hasUvMap: true,
            materialCount: 4,
            originOffsetMeters: [0, 0, 0],
            warnings: [],
          },
          renders,
          blendSnapshotPath,
        })}\n${ENVELOPE_JSON_END}`,
        stderr: "",
        exitCode: 0,
      };
    } finally {
      state.active--;
    }
  };
}

function makeParallelCritic(): AssetCritic {
  return {
    async critiquePass(params) {
      const score = params.passNumber === 1 ? 74 : 91;
      const verdict = params.passNumber < params.asset.minPassesRequired ? "needs_revision" : "approved";
      const record: CritiquePassRecord = {
        passNumber: params.passNumber,
        timestamp: new Date().toISOString(),
        modelUsed: "gemini-3.5-flash-lite-mock",
        score,
        verdict,
        summary: `Parallel pass #${params.passNumber} for ${params.asset.name}`,
        weakPoints: [],
        meshDiagnostics: params.diagnostics,
        renders: params.renders,
        styleReferenceIdsUsed: ["ph-lantern-01"],
      };
      return record;
    },
  } as AssetCritic;
}

test("Milestone 6 Living World Systems Luau modules, generated WorldZonesConfig, and atomic notes are valid", () => {
  assert.equal(WORLD_SYSTEMS_MODULE_NAMES.length, 4);
  for (const [name, src] of Object.entries(WORLD_SYSTEMS_MODULES)) {
    assert.ok(src.startsWith("--!strict"), `${name} must use --!strict`);
    const check = validateLuauSyntax(src);
    assert.equal(check.ok, true, `Syntax error in ${name}: ${JSON.stringify(check.issues)}`);
  }

  const layoutMgr = new LayoutManager(path.join(os.tmpdir(), `m6-layout-${Date.now()}.json`));
  const { layout } = layoutMgr.declareLayout(
    {
      worldName: "HarborTown",
      settingType: "hybrid",
      rooms: [
        { id: "docks", name: "Harbor Docks", zoneType: "plaza", centerStuds: [0, 0, 0], sizeStuds: [60, 50, 20] },
        { id: "lighthouse", name: "Lighthouse Tower", zoneType: "building", centerStuds: [55, 0, -40], sizeStuds: [24, 24, 30] },
      ],
      connections: [{ id: "pier_road", fromRoomId: "docks", toRoomId: "lighthouse", kind: "road", widthStuds: 10 }],
      spawnPoint: { roomId: "docks", positionStuds: [0, 0, 15], lookAtStuds: [55, 10, -40] },
      anchors: [{ id: "beacon_anchor", roomId: "lighthouse", surface: "floor", positionStuds: [55, 0, -40] }],
    },
    "medium-realism",
  );
  const generatedConfig = buildWorldZonesConfigLuau(layout);
  assert.equal(validateLuauSyntax(generatedConfig).ok, true);
  assert.match(generatedConfig, /Harbor Docks/);
  assert.match(generatedConfig, /beacon_anchor/);

  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const notes = vault.searchAtomicNotes("wayfinder");
  assert.ok(notes.some((n) => n.id === "world-systems/living-world-systems"));
  const qaNotes = vault.searchAtomicNotes("loadstring");
  assert.ok(qaNotes.some((n) => n.id === "world-systems/ship-readiness-qa"));
});

test("Milestone 6 & 7 MCP tools install World Systems, verify integrity, and run 3 parallel headless Blender workers without clobbering state", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-m67-"));
  try {
    const config: EnvelopeConfig = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");
    config.critique.criticalMinPasses = 2;
    config.critique.criticalMaxPasses = 3;
    config.critique.pauseBeforeExport = false;

    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const layoutManager = new LayoutManager(path.join(tmp, "layout.json"));
    const library = new AssetLibrary(path.join(tmp, "library"));
    const pipeline = new AssetPipeline(makeParallelCritic(), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
      workRoot: path.join(tmp, "work"),
      library,
    });

    const concurrencyState = { active: 0, maxObserved: 0 };
    const pool = new HeadlessBlenderPool({
      jobsPath: path.join(tmp, "parallel-jobs.json"),
      blenderBin: "/usr/bin/blender",
      runner: makeConcurrentFakeRunner(tmp, concurrencyState),
    });

    const studioCalls: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const studio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getActivePlaceInfo: () => ({ placeId: "42", placeName: "Town", activeStyleId: "medium-realism" }),
      setActiveStyle: () => {},
      sendCommand: async (type, payload) => {
        studioCalls.push({ type, payload });
        if (type === "verify_game_integrity") {
          return { shipReadinessScore: 96, verdict: "ship_ready", errorCount: 0, warningCount: 1 };
        }
        return { ok: true };
      },
    };

    const server = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager,
      gameDirector: new GameDirector(path.join(tmp, "game-plan.json")),
      headlessPool: pool,
      blender: {
        ping: async () => true,
        getSceneInfo: async () => ({}),
        executePython: async () => "ok",
      } as BlenderExecutor,
      studio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json"))),
    });

    const call = async (name: string, args: Record<string, unknown>) => {
      const resp = await server.handleRequest({
        jsonrpc: "2.0",
        id: Math.floor(Math.random() * 10000),
        method: "tools/call",
        params: { name, arguments: args },
      });
      return resp?.result as { isError?: boolean; content: Array<{ type: string; text: string }> };
    };

    // 1. Declare layout & install all 4 World Systems + WorldZonesConfig
    await call("declare_world_layout", {
      worldName: "IndustrialPort",
      settingType: "hybrid",
      rooms: [
        { id: "yard", name: "Cargo Yard", zoneType: "courtyard", centerStuds: [0, 0, 0], sizeStuds: [60, 60, 20] },
      ],
      spawnPoint: { roomId: "yard", positionStuds: [0, 0, 20], lookAtStuds: [0, 4, -10] },
      anchors: [
        { id: "a_crane", roomId: "yard", surface: "floor", positionStuds: [-15, 0, -10] },
        { id: "a_gen", roomId: "yard", surface: "floor", positionStuds: [0, 0, -10] },
        { id: "a_gate", roomId: "yard", surface: "floor", positionStuds: [15, 0, -10] },
      ],
    });

    const wsRes = await call("studio_install_world_systems", {});
    assert.notEqual(wsRes.isError, true);
    const wsData = JSON.parse(wsRes.content[0]!.text) as { installedCount: number; zonesConfigSynced: boolean };
    assert.equal(wsData.installedCount, 5); // 4 runtime modules + WorldZonesConfig
    assert.equal(wsData.zonesConfigSynced, true);

    // 2. Verify game integrity MCP tool dispatches cleanly
    const qaRes = await call("studio_verify_game_integrity", {});
    assert.notEqual(qaRes.isError, true);
    assert.match(qaRes.content[0]!.text, /ship_ready/);

    // 3. Declare 3 critical hero assets and run Pass 1 IN PARALLEL!
    const assets = pipeline.declareAssets(
      [
        { name: "CargoCrane", description: "Heavy port crane", tier: "critical", role: "hero", anchorId: "a_crane" },
        { name: "DieselGenerator", description: "Backup generator", tier: "critical", role: "hero", anchorId: "a_gen" },
        { name: "SecurityGate", description: "Motorized barrier gate", tier: "critical", role: "hero", anchorId: "a_gate" },
      ],
      "medium-realism",
      config,
    );

    const buildBatch = await call("blender_parallel_build_and_critique", {
      maxConcurrency: 3,
      jobs: assets.map((a) => ({
        assetId: a.id,
        pythonCode: `# build ${a.name}`,
      })),
    });
    assert.notEqual(buildBatch.isError, true);
    const bData = JSON.parse(buildBatch.content[0]!.text) as { completed: number; failed: number };
    assert.equal(bData.completed, 3);
    assert.equal(bData.failed, 0);
    // Proves true parallel execution occurred across workers!
    assert.ok(concurrencyState.maxObserved >= 2, `Expected concurrent workers >= 2, got ${concurrencyState.maxObserved}`);

    // Attempting parallel export after only 1 pass MUST STILL be blocked by critical gate!
    const blockedExport = await call("blender_parallel_bake_and_export", {
      jobs: [{ assetId: assets[0]!.id }],
    });
    const blockedJson = JSON.parse(blockedExport.content[0]!.text) as { failed: number; results: Array<{ error?: string }> };
    assert.equal(blockedJson.failed, 1);
    assert.match(blockedJson.results[0]?.error ?? "", /EXPORT BLOCKED/);

    // 4. Run Pass 2 refinement IN PARALLEL on all 3 assets from their saved .blend snapshots!
    const refineBatch = await call("blender_parallel_refine_and_critique", {
      maxConcurrency: 3,
      jobs: assets.map((a) => ({
        assetId: a.id,
        refinePythonCode: `# refine ${a.name}`,
      })),
    });
    const rData = JSON.parse(refineBatch.content[0]!.text) as { completed: number; failed: number };
    assert.equal(rData.completed, 3);
    assert.equal(rData.failed, 0);

    // Every single one of the 3 assets must have 2 passes persisted cleanly (ZERO clobbering!)
    for (const a of assets) {
      const reloaded = pipeline.getAsset(a.id)!;
      assert.equal(reloaded.passes.length, 2, `Asset ${a.name} lost a pass under concurrency!`);
      assert.equal(reloaded.status, "approved");
    }

    // 5. Parallel bake & export all 3 approved hero models -> staged .glb + archived to library + Studio placeholders!
    const exportBatch = await call("blender_parallel_bake_and_export", {
      maxConcurrency: 3,
      jobs: assets.map((a) => ({ assetId: a.id, bakePbr: false })),
    });
    const eData = JSON.parse(exportBatch.content[0]!.text) as { completed: number; failed: number };
    assert.equal(eData.completed, 3);
    assert.equal(eData.failed, 0);
    assert.equal(library.listAll().length, 3);
    assert.equal(pool.listJobs().length, 10); // 3 builds + 1 blocked export + 3 refines + 3 exports
    assert.equal(
      studioCalls.filter((c) => c.type === "place_staging_placeholder").length,
      3,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("StudioBridgeServer serves Milestone 6 & 7 Control Center endpoints (/api/library, /api/parallel/jobs, /ui)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-ui-m67-"));
  const config = createDefaultConfig();
  config.bridge.port = 0;
  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const sessions = new SessionStore(path.join(tmp, "sessions.json"));
  const pipeline = new AssetPipeline(new AssetCritic(vault), {
    storePath: path.join(tmp, "assets.json"),
    rendersRoot: path.join(tmp, "renders"),
    workRoot: path.join(tmp, "work"),
    library: new AssetLibrary(path.join(tmp, "library")),
  });
  const bridge = new StudioBridgeServer({
    config,
    configPath: path.join(tmp, "config.json"),
    vault,
    refiner: new PromptRefiner(vault),
    pipeline,
    runners: new RunnerManager(sessions, path.join(tmp, "queue.json")),
    sessions,
  });

  try {
    const { host, port } = await bridge.start();
    const base = `http://${host}:${port}`;

    const libRes = await fetch(`${base}/api/library`);
    assert.equal(libRes.status, 200);
    const libJson = (await libRes.json()) as { count: number; entries: unknown[] };
    assert.equal(libJson.count, 0);

    const jobsRes = await fetch(`${base}/api/parallel/jobs`);
    assert.equal(jobsRes.status, 200);
    const jobsJson = (await jobsRes.json()) as { blenderBin: string; jobs: unknown[] };
    assert.ok(jobsJson.blenderBin.length > 0);

    const html = await fetch(`${base}/ui`).then((r) => r.text());
    assert.match(html, /Verify Game Integrity/);
    assert.match(html, /Parallel Headless Blender Workers/);
    assert.match(html, /Reusable Local 3D Asset Library/);
  } finally {
    await bridge.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
