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
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";

test("Unified Envelope MCP server handles JSON-RPC initialize, tools/list, vault tools, and opt-in safety gates", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-mcp-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const sessions = new SessionStore(path.join(tmp, "sessions.json"));
    const runners = new RunnerManager(sessions);
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
    });

    let activeStyle = "cartoony";
    const fakeStudio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getLatestSnapshot: () => undefined,
      getRecentLogs: () => [],
      getActivePlaceInfo: () => ({ placeId: "12345", placeName: "TestPlace", activeStyleId: activeStyle }),
      setActiveStyle: (id) => {
        activeStyle = id;
      },
      sendCommand: async (type, payload) => ({ echoed: type, payload }),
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
      blender: fakeBlender,
      studio: fakeStudio,
      runners,
    });

    // 1. Initialize handshake
    const initResp = await mcp.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    assert.ok(initResp && !initResp.error);
    assert.equal((initResp.result as { serverInfo: { name: string } }).serverInfo.name, "envelope-roblox-mcp");

    // 2. tools/list exposes complete toolset
    const listResp = await mcp.handleRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    for (const expected of [
      "get_active_style_vault",
      "get_style_references",
      "search_atomic_notes",
      "read_atomic_note",
      "declare_assets",
      "blender_execute_python",
      "critique_critical_asset",
      "export_asset_to_roblox",
      "studio_write_script",
      "studio_apply_style_lighting",
      "studio_run_luau",
    ]) {
      assert.ok(tools.includes(expected), `Missing MCP tool: ${expected}`);
    }

    // 3. get_active_style_vault loads ONLY cartoony
    const styleResp = await mcp.handleRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_active_style_vault", arguments: {} },
    });
    const styleText = (styleResp?.result as { content: Array<{ text: string }> }).content[0]!.text;
    assert.ok(styleText.includes("Cartoony Stylized"));
    assert.ok(!styleText.includes("Realistic PBR — Overview"));

    // 4. Opt-in safety gate blocks studio_run_luau by default
    const luauResp = await mcp.handleRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "studio_run_luau", arguments: { code: "print(1)" } },
    });
    assert.equal((luauResp?.result as { isError?: boolean }).isError, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
