import net from "node:net";
import { logger } from "../core/logger.ts";
import type { EnvelopeConfig } from "../core/types.ts";

export interface BlenderSocketResponse {
  status: "success" | "error";
  result?: unknown;
  message?: string;
}

export interface BlenderExecutor {
  ping(): Promise<boolean>;
  getSceneInfo(): Promise<unknown>;
  executePython(code: string): Promise<string>;
}

/**
 * Connects directly to a live `ahujasid/blender-mcp` addon running inside Blender
 * (default TCP JSON protocol on 127.0.0.1:9876).
 */
export class BlenderSocketClient implements BlenderExecutor {
  private readonly host: string;
  private readonly port: number;
  private readonly timeoutMs: number;

  constructor(host = "127.0.0.1", port = 9876, timeoutMs = 120_000) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
  }

  private sendCommand(type: string, params: Record<string, unknown> = {}): Promise<BlenderSocketResponse> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      const chunks: Buffer[] = [];
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };

      socket.setTimeout(this.timeoutMs);

      socket.on("connect", () => {
        const payload = JSON.stringify({ type, params });
        socket.write(payload, "utf8");
      });

      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const combined = Buffer.concat(chunks).toString("utf8").trim();
        try {
          const parsed = JSON.parse(combined) as BlenderSocketResponse;
          finish(() => resolve(parsed));
        } catch {
          // Wait for remaining TCP packets until complete JSON object arrives
        }
      });

      socket.on("timeout", () => {
        finish(() =>
          reject(
            new Error(
              `Timed out waiting for Blender MCP addon at ${this.host}:${this.port}. Ensure Blender is open and BlenderMCP server is started.`,
            ),
          ),
        );
      });

      socket.on("error", (err) => {
        finish(() =>
          reject(
            new Error(
              `Cannot connect to Blender MCP addon at ${this.host}:${this.port} (${err.message}). Open Blender and click "Connect to Claude" in the BlenderMCP sidebar.`,
            ),
          ),
        );
      });

      socket.on("end", () => {
        if (settled) return;
        const combined = Buffer.concat(chunks).toString("utf8").trim();
        if (!combined) {
          finish(() => reject(new Error("Blender MCP socket closed without returning data.")));
          return;
        }
        try {
          const parsed = JSON.parse(combined) as BlenderSocketResponse;
          finish(() => resolve(parsed));
        } catch (err) {
          finish(() =>
            reject(new Error(`Invalid JSON from Blender MCP addon: ${(err as Error).message}`)),
          );
        }
      });

      socket.connect(this.port, this.host);
    });
  }

  async ping(): Promise<boolean> {
    try {
      const resp = await this.sendCommand("get_scene_info", {});
      return resp.status === "success";
    } catch {
      return false;
    }
  }

  async getSceneInfo(): Promise<unknown> {
    const resp = await this.sendCommand("get_scene_info", {});
    if (resp.status !== "success") {
      throw new Error(resp.message ?? "Failed to query Blender scene info");
    }
    return resp.result;
  }

  async executePython(code: string): Promise<string> {
    logger.debug("BlenderSocketClient", "Executing bpy snippet", { length: code.length });
    const resp = await this.sendCommand("execute_code", { code });
    if (resp.status !== "success") {
      throw new Error(resp.message ?? "Blender execute_code failed");
    }
    if (typeof resp.result === "string") return resp.result;
    if (resp.result && typeof resp.result === "object" && "result" in resp.result) {
      return String((resp.result as { result: unknown }).result ?? "");
    }
    return JSON.stringify(resp.result ?? "");
  }
}

export function createBlenderClient(config: EnvelopeConfig): BlenderExecutor {
  return new BlenderSocketClient(config.blender.host, config.blender.port);
}
