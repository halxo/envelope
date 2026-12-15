import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetLibrary } from "../src/blender/assetLibrary.ts";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import { AssetCritic } from "../src/gemini/assetCritic.ts";
import { PromptRefiner } from "../src/gemini/promptRefiner.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import { StudioBridgeServer } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager } from "../src/world/layoutManager.ts";

function assertOpenAiCompatibleSchema(
  schema: Record<string, unknown>,
  pathLabel: string,
): void {
  assert.equal(
    "oneOf" in schema,
    false,
    `${pathLabel} uses oneOf which ChatGPT/OpenAI strict tool schemas can reject`,
  );
  assert.equal(
    "anyOf" in schema,
    false,
    `${pathLabel} uses anyOf which ChatGPT/OpenAI strict tool schemas can reject`,
  );
  assert.equal(
    typeof schema.type,
    "string",
    `${pathLabel} must declare an explicit JSON Schema "type"`,
  );

  if (schema.type === "array") {
    const items = schema.items as Record<string, unknown> | undefined;
    assert.ok(items && typeof items === "object", `${pathLabel} array must define items`);
    assertOpenAiCompatibleSchema(items, `${pathLabel}[]`);
  }

  if (schema.type === "object" && schema.properties && typeof schema.properties === "object") {
    for (const [k, v] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
      assertOpenAiCompatibleSchema(v, `${pathLabel}.${k}`);
    }
  }
}

test("All Envelope MCP tools pass OpenAI / ChatGPT strict JSON Schema and annotation checks", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-chatgpt-schema-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const pipeline = new AssetPipeline(new AssetCritic(vault), {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
      workRoot: path.join(tmp, "work"),
      library: new AssetLibrary(path.join(tmp, "library")),
    });
    const sessions = new SessionStore(path.join(tmp, "sessions.json"));
    const runners = new RunnerManager(sessions, path.join(tmp, "queue.json"));
    const bridge = new StudioBridgeServer({
      config,
      vault,
      refiner: new PromptRefiner(vault),
      pipeline,
      runners,
      sessions,
    });
    const mcp = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager: new LayoutManager(path.join(tmp, "layout.json")),
      gameDirector: new GameDirector(path.join(tmp, "plan.json")),
      blender: {
        ping: async () => true,
        getSceneInfo: async () => ({}),
        executePython: async () => "ok",
      } as BlenderExecutor,
      studio: bridge,
      runners,
    });

    const listResp = await mcp.handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (
      listResp?.result as {
        tools: Array<{
          name: string;
          description: string;
          inputSchema: Record<string, unknown>;
          annotations?: { readOnlyHint?: boolean };
        }>;
      }
    ).tools;

    assert.ok(tools.length >= 35, `Expected full Envelope tool catalog, got ${tools.length}`);
    for (const tool of tools) {
      assert.ok(
        tool.description.length > 0 && tool.description.length <= 1024,
        `Tool ${tool.name} description length (${tool.description.length}) must be 1..1024 chars for ChatGPT`,
      );
      assert.equal(tool.inputSchema.type, "object", `Tool ${tool.name} root schema must be object`);
      assertOpenAiCompatibleSchema(tool.inputSchema, tool.name);
      assert.ok(tool.annotations !== undefined, `Tool ${tool.name} should declare MCP annotations`);
    }

    const readTool = tools.find((t) => t.name === "list_style_vaults");
    assert.equal(readTool?.annotations?.readOnlyHint, true);
    const writeTool = tools.find((t) => t.name === "studio_write_script");
    assert.equal(writeTool?.annotations?.readOnlyHint, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Streamable HTTP /mcp endpoint supports ChatGPT lifecycle (CORS, initialize, 202 notification, tools/call, SSE, Bearer auth)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-chatgpt-http-"));
  const config = createDefaultConfig();
  config.bridge.port = 0;
  config.bridge.mcpAuthToken = "super-secret-chatgpt-token";

  const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
  const sessions = new SessionStore(path.join(tmp, "sessions.json"));
  const runners = new RunnerManager(sessions, path.join(tmp, "queue.json"));
  const pipeline = new AssetPipeline(new AssetCritic(vault), {
    storePath: path.join(tmp, "assets.json"),
    rendersRoot: path.join(tmp, "renders"),
    workRoot: path.join(tmp, "work"),
    library: new AssetLibrary(path.join(tmp, "library")),
  });
  const bridge = new StudioBridgeServer({
    config,
    vault,
    refiner: new PromptRefiner(vault),
    pipeline,
    runners,
    sessions,
  });
  const mcp = createEnvelopeMcpServer({
    config,
    vault,
    pipeline,
    layoutManager: new LayoutManager(path.join(tmp, "layout.json")),
    gameDirector: new GameDirector(path.join(tmp, "plan.json")),
    blender: {
      ping: async () => true,
      getSceneInfo: async () => ({}),
      executePython: async () => "ok",
    } as BlenderExecutor,
    studio: bridge,
    runners,
  });
  bridge.attachMcpServer(mcp);

  try {
    const { host, port } = await bridge.start();
    const mcpUrl = `http://${host}:${port}/mcp`;
    const authHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: "Bearer super-secret-chatgpt-token",
    };

    // 1. CORS Preflight OPTIONS /mcp succeeds without auth and exposes Mcp-Session-Id
    const preflight = await fetch(mcpUrl, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get("access-control-expose-headers") ?? "", /Mcp-Session-Id/i);

    // 2. Missing Bearer token -> 401 Unauthorized
    const unauth = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    assert.equal(unauth.status, 401);

    // 3. Valid Bearer token -> initialize returns protocolVersion + Mcp-Session-Id header
    const initRes = await fetch(mcpUrl, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", clientInfo: { name: "ChatGPT", version: "1.0" } },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get("mcp-session-id");
    assert.ok(sessionId && sessionId.length > 10);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    assert.equal(initJson.result.serverInfo.name, "envelope-roblox-mcp");

    // 4. notifications/initialized -> 202 Accepted (per MCP Streamable HTTP spec)
    const notifRes = await fetch(mcpUrl, {
      method: "POST",
      headers: { ...authHeaders, "Mcp-Session-Id": sessionId! },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(notifRes.status, 202);

    // 5. tools/call over HTTP executes list_style_vaults cleanly
    const callRes = await fetch(mcpUrl, {
      method: "POST",
      headers: { ...authHeaders, "Mcp-Session-Id": sessionId! },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_style_vaults", arguments: {} },
      }),
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as { result: { content: Array<{ text: string }> } };
    assert.match(callJson.result.content[0]!.text, /medium-realism/);

    // 6. Pure SSE Accept header returns valid event: message payload
    const sseRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: "Bearer super-secret-chatgpt-token",
        "Mcp-Session-Id": sessionId!,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get("content-type") ?? "", /text\/event-stream/);
    const sseText = await sseRes.text();
    assert.match(sseText, /^event: message\ndata: \{.*"id":3/s);

    // 7. GET /mcp discovery JSON & DELETE /mcp session teardown
    const infoRes = await fetch(mcpUrl, {
      headers: { Authorization: "Bearer super-secret-chatgpt-token" },
    });
    assert.equal(infoRes.status, 200);
    const infoJson = (await infoRes.json()) as { transport: string; toolCount: number };
    assert.equal(infoJson.transport, "streamable-http");
    assert.ok(infoJson.toolCount >= 35);

    const delRes = await fetch(mcpUrl, {
      method: "DELETE",
      headers: { Authorization: "Bearer super-secret-chatgpt-token", "Mcp-Session-Id": sessionId! },
    });
    assert.equal(delRes.status, 200);
  } finally {
    await bridge.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
