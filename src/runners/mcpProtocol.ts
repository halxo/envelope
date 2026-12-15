import readline from "node:readline";
import { logger } from "../core/logger.ts";

export interface McpTextContent {
  type: "text";
  text: string;
}

export interface McpImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type McpContentBlock = McpTextContent | McpImageContent;

export interface McpToolResult {
  content: McpContentBlock[];
  isError?: boolean;
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
  handler: (args: Record<string, unknown>) => Promise<McpToolResult>;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  read: () => Promise<string>;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export class McpStdioServer {
  private readonly serverName: string;
  private readonly serverVersion: string;
  private readonly tools = new Map<string, McpToolDefinition>();
  private readonly resources = new Map<string, McpResourceDefinition>();

  constructor(serverName: string, serverVersion: string) {
    this.serverName = serverName;
    this.serverVersion = serverVersion;
  }

  registerTool(tool: McpToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  setToolAnnotations(name: string, annotations: McpToolAnnotations): void {
    const existing = this.tools.get(name);
    if (existing) {
      existing.annotations = { ...(existing.annotations ?? {}), ...annotations };
    }
  }

  registerResource(resource: McpResourceDefinition): void {
    this.resources.set(resource.uri, resource);
  }

  getToolDefinitions(): McpToolDefinition[] {
    return Array.from(this.tools.values());
  }

  async callToolByName(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
    }
    try {
      return await tool.handler(args);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("McpStdioServer", `Tool ${name} threw error: ${message}`);
      return {
        isError: true,
        content: [{ type: "text", text: `Error in ${name}: ${message}` }],
      };
    }
  }

  async handleRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    // Notifications have no id and expect no response
    const isNotification = req.id === undefined;

    try {
      switch (req.method) {
        case "initialize": {
          const clientVersion =
            typeof req.params?.protocolVersion === "string"
              ? req.params.protocolVersion
              : "2024-11-05";
          return {
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              protocolVersion: clientVersion,
              capabilities: {
                tools: { listChanged: false },
                resources: { subscribe: false, listChanged: false },
              },
              serverInfo: {
                name: this.serverName,
                version: this.serverVersion,
              },
            },
          };
        }

        case "notifications/initialized":
        case "notifications/cancelled":
          return null;

        case "ping":
          return { jsonrpc: "2.0", id: req.id ?? null, result: {} };

        case "tools/list": {
          const list = Array.from(this.tools.values()).map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            ...(t.annotations ? { annotations: t.annotations } : {}),
          }));
          return { jsonrpc: "2.0", id: req.id ?? null, result: { tools: list } };
        }

        case "tools/call": {
          const params = req.params ?? {};
          const name = String(params.name ?? "");
          const args =
            params.arguments && typeof params.arguments === "object"
              ? (params.arguments as Record<string, unknown>)
              : {};
          const result = await this.callToolByName(name, args);
          return { jsonrpc: "2.0", id: req.id ?? null, result };
        }

        case "resources/list": {
          const list = Array.from(this.resources.values()).map((r) => ({
            uri: r.uri,
            name: r.name,
            description: r.description,
            mimeType: r.mimeType,
          }));
          return { jsonrpc: "2.0", id: req.id ?? null, result: { resources: list } };
        }

        case "resources/read": {
          const uri = String(req.params?.uri ?? "");
          const res = this.resources.get(uri);
          if (!res) {
            return {
              jsonrpc: "2.0",
              id: req.id ?? null,
              error: { code: -32602, message: `Resource not found: ${uri}` },
            };
          }
          const text = await res.read();
          return {
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              contents: [{ uri: res.uri, mimeType: res.mimeType, text }],
            },
          };
        }

        default: {
          if (isNotification) return null;
          return {
            jsonrpc: "2.0",
            id: req.id ?? null,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          };
        }
      }
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  startStdio(
    input: NodeJS.ReadableStream = process.stdin,
    output: NodeJS.WritableStream = process.stdout,
  ): void {
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    logger.info("McpStdioServer", `${this.serverName} v${this.serverVersion} listening on stdio`);

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      void (async () => {
        try {
          const req = JSON.parse(trimmed) as JsonRpcRequest;
          const resp = await this.handleRequest(req);
          if (resp) {
            output.write(`${JSON.stringify(resp)}\n`);
          }
        } catch (err) {
          const parseErr: JsonRpcResponse = {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32700,
              message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
            },
          };
          output.write(`${JSON.stringify(parseErr)}\n`);
        }
      })();
    });
  }
}

export function textResult(text: string): McpToolResult {
  return { content: [{ type: "text", text }] };
}

export function jsonResult(data: unknown): McpToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}
