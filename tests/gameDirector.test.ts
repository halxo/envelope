import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

test("AssetPipeline automatically deduplicates repeated asset declarations across resumed turns", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-dedup-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    });

    const [first] = pipeline.declareAssets(
      [{ name: "Desk_Commander", description: "Initial desk", tier: "critical", role: "hero" }],
      "medium-realism",
      config,
    );
    const [second] = pipeline.declareAssets(
      [
        {
          name: "desk_commander",
          description: "Updated desk description",
          tier: "critical",
          role: "hero",
          anchorId: "Desk_Anchor",
        },
      ],
      "medium-realism",
      config,
    );

    assert.equal(first!.id, second!.id);
    assert.equal(pipeline.listAssets().length, 1);
    assert.equal(pipeline.getAsset("Desk_Commander")?.anchorId, "Desk_Anchor");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("GameDirector enforces phase gates, persists across restarts, and builds compact continuation briefs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-director-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const planPath = path.join(tmp, "game-plan.json");
    const director = new GameDirector(planPath);
    const layoutMgr = new LayoutManager(path.join(tmp, "layout.json"));
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    });

    const plan = director.initPlan(
      {
        title: "RBMK Control Room",
        originalPrompt: "build a nuclear reactor game",
        refinedBlueprint: "# Blueprint\nBuild the RBMK control bunker and consoles.",
        buildOrder: "art-first",
      },
      "medium-realism",
      "12345",
    );
    assert.equal(plan.currentPhaseId, "layout");
    assert.equal(plan.phases.length, 6);

    // 1. Completing 'layout' without declaring layout MUST be blocked
    const blockedLayout = director.completePhase({
      phaseId: "layout",
      state: { layout: null, assets: [], scenePasses: [] },
    });
    assert.equal(blockedLayout.ok, false);
    assert.match(blockedLayout.error ?? "", /PHASE BLOCKED/);

    // 2. Declare valid layout -> 'layout' phase succeeds and advances to 'environment'
    const { layout } = layoutMgr.declareLayout(
      {
        worldName: "RBMKFacility",
        settingType: "indoor",
        rooms: [
          {
            id: "bunker",
            name: "Control Bunker",
            centerStuds: [0, 0, 0],
            sizeStuds: [28, 24, 14],
            environmentAssets: ["BunkerShell"],
          },
        ],
        spawnPoint: { roomId: "bunker", positionStuds: [0, 0, 8], lookAtStuds: [0, 3, -6] },
        anchors: [{ id: "shell_origin", roomId: "bunker", surface: "floor", positionStuds: [0, 0, 0] }],
      },
      "medium-realism",
    );

    const okLayout = director.completePhase({
      phaseId: "layout",
      notes: "Layout validated",
      state: { layout, assets: [], scenePasses: [] },
    });
    assert.equal(okLayout.ok, true);
    assert.equal(okLayout.plan.currentPhaseId, "environment");

    // 3. Completing 'environment' with unapproved critical environment asset MUST be blocked
    const [shell] = pipeline.declareAssets(
      [{ name: "BunkerShell", description: "Concrete room shell", tier: "critical", role: "environment" }],
      "medium-realism",
      config,
    );
    const blockedEnv = director.completePhase({
      phaseId: "environment",
      state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
    });
    assert.equal(blockedEnv.ok, false);

    // 4. Compact continuation brief lists remaining unfinished asset for 'environment' phase
    const brief = director.buildNextPhaseBrief({
      layout,
      assets: pipeline.listAssets(),
      scenePasses: [],
    });
    assert.equal(brief.done, false);
    assert.equal(brief.phaseId, "environment");
    assert.ok(brief.brief.includes("BunkerShell"));
    assert.ok(brief.brief.includes("DO NOT REBUILD OR RE-DECLARE"));

    // 5. Once approved, 'environment' completes and persists cleanly to disk
    pipeline.approveForExport(shell!.id, true);
    const okEnv = director.completePhase({
      phaseId: "environment",
      state: { layout, assets: pipeline.listAssets(), scenePasses: [] },
    });
    assert.equal(okEnv.ok, true);
    assert.equal(okEnv.plan.currentPhaseId, "hero_assets");

    const directorReloaded = new GameDirector(planPath);
    assert.equal(directorReloaded.getPlan()?.currentPhaseId, "hero_assets");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
