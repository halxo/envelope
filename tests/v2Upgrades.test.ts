import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetLibrary } from "../src/blender/assetLibrary.ts";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import {
  ENVELOPE_JSON_END,
  ENVELOPE_JSON_START,
  buildResetWorkspaceScript,
} from "../src/blender/renderRigScript.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import type { CritiquePassRecord, EnvelopeConfig } from "../src/core/types.ts";
import type { AssetCritic } from "../src/gemini/assetCritic.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import { ARTICULATED_PROP_CONTROLLER_LUAU } from "../src/roblox/articulationRuntime.ts";
import { GAME_FEEL_MODULES } from "../src/roblox/gameFeelRuntime.ts";
import { validateLuauSyntax } from "../src/roblox/luauValidator.ts";
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { SessionStore } from "../src/core/sessions.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

function makeV2FakeBlender(
  tempDir: string,
  options?: {
    diagnosticsByPass?: Record<number, { materialCount: number; triangleCount: number }>;
    onLoadBlend?: (blendPath: string) => void;
  },
): BlenderExecutor {
  let passCounter = 0;
  return {
    async ping() {
      return true;
    },
    async getSceneInfo() {
      return { objects: ["HeroConsole"] };
    },
    async executePython(code: string) {
      if (code.includes("wm.open_mainfile")) {
        const match = /BLEND_PATH = ("[^"]+")/.exec(code);
        const blendPath = match ? (JSON.parse(match[1]!) as string) : "";
        options?.onLoadBlend?.(blendPath);
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({ loadedBlendPath: blendPath, meshObjects: ["HeroConsole"] })}\n${ENVELOPE_JSON_END}`;
      }
      if (code.includes("orphans_purge")) {
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({ savedBeforeClearPath: null, clearedCount: 3, clearedObjects: ["A", "B", "C"], remainingObjects: [] })}\n${ENVELOPE_JSON_END}`;
      }
      if (code.includes("export_scene")) {
        const match = /EXPORT_PATH = ("[^"]+")/.exec(code);
        const exportPath = match ? (JSON.parse(match[1]!) as string) : path.join(tempDir, "out.glb");
        fs.mkdirSync(path.dirname(exportPath), { recursive: true });
        fs.writeFileSync(exportPath, Buffer.from("glTF-v2-mock-binary-data"));
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({ exportPath, objects: ["HeroConsole"], bytes: 24 })}\n${ENVELOPE_JSON_END}`;
      }

      // Render + audit + snapshot mock
      passCounter++;
      const dirMatch = /OUT_DIR = ("[^"]+")/.exec(code);
      const outDir = dirMatch ? (JSON.parse(dirMatch[1]!) as string) : tempDir;
      fs.mkdirSync(outDir, { recursive: true });

      const blendMatch = /SAVE_BLEND_PATH = ("[^"]+")/.exec(code);
      let blendSnapshotPath: string | null = null;
      if (blendMatch) {
        blendSnapshotPath = JSON.parse(blendMatch[1]!) as string;
        fs.mkdirSync(path.dirname(blendSnapshotPath), { recursive: true });
        fs.writeFileSync(blendSnapshotPath, Buffer.from(`BLENDER-MOCK-PASS-${passCounter}`));
      }

      const angles = ["front", "back", "side_right", "three_quarter", "top", "wireframe"] as const;
      const renders = angles.map((angle) => {
        const fp = path.join(outDir, `${angle}.png`);
        fs.writeFileSync(fp, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        return { angle, filePath: fp };
      });
      const override = options?.diagnosticsByPass?.[passCounter];
      return `${ENVELOPE_JSON_START}\n${JSON.stringify({
        diagnostics: {
          objectNames: ["HeroConsole"],
          triangleCount: override?.triangleCount ?? 2400,
          vertexCount: 1400,
          dimensionsMeters: [1.4, 0.8, 1.1],
          dimensionsStuds: [5.0, 2.86, 3.93],
          nonManifoldEdges: 0,
          invertedNormalFaces: 0,
          hasUvMap: true,
          materialCount: override?.materialCount ?? 6,
          originOffsetMeters: [0, 0, 0],
          warnings: [],
        },
        renders,
        blendSnapshotPath,
      })}\n${ENVELOPE_JSON_END}`;
    },
  };
}

function makeScoreCritic(
  verdictsByPass: Record<number, { score: number; verdict: "needs_revision" | "approved" }>,
): AssetCritic {
  return {
    async critiquePass(params) {
      const cfg = verdictsByPass[params.passNumber] ?? { score: 90, verdict: "approved" };
      const enforcedVerdict =
        params.passNumber < params.asset.minPassesRequired ? "needs_revision" : cfg.verdict;
      const record: CritiquePassRecord = {
        passNumber: params.passNumber,
        timestamp: new Date().toISOString(),
        modelUsed: "gemini-3.5-flash-lite-mock",
        score: cfg.score,
        verdict: enforcedVerdict,
        summary: `Mock pass #${params.passNumber}`,
        weakPoints: [],
        meshDiagnostics: params.diagnostics,
        renders: params.renders,
        styleReferenceIdsUsed: ["ph-lantern-01"],
      };
      return record;
    },
  } as AssetCritic;
}

test("GameDirector defaults to playable-first order and slices unlimited hero models into clean batches", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-v2-batches-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const director = new GameDirector(path.join(tmp, "game-plan.json"));
    const layoutMgr = new LayoutManager(path.join(tmp, "layout.json"));
    const pipeline = new AssetPipeline(makeScoreCritic({}), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
      workRoot: path.join(tmp, "work"),
      library: new AssetLibrary(path.join(tmp, "library")),
    });

    const plan = director.initPlan(
      {
        title: "Huge Industrial Facility",
        originalPrompt: "build a huge facility with 10 hero machines",
        heroBatchSize: 3,
      },
      "medium-realism",
      "999",
    );

    // Playable-first default has 7 phases with playable_slice right after layout
    assert.equal(plan.buildOrder, "playable-first");
    assert.equal(plan.phases.length, 7);
    assert.equal(plan.phases[0]!.id, "layout");
    assert.equal(plan.phases[1]!.id, "playable_slice");
    assert.equal(plan.phases[3]!.id, "hero_assets");

    const { layout } = layoutMgr.declareLayout(
      {
        worldName: "Facility",
        settingType: "indoor",
        rooms: [
          {
            id: "main",
            name: "Main Hall",
            centerStuds: [0, 0, 0],
            sizeStuds: [40, 40, 16],
          },
        ],
        spawnPoint: { roomId: "main", positionStuds: [0, 0, 14], lookAtStuds: [0, 3, -10] },
        anchors: [{ id: "a1", roomId: "main", surface: "floor", positionStuds: [0, 0, 0] }],
      },
      "medium-realism",
    );

    // Declare 10 hero models (NO cap!) + 1 environment shell
    const heroInputs = Array.from({ length: 10 }, (_, idx) => ({
      name: `HeroMachine_${idx + 1}`,
      description: `Critical interactive machine #${idx + 1}`,
      tier: "critical" as const,
      role: "hero" as const,
    }));
    const declared = pipeline.declareAssets(
      [
        { name: "HallShell", description: "Concrete bunker", tier: "critical", role: "environment" },
        ...heroInputs,
      ],
      "medium-realism",
      config,
    );
    const heroes = declared.filter((a) => a.role === "hero");
    assert.equal(heroes.length, 10);

    // Walk layout -> playable_slice -> environment -> hero_assets
    assert.equal(
      director.completePhase({
        phaseId: "layout",
        state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
      }).ok,
      true,
    );
    assert.equal(director.getPlan()?.currentPhaseId, "playable_slice");

    assert.equal(
      director.completePhase({
        phaseId: "playable_slice",
        notes: "Core loop + UI playable with zero errors",
        state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
      }).ok,
      true,
    );
    assert.equal(director.getPlan()?.currentPhaseId, "environment");

    const shell = declared.find((a) => a.role === "environment")!;
    pipeline.approveForExport(shell.id, true);
    assert.equal(
      director.completePhase({
        phaseId: "environment",
        state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
      }).ok,
      true,
    );
    assert.equal(director.getPlan()?.currentPhaseId, "hero_assets");

    // Batch 1/4 targets ONLY 3 of 10 hero models and lists remaining 7 as queued
    const batch1 = director.buildNextPhaseBrief({
      layout,
      assets: pipeline.listAssets(),
      scenePasses: [],
    });
    assert.equal(batch1.phaseId, "hero_assets");
    assert.equal(batch1.batchInfo?.batchIndex, 1);
    assert.equal(batch1.batchInfo?.totalBatches, 4);
    assert.equal(batch1.batchInfo?.targetedAssetIds.length, 3);
    assert.equal(batch1.batchInfo?.hasMoreBatchesAfterThis, true);
    assert.match(batch1.brief, /Batch 1\/4/);

    // Completing hero_assets while 10 remain MUST be blocked
    const blocked = director.completePhase({
      phaseId: "hero_assets",
      state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error ?? "", /10 critical hero asset/);

    // Mark first 3 exported -> Batch 2/4 targets next 3
    for (const id of batch1.batchInfo!.targetedAssetIds) {
      const a = pipeline.getAsset(id)!;
      a.status = "exported";
    }
    // Persist simulated status changes via approve + reload check using computeProgress
    const stateAfter3 = {
      layout,
      assets: pipeline.listAssets().map((a) =>
        batch1.batchInfo!.targetedAssetIds.includes(a.id)
          ? { ...a, status: "exported" as const }
          : a,
      ),
      scenePasses: [],
    };
    const batch2 = director.buildNextPhaseBrief(stateAfter3);
    assert.equal(batch2.batchInfo?.batchIndex, 2);
    assert.equal(batch2.batchInfo?.totalBatches, 4);
    assert.equal(batch2.batchInfo?.completedInRole, 3);
    assert.equal(batch2.batchInfo?.remainingInRole, 7);
    assert.equal(batch2.batchInfo?.targetedAssetIds.length, 3);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AssetPipeline saves per-pass .blend snapshots and auto-rolls back Blender on multi-material regression", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-v2-rollback-"));
  try {
    const config: EnvelopeConfig = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");
    config.critique.criticalMinPasses = 2;
    config.critique.criticalMaxPasses = 3;
    config.critique.pauseBeforeExport = false;

    const loadedBlends: string[] = [];
    const blender = makeV2FakeBlender(tmp, {
      diagnosticsByPass: {
        1: { materialCount: 5, triangleCount: 2200 },
        2: { materialCount: 6, triangleCount: 2600 },
        // Pass 3 simulates accidental multi-material wipe (6 -> 1) and score drop!
        3: { materialCount: 1, triangleCount: 2600 },
      },
      onLoadBlend: (p) => loadedBlends.push(p),
    });

    const library = new AssetLibrary(path.join(tmp, "library"));
    const pipeline = new AssetPipeline(
      makeScoreCritic({
        1: { score: 74, verdict: "needs_revision" },
        2: { score: 88, verdict: "needs_revision" },
        3: { score: 62, verdict: "needs_revision" },
      }),
      {
        storePath: path.join(tmp, "assets.json"),
        rendersRoot: path.join(tmp, "renders"),
        workRoot: path.join(tmp, "work"),
        library,
      },
    );

    const [consoleAsset] = pipeline.declareAssets(
      [{ name: "HeroConsole", description: "Multi-material control desk", tier: "critical", role: "hero" }],
      "medium-realism",
      config,
    );

    const p1 = await pipeline.runCritiquePass({ assetId: consoleAsset!.id, blender, config });
    assert.ok(p1.pass.blendSnapshotPath && fs.existsSync(p1.pass.blendSnapshotPath));

    const p2 = await pipeline.runCritiquePass({ assetId: consoleAsset!.id, blender, config });
    assert.ok(p2.pass.blendSnapshotPath && fs.existsSync(p2.pass.blendSnapshotPath));
    assert.equal(p2.asset.bestPassNumber, 2);

    // Pass 3 wipes materials (6 -> 1) and drops 26 points -> MUST auto-rollback to Pass 2 .blend!
    const p3 = await pipeline.runCritiquePass({ assetId: consoleAsset!.id, blender, config });
    assert.equal(p3.pass.regressedFromPass, 2);
    assert.match(p3.pass.regressionReason ?? "", /Multi-material wipe/);
    assert.equal(p3.pass.autoRolledBackToPass, 2);
    assert.equal(loadedBlends.length, 1);
    assert.equal(loadedBlends[0], p2.pass.blendSnapshotPath);
    // Because final pass rolled back to 88/100 Pass 2 cleanly, asset is approved for export!
    assert.equal(p3.asset.status, "approved");

    // Exporting automatically archives into the reusable local AssetLibrary!
    const exported = await pipeline.exportToRoblox({ assetId: consoleAsset!.id, blender, config });
    assert.ok(exported.libraryEntry);
    assert.equal(exported.libraryEntry!.score, 88);
    assert.ok(exported.libraryEntry!.blendFilePath && fs.existsSync(exported.libraryEntry!.blendFilePath));
    assert.ok(exported.libraryEntry!.previewImagePath && fs.existsSync(exported.libraryEntry!.previewImagePath));

    // Searching library finds it under medium-realism and NOT under low-poly
    assert.equal(library.search({ query: "console", styleId: "medium-realism" }).length, 1);
    assert.equal(library.search({ query: "console", styleId: "low-poly" }).length, 0);

    // Reusing library asset stages .glb and marks as exported immediately without Blender modeling
    const reused = await pipeline.reuseFromLibrary({
      entry: exported.libraryEntry!,
      targetName: "HeroConsole_BackupRoom",
      anchorId: "backup_desk",
      config,
    });
    assert.equal(reused.asset.status, "exported");
    assert.equal(reused.asset.librarySourceId, exported.libraryEntry!.id);
    assert.ok(fs.existsSync(reused.importResult.localFilePath));

    // Manual rollback helper also works
    const manual = await pipeline.rollbackAssetPass({
      assetId: consoleAsset!.id,
      passNumber: 1,
      blender,
    });
    assert.equal(manual.restoredPassNumber, 1);
    assert.equal(loadedBlends.length, 2);

    // Workspace reset script includes orphans_purge
    assert.match(buildResetWorkspaceScript(), /orphans_purge/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Pre-write Luau syntax guard catches real syntax bugs with ZERO false positives across all repo Luau files", () => {
  // 1. Validate EVERY real .luau file in plugin/src/ (zero false positives!)
  const collectLuau = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectLuau(full));
      else if (entry.name.endsWith(".luau")) out.push(full);
    }
    return out;
  };

  const pluginLuauFiles = collectLuau(path.join(PROJECT_ROOT, "plugin", "src"));
  assert.ok(pluginLuauFiles.length >= 6);
  for (const file of pluginLuauFiles) {
    const res = validateLuauSyntax(fs.readFileSync(file, "utf8"));
    assert.equal(
      res.ok,
      true,
      `False positive in ${path.basename(file)}: ${JSON.stringify(res.issues)}`,
    );
  }

  // 2. Validate ALL embedded runtime Luau modules (zero false positives!)
  assert.equal(validateLuauSyntax(ARTICULATED_PROP_CONTROLLER_LUAU).ok, true);
  for (const [name, src] of Object.entries(GAME_FEEL_MODULES)) {
    const res = validateLuauSyntax(src);
    assert.equal(res.ok, true, `False positive in ${name}: ${JSON.stringify(res.issues)}`);
  }

  // 3. Valid modern Luau features: if-expressions, backtick interpolation, member `.end`, `//` floor div
  const modernLuau = `
--!strict
local x = if true then 10 else 20
local y = (if x > 5 then "big" else "small")
local msg = \`value is {if x > 5 then x // 2 else 0}\`
local tbl = { a = 1 }
local _ = tbl.end
local fi = 42
print(fi, y, msg)
`;
  assert.equal(validateLuauSyntax(modernLuau).ok, true);

  // 4. Catches bash `fi`, Python `elif`, JS `!=`, `&&`, `||`, unclosed `end`, mismatched brackets
  const badShellFi = `
if x > 0 then
  print("hi")
fi
`;
  const rFi = validateLuauSyntax(badShellFi);
  assert.equal(rFi.ok, false);
  assert.ok(rFi.issues.some((i) => i.code === "INVALID_KEYWORD_FI"));

  const badJsOps = `
if a != b && c || d === 1 then
  print("oops")
end
`;
  const rOps = validateLuauSyntax(badJsOps);
  assert.equal(rOps.ok, false);
  assert.ok(rOps.issues.filter((i) => i.code === "INVALID_OPERATOR").length >= 4);

  const badElif = `
if a then
  print(1)
elif b then
  print(2)
end
`;
  const rElif = validateLuauSyntax(badElif);
  assert.equal(rElif.ok, false);
  assert.ok(rElif.issues.some((i) => i.code === "INVALID_KEYWORD_ELIF"));

  const unclosedFn = `
local function broken()
  if true then
    print("missing end")
end
`;
  assert.equal(validateLuauSyntax(unclosedFn).ok, false);
});

test("MCP server exposes v2 tools and blocks invalid Luau inside studio_write_script before reaching Studio", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-v2-mcp-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const pipeline = new AssetPipeline(makeScoreCritic({}), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
      workRoot: path.join(tmp, "work"),
      library: new AssetLibrary(path.join(tmp, "library")),
    });
    const studioCalls: string[] = [];
    const studio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getActivePlaceInfo: () => ({
        placeId: "1",
        placeName: "Test",
        activeStyleId: "medium-realism",
      }),
      setActiveStyle: () => {},
      sendCommand: async (type) => {
        studioCalls.push(type);
        return { ok: true };
      },
    };
    const server = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager: new LayoutManager(path.join(tmp, "layout.json")),
      gameDirector: new GameDirector(path.join(tmp, "game-plan.json")),
      blender: makeV2FakeBlender(tmp),
      studio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json"))),
    });

    const listResp = await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    const toolNames = (listResp?.result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    assert.ok(toolNames.includes("blender_reset_workspace"));
    assert.ok(toolNames.includes("blender_rollback_asset_pass"));
    assert.ok(toolNames.includes("search_asset_library"));
    assert.ok(toolNames.includes("reuse_library_asset"));

    // Invalid Luau MUST be rejected BEFORE calling Studio!
    const badResp = await server.handleRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "studio_write_script",
        arguments: {
          path: "ServerScriptService.ReactorSim",
          className: "Script",
          source: "if true then\n  print('hi')\nfi\n",
        },
      },
    });
    const badRes = badResp?.result as { isError?: boolean };
    assert.equal(badRes.isError, true);
    assert.equal(studioCalls.length, 0);

    // Valid Luau proceeds to Studio cleanly
    const okResp = await server.handleRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "studio_write_script",
        arguments: {
          path: "ServerScriptService.ReactorSim",
          className: "Script",
          source: "--!strict\nif true then\n  print('hi')\nend\n",
        },
      },
    });
    const okRes = okResp?.result as { isError?: boolean };
    assert.notEqual(okRes.isError, true);
    assert.deepEqual(studioCalls, ["write_script"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
