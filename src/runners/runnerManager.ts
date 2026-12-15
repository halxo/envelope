import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT, STATE_DIR, resolveAnthropicApiKey } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type { SessionStore } from "../core/sessions.ts";
import type { EnvelopeConfig, PromptDispatchRecord } from "../core/types.ts";
import type { McpStdioServer } from "./mcpProtocol.ts";

export interface DispatchRequest {
  placeId: string;
  placeName?: string;
  mode: "accepted_refined" | "original_unmodified";
  promptToSend: string;
  originalPrompt: string;
  activeStyleId: string;
}

export class RunnerManager {
  private readonly queueFilePath: string;
  private readonly dispatches = new Map<string, PromptDispatchRecord>();
  private readonly pendingExternalQueue: PromptDispatchRecord[] = [];
  private readonly sessions: SessionStore;
  private toolExecutor?: McpStdioServer;

  constructor(sessions: SessionStore, queueFilePath: string = path.join(STATE_DIR, "prompt-queue.json")) {
    this.sessions = sessions;
    this.queueFilePath = queueFilePath;
    this.loadPersistedQueue();
  }

  private loadPersistedQueue(): void {
    if (!fs.existsSync(this.queueFilePath)) return;
    try {
      const items = JSON.parse(fs.readFileSync(this.queueFilePath, "utf8")) as PromptDispatchRecord[];
      for (const item of items) {
        this.dispatches.set(item.id, item);
        if (item.runnerProfile === "external-mcp" && item.status === "queued") {
          this.pendingExternalQueue.push(item);
        }
      }
    } catch {
      // ignore corrupted queue cache
    }
  }

  private persistQueue(): void {
    try {
      fs.mkdirSync(path.dirname(this.queueFilePath), { recursive: true });
      const recent = Array.from(this.dispatches.values()).slice(-30);
      fs.writeFileSync(this.queueFilePath, `${JSON.stringify(recent, null, 2)}\n`, "utf8");
    } catch {
      // non-fatal
    }
  }

  attachToolExecutor(server: McpStdioServer): void {
    this.toolExecutor = server;
  }

  listDispatches(): PromptDispatchRecord[] {
    return Array.from(this.dispatches.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  getDispatch(id: string): PromptDispatchRecord | undefined {
    return this.dispatches.get(id);
  }

  popNextExternalPrompt(): PromptDispatchRecord | null {
    const next = this.pendingExternalQueue.shift() ?? null;
    if (next) {
      next.status = "running";
      next.updatedAt = new Date().toISOString();
      this.persistQueue();
    }
    return next;
  }

  dispatch(req: DispatchRequest, config: EnvelopeConfig): PromptDispatchRecord {
    const now = new Date().toISOString();
    const record: PromptDispatchRecord = {
      id: crypto.randomUUID(),
      placeId: req.placeId || "local-unsaved",
      mode: req.mode,
      promptSent: req.promptToSend,
      originalPrompt: req.originalPrompt,
      runnerProfile: config.runner.activeProfile,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };

    this.dispatches.set(record.id, record);

    const session = this.sessions.getOrCreate(
      record.placeId,
      req.placeName ?? "Untitled Place",
      req.activeStyleId,
    );

    if (config.runner.activeProfile === "external-mcp") {
      this.pendingExternalQueue.push(record);
      this.persistQueue();
      logger.info("RunnerManager", `Queued prompt ${record.id} for external MCP host`);
      return record;
    }

    this.persistQueue();

    // Run asynchronously so the Roblox Studio GUI receives an immediate dispatch handle
    void this.executeRecord(record, session.claudeSessionId, session.antigravitySessionId, config);
    return record;
  }

  private async executeRecord(
    record: PromptDispatchRecord,
    claudeSessionId: string | undefined,
    antigravitySessionId: string | undefined,
    config: EnvelopeConfig,
  ): Promise<void> {
    record.status = "running";
    record.updatedAt = new Date().toISOString();

    try {
      switch (record.runnerProfile) {
        case "claude-code": {
          const res = await this.runClaudeCodeCli(record.promptSent, claudeSessionId, config);
          record.output = res.output;
          if (res.sessionId && config.runner.continueSessionsPerPlace) {
            record.sessionId = res.sessionId;
            this.sessions.updateRunnerSession(record.placeId, {
              claudeSessionId: res.sessionId,
            });
          }
          break;
        }
        case "antigravity": {
          const res = await this.runAntigravityCli(record.promptSent, antigravitySessionId, config);
          record.output = res.output;
          if (res.sessionId && config.runner.continueSessionsPerPlace) {
            record.sessionId = res.sessionId;
            this.sessions.updateRunnerSession(record.placeId, {
              antigravitySessionId: res.sessionId,
            });
          }
          break;
        }
        case "anthropic-api": {
          const output = await this.runAnthropicApi(record, config);
          record.output = output;
          break;
        }
        case "external-mcp":
          break;
      }

      record.status = "completed";
      record.updatedAt = new Date().toISOString();
    } catch (err) {
      record.status = "failed";
      record.error = err instanceof Error ? err.message : String(err);
      record.updatedAt = new Date().toISOString();
      logger.error("RunnerManager", `Dispatch ${record.id} failed: ${record.error}`);
    }
  }

  private runClaudeCodeCli(
    prompt: string,
    sessionId: string | undefined,
    config: EnvelopeConfig,
  ): Promise<{ output: string; sessionId?: string }> {
    return new Promise((resolve, reject) => {
      const args = ["-p", prompt, "--output-format", "json"];
      if (sessionId && config.runner.continueSessionsPerPlace) {
        args.push("--resume", sessionId);
      }

      const child = spawn(config.runner.claudeCodeCommand, args, {
        cwd: PROJECT_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += String(d)));
      child.stderr.on("data", (d) => (stderr += String(d)));

      child.on("error", (err) => {
        reject(
          new Error(
            `Failed to launch Claude Code CLI ("${config.runner.claudeCodeCommand}"): ${err.message}. Install Claude Code or switch runner.activeProfile to "anthropic-api", "antigravity", or "external-mcp".`,
          ),
        );
      });

      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Claude Code CLI exited with code ${code}: ${stderr || stdout}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as { result?: string; session_id?: string };
          resolve({
            output: parsed.result ?? stdout,
            sessionId: parsed.session_id,
          });
        } catch {
          resolve({ output: stdout.trim() });
        }
      });
    });
  }

  private runAntigravityCli(
    prompt: string,
    _sessionId: string | undefined,
    config: EnvelopeConfig,
  ): Promise<{ output: string; sessionId?: string }> {
    return new Promise((resolve, reject) => {
      const args = ["chat", prompt];
      const child = spawn(config.runner.antigravityCommand, args, {
        cwd: PROJECT_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += String(d)));
      child.stderr.on("data", (d) => (stderr += String(d)));

      child.on("error", (err) => {
        reject(
          new Error(
            `Failed to launch Antigravity CLI ("${config.runner.antigravityCommand}"): ${err.message}. Ensure 'agy' is in PATH or switch runner.activeProfile to "external-mcp".`,
          ),
        );
      });

      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Antigravity CLI exited with code ${code}: ${stderr || stdout}`));
          return;
        }
        resolve({ output: stdout.trim() });
      });
    });
  }

  /**
   * Direct Anthropic Messages API runner with native Envelope MCP tool-use loop!
   */
  private async runAnthropicApi(
    record: PromptDispatchRecord,
    config: EnvelopeConfig,
  ): Promise<string> {
    const apiKey = resolveAnthropicApiKey(config);
    if (!apiKey) {
      throw new Error(
        "Anthropic API key not configured. Set ANTHROPIC_API_KEY or configure runner.anthropicApiKey.",
      );
    }

    const session = this.sessions.getOrCreate(record.placeId, "Untitled Place", config.vault.defaultStyle);
    const messages: Array<{ role: "user" | "assistant"; content: unknown }> =
      config.runner.continueSessionsPerPlace
        ? session.anthropicMessages.map((m) => ({ role: m.role, content: m.content }))
        : [];
    messages.push({ role: "user", content: record.promptSent });

    const tools = (this.toolExecutor?.getToolDefinitions() ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));

    let finalText = "";

    // Up to 20 tool-use rounds per accepted prompt
    for (let step = 0; step < 20; step += 1) {
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.runner.anthropicModel,
          max_tokens: 4096,
          system:
            "You are Claude operating inside Envelope for Roblox Studio. Follow the active Visual Style Vault strictly, NEVER build 3D models inside Roblox Studio (use Blender MCP only), declare all assets and run 2-3 Gemini critique passes on critical assets before exporting, and verify Studio Output logs.",
          tools,
          messages,
        }),
        signal: AbortSignal.timeout(120_000),
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`Anthropic API HTTP ${resp.status}: ${errBody.slice(0, 400)}`);
      }

      const data = (await resp.json()) as {
        stop_reason?: string;
        content: Array<
          | { type: "text"; text: string }
          | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
        >;
      };

      messages.push({ role: "assistant", content: data.content });

      const textChunks = data.content
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map((b) => b.text);
      if (textChunks.length > 0) {
        finalText = textChunks.join("\n");
      }

      const toolUses = data.content.filter(
        (b): b is { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } =>
          b.type === "tool_use",
      );

      if (toolUses.length === 0 || data.stop_reason !== "tool_use" || !this.toolExecutor) {
        break;
      }

      const toolResults: Array<Record<string, unknown>> = [];
      for (const tu of toolUses) {
        const res = await this.toolExecutor.callToolByName(tu.name, tu.input);
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          is_error: Boolean(res.isError),
          content: res.content.map((block) =>
            block.type === "image"
              ? {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: block.mimeType,
                    data: block.data,
                  },
                }
              : { type: "text", text: block.text },
          ),
        });
      }
      messages.push({ role: "user", content: toolResults });
    }

    if (config.runner.continueSessionsPerPlace) {
      this.sessions.appendAnthropicTurn(record.placeId, record.promptSent, finalText);
    }

    return finalText;
  }
}
