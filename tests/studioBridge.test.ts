import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { PromptRefiner } from "../src/gemini/promptRefiner.ts";
import { StudioBridgeServer } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";

test("StudioBridgeServer handles heartbeat, long-poll command round-trip, style locking, and /ui preview", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-bridge-"));
  const config = createDefaultConfig();
  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const sessions = new SessionStore(path.join(tmp, "sessions.json"));
  const refiner = new PromptRefiner(vault);
  const pipeline = new AssetPipeline(new AssetCritic(vault), {
    storePath: path.join(tmp, "assets.json"),
    rendersRoot: path.join(tmp, "renders"),
  });
  const runners = new RunnerManager(sessions);

  const bridge = new StudioBridgeServer({
    config,
    configPath: path.join(tmp, "envelope.config.json"),
    vault,
    refiner,
    pipeline,
    runners,
    sessions,
  });

  const { host, port } = await bridge.start("127.0.0.1", 0);
  const base = `http://${host}:${port}`;

  try {
    // 1. Heartbeat marks Studio connected
    const hb = await fetch(`${base}/api/studio/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ placeId: "999", placeName: "SwordRealm" }),
    });
    assert.equal(hb.status, 200);
    assert.equal(bridge.isStudioConnected(), true);

    // 2. Lock style for this place
    const setStyle = await fetch(`${base}/api/vault/active-style`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ styleId: "medium-realism", placeId: "999" }),
    });
    assert.equal(setStyle.status, 200);

    const health = (await (await fetch(`${base}/api/health`)).json()) as {
      studioConnected: boolean;
      activeStyleId: string;
    };
    assert.equal(health.studioConnected, true);
    assert.equal(health.activeStyleId, "medium-realism");

    // 3. Round-trip command through long-poll -> Studio result
    const cmdPromise = bridge.sendCommand("read_script", { path: "ServerScriptService.Main" }, 5000);

    const pollResp = (await (await fetch(`${base}/api/studio/poll?waitMs=1000`)).json()) as {
      commands: Array<{ id: string; type: string }>;
    };
    assert.equal(pollResp.commands.length, 1);
    const cmd = pollResp.commands[0]!;
    assert.equal(cmd.type, "read_script");

    await fetch(`${base}/api/studio/result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commandId: cmd.id,
        ok: true,
        data: { source: "--!strict\nprint('hello')" },
        completedAt: Date.now(),
      }),
    });

    const result = (await cmdPromise) as { source: string };
    assert.equal(result.source, "--!strict\nprint('hello')");

    // 4. Web preview UI returns HTML with clear/remove controls
    const uiResp = await fetch(`${base}/ui`);
    assert.equal(uiResp.status, 200);
    const html = await uiResp.text();
    assert.ok(html.includes("ENVELOPE — 3D Critique & Style Reference Viewer"));
    assert.ok(html.includes("Clear All Models"));

    // 5. Asset delete and clear endpoints work cleanly
    const [a1, a2] = pipeline.declareAssets(
      [
        { name: "OldCrate", description: "Prev game crate", tier: "standard" },
        { name: "OldDoor", description: "Prev game door", tier: "standard" },
      ],
      "medium-realism",
      config,
    );
    assert.equal(pipeline.listAssets().length, 2);

    const delOne = await fetch(`${base}/api/assets/${encodeURIComponent(a1!.id)}`, {
      method: "DELETE",
    });
    assert.equal(delOne.status, 200);
    assert.equal(pipeline.listAssets().length, 1);
    assert.equal(pipeline.listAssets()[0]?.id, a2!.id);

    const clearAll = await fetch(`${base}/api/assets/clear`, { method: "POST" });
    assert.equal(clearAll.status, 200);
    assert.equal(pipeline.listAssets().length, 0);

    const clearWorld = await fetch(`${base}/api/world/clear`, { method: "POST" });
    assert.equal(clearWorld.status, 200);
  } finally {
    await bridge.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
