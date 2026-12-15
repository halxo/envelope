import crypto from "node:crypto";
import type http from "node:http";
import { resolveMcpAuthToken } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type { EnvelopeConfig } from "../core/types.ts";
import type { JsonRpcRequest, JsonRpcResponse, McpStdioServer } from "./mcpProtocol.ts";

/**
 * MCP Streamable HTTP Transport (spec 2025-03-26 / 2025-06-18) for ChatGPT (Web Connectors /
 * Developer Mode / Desktop), OpenAI Codex CLI, OpenAI Responses API, and remote MCP clients.
 *
 * Exposes:
 *   - POST   /mcp  (JSON-RPC 2.0 single & batch requests; returns JSON or SSE when requested)
 *   - GET    /mcp  (optional SSE server-push channel when Accept: text/event-stream, or server info JSON)
 *   - DELETE /mcp  (session teardown)
 *   - OPTIONS /mcp (CORS preflight for browser / ChatGPT clients)
 */
export class McpHttpTransport {
  private readonly sessions = new Set<string>();
  private readonly activeStreams = new Set<http.ServerResponse>();
  private mcpServer?: McpStdioServer;

  attachServer(server: McpStdioServer): void {
    this.mcpServer = server;
  }

  getServer(): McpStdioServer | undefined {
    return this.mcpServer;
  }

  closeAllStreams(): void {
    for (const res of this.activeStreams) {
      try {
        res.end();
      } catch {
        // ignore closed streams
      }
    }
    this.activeStreams.clear();
  }

  private setCorsHeaders(res: http.ServerResponse, sessionId?: string): void {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Accept, Authorization, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
    );
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version");
    if (sessionId) {
      res.setHeader("Mcp-Session-Id", sessionId);
    }
  }

  private isAuthorized(req: http.IncomingMessage, config: EnvelopeConfig): boolean {
    const requiredToken = resolveMcpAuthToken(config);
    if (!requiredToken) return true;

    const authHeader = String(req.headers.authorization ?? "").trim();
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      const provided = authHeader.slice(7).trim();
      if (provided === requiredToken) return true;
    }

    const apiKeyHeader = String(req.headers["x-api-key"] ?? "").trim();
    if (apiKeyHeader && apiKeyHeader === requiredToken) return true;

    return false;
  }

  async handleHttp(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    config: EnvelopeConfig,
    readBody: () => Promise<string>,
  ): Promise<boolean> {
    const method = req.method ?? "GET";
    const incomingSession =
      typeof req.headers["mcp-session-id"] === "string"
        ? req.headers["mcp-session-id"].trim()
        : undefined;

    this.setCorsHeaders(res, incomingSession);

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return true;
    }

    if (!this.isAuthorized(req, config)) {
      res.writeHead(401, {
        "Content-Type": "application/json; charset=utf-8",
        "WWW-Authenticate": 'Bearer realm="envelope-mcp"',
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message:
              "Unauthorized: provide Authorization: Bearer <ENVELOPE_MCP_TOKEN> (or X-API-Key) configured in envelope.config.json.",
          },
        }),
      );
      return true;
    }

    if (!this.mcpServer) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Envelope MCP server is not attached to this HTTP bridge." },
        }),
      );
      return true;
    }

    if (method === "DELETE") {
      if (incomingSession) {
        this.sessions.delete(incomingSession);
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, closed: Boolean(incomingSession) }));
      return true;
    }

    if (method === "GET") {
      const accept = String(req.headers.accept ?? "").toLowerCase();
      if (accept.includes("text/event-stream")) {
        const sid = incomingSession || crypto.randomUUID();
        this.sessions.add(sid);
        this.setCorsHeaders(res, sid);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        res.write(`: envelope-mcp streamable-http ready (session ${sid})\n\n`);
        this.activeStreams.add(res);

        const keepAlive = setInterval(() => {
          if (res.writableEnded) {
            clearInterval(keepAlive);
            return;
          }
          res.write(": ping\n\n");
        }, 25_000);
        keepAlive.unref?.();

        req.on("close", () => {
          clearInterval(keepAlive);
          this.activeStreams.delete(res);
        });
        return true;
      }

      // Friendly JSON discovery payload when probed via browser or curl
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify(
          {
            name: "envelope-roblox-mcp",
            transport: "streamable-http",
            protocolVersions: ["2025-06-18", "2025-03-26", "2024-11-05"],
            endpoint: "/mcp",
            authRequired: resolveMcpAuthToken(config).length > 0,
            toolCount: this.mcpServer.getToolDefinitions().length,
            clients: ["ChatGPT (Developer Mode / Connectors)", "OpenAI Codex CLI", "Claude Desktop", "Claude Code", "Antigravity"],
          },
          null,
          2,
        ),
      );
      return true;
    }

    if (method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET, POST, DELETE, OPTIONS" });
      res.end(JSON.stringify({ error: "Method Not Allowed" }));
      return true;
    }

    // POST /mcp — Streamable HTTP JSON-RPC 2.0 handler
    let parsed: unknown;
    try {
      const raw = await readBody();
      parsed = raw.trim() ? JSON.parse(raw) : null;
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      );
      return true;
    }

    if (!parsed || typeof parsed !== "object") {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid JSON-RPC 2.0 request body." },
        }),
      );
      return true;
    }

    const isBatch = Array.isArray(parsed);
    const requests = (isBatch ? parsed : [parsed]) as JsonRpcRequest[];
    const hasInitialize = requests.some((r) => r && r.method === "initialize");
    const sessionId =
      incomingSession || (hasInitialize ? crypto.randomUUID() : undefined);
    if (sessionId) {
      this.sessions.add(sessionId);
      this.setCorsHeaders(res, sessionId);
    }

    const responses: JsonRpcResponse[] = [];
    for (const rpc of requests) {
      const resp = await this.mcpServer.handleRequest(rpc);
      if (resp) {
        responses.push(resp);
      }
    }

    // Pure notifications MUST return 202 Accepted with no body per MCP Streamable HTTP spec
    if (responses.length === 0) {
      res.writeHead(202);
      res.end();
      return true;
    }

    const payload = isBatch ? responses : responses[0];
    const accept = String(req.headers.accept ?? "").toLowerCase();
    const prefersSseOnly =
      accept.includes("text/event-stream") && !accept.includes("application/json") && !accept.includes("*/*");

    if (prefersSseOnly) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
      res.end();
      return true;
    }

    logger.debug("McpHttpTransport", `Handled POST /mcp (${requests.map((r) => r.method).join(", ")})`);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
    return true;
  }
}
