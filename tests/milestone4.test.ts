import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import {
  GAME_FEEL_MODULES,
  GAME_FEEL_MODULE_NAMES,
  VFX_PRESET_NAMES,
} from "../src/roblox/gameFeelRuntime.ts";
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

test("Milestone 4 ships 4 strict Luau Game-Feel modules and 4 atomic game-feel vault notes", () => {
  assert.equal(GAME_FEEL_MODULE_NAMES.length, 4);
  assert.equal(VFX_PRESET_NAMES.length, 7);

  for (const name of GAME_FEEL_MODULE_NAMES) {
    const src = GAME_FEEL_MODULES[name];
    assert.ok(src.startsWith("--!strict"), `${name} must start with --!strict`);
    assert.ok(src.includes(`return ${name}`), `${name} must return its module table`);
  }

  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const gameFeelNotes = vault.listAtomicNotes("game-feel");
  assert.equal(gameFeelNotes.length, 4);
  const ids = gameFeelNotes.map((n) => n.id).sort();
  assert.deepEqual(ids, [
    "game-feel/audio-and-spatial-soundscapes",
    "game-feel/camera-feedback-and-tactile-ui",
    "game-feel/complete-game-loops-and-retention",
    "game-feel/vfx-particles-and-lighting",
  ]);
});

test("Milestone 4 MCP tools install all 4 Game-Feel modules and spawn VFX snapped to layout anchors", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-m4-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const layoutManager = new LayoutManager(path.join(tmp, "layout.json"));
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    });
    const gameDirector = new GameDirector(path.join(tmp, "game-plan.json"));

    const studioCalls: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const fakeStudio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getLatestSnapshot: () => undefined,
      getRecentLogs: () => [],
      getActivePlaceInfo: () => ({ placeId: "1", placeName: "TestPlace", activeStyleId: "medium-realism" }),
      setActiveStyle: () => {},
      sendCommand: async (type, payload = {}) => {
        studioCalls.push({ type, payload });
        return { ok: true, type };
      },
    };
    const fakeBlender: BlenderExecutor = {
      ping: async () => true,
      getSceneInfo: async () => ({ objects: [] }),
      executePython: async () => "ok",
    };

    const mcp = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager,
      gameDirector,
      blender: fakeBlender,
      studio: fakeStudio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json")), path.join(tmp, "q.json")),
    });

    // 1. Install all 4 Game-Feel runtime modules in one call
    const installRes = await mcp.callToolByName("studio_install_game_feel_runtime", {});
    assert.ok(!installRes.isError);
    const writtenPaths = studioCalls
      .filter((c) => c.type === "write_script")
      .map((c) => c.payload.path);
    assert.deepEqual(writtenPaths, [
      "ReplicatedStorage.EnvelopeRuntime.JuiceController",
      "ReplicatedStorage.EnvelopeRuntime.VfxEmitterLib",
      "ReplicatedStorage.EnvelopeRuntime.AudioController",
      "ReplicatedStorage.EnvelopeRuntime.RoundLoopManager",
    ]);

    // 2. Declare layout anchor, then spawn VFX snapped directly to that anchorId
    layoutManager.declareLayout(
      {
        worldName: "ReactorFacility",
        settingType: "indoor",
        rooms: [
          {
            id: "control",
            name: "Control Room",
            centerStuds: [0, 0, 0],
            sizeStuds: [24, 24, 14],
            environmentAssets: ["BunkerShell"],
          },
        ],
        spawnPoint: { roomId: "control", positionStuds: [0, 0, 8], lookAtStuds: [0, 3, -6] },
        anchors: [
          {
            id: "steam_pipe_west",
            roomId: "control",
            surface: "wall_west",
            positionStuds: [-11, 7, -2],
          },
        ],
      },
      "medium-realism",
    );

    const vfxRes = await mcp.callToolByName("studio_spawn_vfx_preset", {
      preset: "steam_vent",
      anchorId: "steam_pipe_west",
      scale: 1.4,
    });
    assert.ok(!vfxRes.isError);
    const vfxCmd = studioCalls.find((c) => c.type === "spawn_vfx_preset");
    assert.ok(vfxCmd);
    assert.equal(vfxCmd.payload.preset, "steam_vent");
    assert.deepEqual(vfxCmd.payload.position, [-11, 7, -2]);
    assert.equal(vfxCmd.payload.parentPath, "Workspace.ReactorFacility.Vfx");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
