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
import { PromptRefiner } from "../src/gemini/promptRefiner.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import { StudioBridgeServer, type StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";

test("Milestone 5 MCP tool studio_autoswap_imported_meshes dispatches autoswap_imported_meshes", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-m5-mcp-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const called: string[] = [];
    const fakeStudio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getLatestSnapshot: () => undefined,
      getRecentLogs: () => [],
      getActivePlaceInfo: () => ({ placeId: "1", placeName: "TestPlace", activeStyleId: "medium-realism" }),
      setActiveStyle: () => {},
      sendCommand: async (type) => {
        called.push(type);
        return { swappedCount: 3, pendingCount: 0, swapped: [], pendingPlaceholders: [] };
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
      pipeline: new AssetPipeline(new AssetCritic(vault), {
        storePath: path.join(tmp, "assets.json"),
        rendersRoot: path.join(tmp, "renders"),
      }),
      blender: fakeBlender,
      studio: fakeStudio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "s.json")), path.join(tmp, "q.json")),
    });

    const res = await mcp.callToolByName("studio_autoswap_imported_meshes", {});
    assert.ok(!res.isError);
    assert.deepEqual(called, ["autoswap_imported_meshes"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Milestone 5 HTTP endpoints list staged .glb files and round-trip POST /api/studio/autoswap", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-m5-http-"));
  const stagingDir = path.join(tmp, "staging");
  fs.mkdirSync(stagingDir, { recursive: true });
  fs.writeFileSync(path.join(stagingDir, "ReactorConsole.glb"), Buffer.from("glb-mock-1"));
  fs.writeFileSync(path.join(stagingDir, "BunkerShell.glb"), Buffer.from("glb-mock-2"));
  fs.writeFileSync(path.join(stagingDir, "ignore.txt"), "not a mesh");

  const config = createDefaultConfig();
  config.roblox.stagingDir = stagingDir;
  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const sessions = new SessionStore(path.join(tmp, "sessions.json"));

  const bridge = new StudioBridgeServer({
    config,
    configPath: path.join(tmp, "envelope.config.json"),
    vault,
    refiner: new PromptRefiner(vault),
    pipeline: new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    }),
    runners: new RunnerManager(sessions, path.join(tmp, "q.json")),
    sessions,
  });

  const { host, port } = await bridge.start("127.0.0.1", 0);
  const base = `http://${host}:${port}`;

  try {
    // 1. Staging listing filters to .glb/.fbx only
    const st = (await (await fetch(`${base}/api/studio/staging`)).json()) as {
      stagingDir: string;
      files: Array<{ name: string }>;
    };
    assert.equal(st.stagingDir, stagingDir);
    assert.deepEqual(
      st.files.map((f) => f.name).sort(),
      ["BunkerShell.glb", "ReactorConsole.glb"],
    );

    // 2. Round-trip POST /api/studio/autoswap through Studio poll + result
    const swapPromise = fetch(`${base}/api/studio/autoswap`, { method: "POST" }).then((r) =>
      r.json(),
    );

    const poll = (await (await fetch(`${base}/api/studio/poll?waitMs=1000`)).json()) as {
      commands: Array<{ id: string; type: string }>;
    };
    assert.equal(poll.commands.length, 1);
    assert.equal(poll.commands[0]!.type, "autoswap_imported_meshes");

    await fetch(`${base}/api/studio/result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commandId: poll.commands[0]!.id,
        ok: true,
        data: { swappedCount: 2, pendingCount: 0, swapped: [], pendingPlaceholders: [] },
        completedAt: Date.now(),
      }),
    });

    const swapJson = (await swapPromise) as { ok: boolean; result: { swappedCount: number } };
    assert.equal(swapJson.ok, true);
    assert.equal(swapJson.result.swappedCount, 2);

    // 3. Web UI renders Auto-Swapper section
    const html = await (await fetch(`${base}/ui`)).text();
    assert.ok(html.includes("Auto-Swap Imported Meshes"));
    assert.ok(html.includes("Copy Staging Folder"));
  } finally {
    await bridge.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
