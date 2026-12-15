import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AssetPipeline } from "../blender/assetPipeline.ts";
import { HeadlessBlenderPool } from "../blender/headlessWorkerPool.ts";
import {
  redactConfig,
  resolveGeminiApiKey,
  resolveMcpAuthToken,
  resolveOpenCloudApiKey,
  resolveStagingDir,
  resolveVaultDir,
  saveConfig,
} from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type { SessionStore } from "../core/sessions.ts";
import type {
  EnvelopeConfig,
  ReferenceImageEntry,
  SmartStudioSnapshot,
  StudioCommand,
  StudioCommandResult,
  StudioLogEntry,
} from "../core/types.ts";
import { GeminiClient } from "../gemini/client.ts";
import type { PromptRefiner } from "../gemini/promptRefiner.ts";
import { SceneCritic } from "../gemini/sceneCritic.ts";
import { McpHttpTransport } from "../runners/mcpHttpTransport.ts";
import type { McpStdioServer } from "../runners/mcpProtocol.ts";
import type { RunnerManager } from "../runners/runnerManager.ts";
import type { VaultManager } from "../vault/vaultManager.ts";
import { tryHandlePreviewRoute } from "../web/previewServer.ts";
import { GameDirector } from "../world/gameDirector.ts";
import { LayoutManager } from "../world/layoutManager.ts";
import { ScenePipeline } from "../world/scenePipeline.ts";

export interface StudioCommandDispatcher {
  isStudioConnected(): boolean;
  getLatestSnapshot(): SmartStudioSnapshot | undefined;
  getRecentLogs(limit?: number): StudioLogEntry[];
  getActivePlaceInfo(): { placeId: string; placeName: string; activeStyleId: string };
  fetchActivePlaceInfo?: () => Promise<{ placeId: string; placeName: string; activeStyleId: string }>;
  popNextExternalPrompt?: () => Promise<unknown>;
  setActiveStyle(styleId: string, placeId?: string): void;
  sendCommand(
    type: string,
    payload?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown>;
}

interface PendingCommandEntry {
  command: StudioCommand;
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class StudioBridgeServer implements StudioCommandDispatcher {
  private server?: http.Server;
  private config: EnvelopeConfig;
  private readonly configPath?: string;
  private readonly vault: VaultManager;
  private readonly refiner: PromptRefiner;
  private readonly pipeline: AssetPipeline;
  private readonly layoutManager: LayoutManager;
  private readonly scenePipeline: ScenePipeline;
  private readonly gameDirector: GameDirector;
  private readonly runners: RunnerManager;
  private readonly sessions: SessionStore;
  private readonly mcpHttp = new McpHttpTransport();

  private lastHeartbeatAt = 0;
  private activePlaceId = "local-unsaved";
  private activePlaceName = "Untitled Place";
  private latestSnapshot?: SmartStudioSnapshot;
  private logBuffer: StudioLogEntry[] = [];

  private commandQueue: StudioCommand[] = [];
  private readonly pendingCommands = new Map<string, PendingCommandEntry>();
  private pollWaiters: Array<(cmds: StudioCommand[]) => void> = [];

  constructor(deps: {
    config: EnvelopeConfig;
    configPath?: string;
    vault: VaultManager;
    refiner: PromptRefiner;
    pipeline: AssetPipeline;
    layoutManager?: LayoutManager;
    scenePipeline?: ScenePipeline;
    gameDirector?: GameDirector;
    runners: RunnerManager;
    sessions: SessionStore;
  }) {
    this.config = deps.config;
    this.configPath = deps.configPath;
    this.vault = deps.vault;
    this.refiner = deps.refiner;
    this.pipeline = deps.pipeline;
    this.layoutManager = deps.layoutManager ?? new LayoutManager();
    this.scenePipeline = deps.scenePipeline ?? new ScenePipeline(new SceneCritic(deps.vault));
    this.gameDirector = deps.gameDirector ?? new GameDirector();
    this.runners = deps.runners;
    this.sessions = deps.sessions;
  }

  getConfig(): EnvelopeConfig {
    return this.config;
  }

  isStudioConnected(): boolean {
    return Date.now() - this.lastHeartbeatAt < 25_000;
  }

  getLatestSnapshot(): SmartStudioSnapshot | undefined {
    return this.latestSnapshot;
  }

  getRecentLogs(limit = 50): StudioLogEntry[] {
    return this.logBuffer.slice(-limit);
  }

  getActivePlaceInfo(): { placeId: string; placeName: string; activeStyleId: string } {
    const override = this.config.vault.placeStyleOverrides[this.activePlaceId];
    const session = this.sessions.getOrCreate(
      this.activePlaceId,
      this.activePlaceName,
      override || this.config.vault.defaultStyle,
    );
    return {
      placeId: session.placeId,
      placeName: session.placeName,
      activeStyleId: override || session.activeStyleId || this.config.vault.defaultStyle,
    };
  }

  setActiveStyle(styleId: string, placeId?: string): void {
    if (!this.vault.hasStyle(styleId)) {
      throw new Error(`Unknown Visual Style Vault: "${styleId}"`);
    }
    const targetPlace = placeId || this.activePlaceId;
    this.config.vault.placeStyleOverrides[targetPlace] = styleId;
    this.sessions.setPlaceStyle(targetPlace, styleId, this.activePlaceName);
    if (this.configPath) {
      saveConfig(this.config, this.configPath);
    }
  }

  sendCommand(
    type: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const command: StudioCommand = {
        id: crypto.randomUUID(),
        type,
        payload,
        createdAt: Date.now(),
      };

      const timer = setTimeout(() => {
        this.pendingCommands.delete(command.id);
        this.commandQueue = this.commandQueue.filter((c) => c.id !== command.id);
        reject(
          new Error(
            `Timed out waiting for Roblox Studio plugin to execute "${type}". Ensure Roblox Studio is open and the Envelope plugin is connected.`,
          ),
        );
      }, timeoutMs);

      this.pendingCommands.set(command.id, { command, resolve, reject, timer });
      this.commandQueue.push(command);
      this.flushPollWaiters();
    });
  }

  private flushPollWaiters(): void {
    if (this.commandQueue.length === 0 || this.pollWaiters.length === 0) return;
    const cmds = this.commandQueue.splice(0, this.commandQueue.length);
    const waiter = this.pollWaiters.shift();
    waiter?.(cmds);
  }

  async start(host = this.config.bridge.host, port = this.config.bridge.port): Promise<{ host: string; port: number }> {
    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, host, () => resolve());
    });

    const addr = this.server.address();
    const actualPort = typeof addr === "object" && addr ? addr.port : port;
    logger.info("StudioBridgeServer", `Listening on http://${host}:${actualPort} (Web UI: /ui)`);
    return { host, port: actualPort };
  }

  attachMcpServer(mcpServer: McpStdioServer): void {
    this.mcpHttp.attachServer(mcpServer);
  }

  async stop(): Promise<void> {
    this.mcpHttp.closeAllStreams();
    for (const waiter of this.pollWaiters) {
      waiter([]);
    }
    this.pollWaiters = [];
    for (const pending of this.pendingCommands.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Envelope StudioBridgeServer shut down"));
    }
    this.pendingCommands.clear();
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const pathname = parsedUrl.pathname;

    // MCP Streamable HTTP endpoint for ChatGPT (Developer Mode / Connectors / Desktop),
    // OpenAI Codex CLI, OpenAI Responses API, and remote MCP clients
    if (pathname === "/mcp" || pathname === "/mcp/") {
      await this.mcpHttp.handleHttp(req, res, this.config, () => readRawBody(req));
      return;
    }

    // Local CORS headers for web preview UI
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (tryHandlePreviewRoute(req, res, pathname, this.vault)) {
      return;
    }

    try {
      // --- Health ---
      if (req.method === "GET" && pathname === "/api/health") {
        const place = this.getActivePlaceInfo();
        sendJson(res, 200, {
          ok: true,
          studioConnected: this.isStudioConnected(),
          placeId: place.placeId,
          placeName: place.placeName,
          activeStyleId: place.activeStyleId,
          runnerProfile: this.config.runner.activeProfile,
          promptRefinerModel: this.config.gemini.promptRefinerModel,
          visualCriticModel: this.config.gemini.visualCriticModel,
          webViewerUrl: `http://${this.config.bridge.host}:${this.config.bridge.port}/ui`,
        });
        return;
      }

      // --- Studio Heartbeat ---
      if (req.method === "POST" && pathname === "/api/studio/heartbeat") {
        const body = await readJsonBody(req);
        this.lastHeartbeatAt = Date.now();
        if (typeof body.placeId === "string" && body.placeId) {
          this.activePlaceId = body.placeId;
        }
        if (typeof body.placeName === "string" && body.placeName) {
          this.activePlaceName = body.placeName;
        }
        const place = this.getActivePlaceInfo();
        sendJson(res, 200, {
          ok: true,
          activeStyleId: place.activeStyleId,
          pendingCommands: this.commandQueue.length,
        });
        return;
      }

      // --- Studio Command Long-Poll ---
      if (req.method === "GET" && pathname === "/api/studio/poll") {
        this.lastHeartbeatAt = Date.now();
        const waitMs = Math.min(
          15_000,
          Math.max(0, Number(parsedUrl.searchParams.get("waitMs") ?? 8000)),
        );

        if (this.commandQueue.length > 0 || waitMs === 0) {
          const cmds = this.commandQueue.splice(0, this.commandQueue.length);
          sendJson(res, 200, { commands: cmds });
          return;
        }

        const cmds = await new Promise<StudioCommand[]>((resolve) => {
          const waiter = (arr: StudioCommand[]) => {
            clearTimeout(timer);
            resolve(arr);
          };
          const timer = setTimeout(() => {
            this.pollWaiters = this.pollWaiters.filter((w) => w !== waiter);
            resolve([]);
          }, waitMs);
          this.pollWaiters.push(waiter);
        });

        sendJson(res, 200, { commands: cmds });
        return;
      }

      // --- Studio Command Result ---
      if (req.method === "POST" && pathname === "/api/studio/result") {
        const result = (await readJsonBody(req)) as unknown as StudioCommandResult;
        this.lastHeartbeatAt = Date.now();
        const entry = this.pendingCommands.get(result.commandId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingCommands.delete(result.commandId);
          if (result.ok) {
            entry.resolve(result.data);
          } else {
            entry.reject(new Error(result.error ?? "Roblox Studio command failed"));
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // --- Studio Snapshot Push ---
      if (req.method === "POST" && pathname === "/api/studio/snapshot") {
        const snapshot = (await readJsonBody(req)) as unknown as SmartStudioSnapshot;
        this.lastHeartbeatAt = Date.now();
        if (snapshot.placeId) this.activePlaceId = snapshot.placeId;
        if (snapshot.placeName) this.activePlaceName = snapshot.placeName;
        this.latestSnapshot = {
          ...snapshot,
          activeStyleId: this.getActivePlaceInfo().activeStyleId,
          capturedAt: snapshot.capturedAt || new Date().toISOString(),
        };
        sendJson(res, 200, { ok: true });
        return;
      }

      // --- Studio Output Logs Push ---
      if (req.method === "POST" && pathname === "/api/studio/logs") {
        const body = await readJsonBody(req);
        this.lastHeartbeatAt = Date.now();
        if (Array.isArray(body.logs)) {
          for (const item of body.logs as StudioLogEntry[]) {
            this.logBuffer.push(item);
          }
          if (this.logBuffer.length > 300) {
            this.logBuffer = this.logBuffer.slice(-300);
          }
        }
        sendJson(res, 200, { ok: true, buffered: this.logBuffer.length });
        return;
      }

      // --- Internal MCP Proxy Endpoint for Studio Commands ---
      if (req.method === "POST" && pathname === "/api/studio/command") {
        const body = await readJsonBody(req);
        const type = String(body.type ?? "");
        const payload = (body.payload as Record<string, unknown> | undefined) ?? {};
        const timeoutMs = Number(body.timeoutMs ?? 30_000);
        const data = await this.sendCommand(type, payload, timeoutMs);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      // --- Gemini Prompt Refiner Gate ---
      if (req.method === "POST" && pathname === "/api/prompt/refine") {
        const body = await readJsonBody(req);
        const rawPrompt = String(body.prompt ?? "").trim();
        if (!rawPrompt) {
          sendJson(res, 400, { error: "Prompt cannot be empty." });
          return;
        }
        const snapshot = (body.snapshot as SmartStudioSnapshot | undefined) ?? this.latestSnapshot;
        if (snapshot?.placeId) this.activePlaceId = snapshot.placeId;
        if (snapshot?.placeName) this.activePlaceName = snapshot.placeName;

        const place = this.getActivePlaceInfo();
        const refined = await this.refiner.refine(
          {
            rawPrompt,
            snapshot,
            activeStyleId: String(body.activeStyleId || place.activeStyleId),
            iteration: Number(body.iteration ?? 1),
            previousRefinedPrompt:
              typeof body.previousRefinedPrompt === "string"
                ? body.previousRefinedPrompt
                : undefined,
            tweakNote: typeof body.tweakNote === "string" ? body.tweakNote : undefined,
          },
          this.config,
        );
        sendJson(res, 200, refined);
        return;
      }

      // --- Dispatch Accepted or Original Prompt to Runner ---
      if (req.method === "POST" && pathname === "/api/prompt/dispatch") {
        const body = await readJsonBody(req);
        const place = this.getActivePlaceInfo();
        const mode =
          body.mode === "original_unmodified" ? "original_unmodified" : "accepted_refined";
        const promptToSend = String(body.promptToSend ?? "").trim();
        const originalPrompt = String(body.originalPrompt ?? promptToSend).trim();
        if (!promptToSend) {
          sendJson(res, 400, { error: "promptToSend is required." });
          return;
        }
        const record = this.runners.dispatch(
          {
            placeId: String(body.placeId || place.placeId),
            placeName: String(body.placeName || place.placeName),
            mode,
            promptToSend,
            originalPrompt,
            activeStyleId: String(body.activeStyleId || place.activeStyleId),
          },
          this.config,
        );
        // Auto-initialize a persisted 6-phase Game Plan if none is active (or when starting fresh)
        if (!this.gameDirector.getPlan() || body.startNewPlan === true) {
          this.gameDirector.initPlan(
            {
              title: originalPrompt.slice(0, 64),
              originalPrompt,
              refinedBlueprint: promptToSend,
              styleId: String(body.activeStyleId || place.activeStyleId),
              placeId: String(body.placeId || place.placeId),
            },
            place.activeStyleId,
            place.placeId,
          );
        }
        sendJson(res, 202, record);
        return;
      }

      if (req.method === "GET" && pathname === "/api/prompt/dispatches") {
        sendJson(res, 200, { dispatches: this.runners.listDispatches().slice(0, 20) });
        return;
      }

      if (req.method === "POST" && pathname === "/api/prompt/next-external") {
        const next = this.runners.popNextExternalPrompt();
        sendJson(res, 200, { hasPendingPrompt: Boolean(next), prompt: next });
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/prompt/dispatch/")) {
        const id = decodeURIComponent(pathname.slice("/api/prompt/dispatch/".length));
        const record = this.runners.getDispatch(id);
        if (!record) {
          sendJson(res, 404, { error: "Dispatch not found" });
          return;
        }
        sendJson(res, 200, record);
        return;
      }

      // --- Reset Place Chat Session ---
      if (req.method === "POST" && pathname === "/api/session/reset") {
        const body = await readJsonBody(req);
        const placeId = String(body.placeId || this.activePlaceId);
        const session = this.sessions.resetChat(placeId);
        sendJson(res, 200, { ok: true, session });
        return;
      }

      // --- Vault Styles & Lighting ---
      if (req.method === "GET" && pathname === "/api/vault/styles") {
        const place = this.getActivePlaceInfo();
        sendJson(res, 200, {
          activeStyleId: place.activeStyleId,
          styles: this.vault.listStyles(),
        });
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/vault/style/")) {
        const styleId = decodeURIComponent(pathname.slice("/api/vault/style/".length));
        const doc = this.vault.loadActiveStyle(styleId);
        sendJson(res, 200, doc);
        return;
      }

      if (req.method === "POST" && pathname === "/api/vault/active-style") {
        const body = await readJsonBody(req);
        const styleId = String(body.styleId ?? "");
        const placeId = typeof body.placeId === "string" ? body.placeId : undefined;
        this.setActiveStyle(styleId, placeId);
        sendJson(res, 200, { ok: true, activeStyleId: styleId });
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/vault/style/") && pathname.endsWith("/add-reference")) {
        const styleId = decodeURIComponent(
          pathname.slice("/api/vault/style/".length, -"/add-reference".length),
        );
        if (!this.vault.hasStyle(styleId)) {
          sendJson(res, 404, { error: `Unknown style vault: ${styleId}` });
          return;
        }
        const body = await readJsonBody(req);
        const url = String(body.url ?? "").trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
          sendJson(res, 400, { error: "Provide a valid http:// or https:// image URL." });
          return;
        }
        const title = String(body.title ?? "Online Style Reference").trim();
        const focus = String(body.focus ?? "Visual style target").trim();
        const caption = String(body.caption ?? title).trim();

        const manifestPath = path.join(resolveVaultDir(this.config), "styles", styleId, "references.json");
        const existing = fs.existsSync(manifestPath)
          ? (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as ReferenceImageEntry[])
          : [];
        const id = `${styleId}-web-${crypto.randomBytes(3).toString("hex")}`;
        existing.unshift({
          id,
          title,
          url,
          license: "User Added Online Reference",
          sourcePage: url,
          focus,
          caption,
        });
        fs.writeFileSync(manifestPath, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
        const sync = await this.vault.referenceCache.syncStyleReferences(styleId, false);
        sendJson(res, 200, { ok: true, id, sync });
        return;
      }

      if (req.method === "POST" && pathname === "/api/gemini/test") {
        const apiKey = resolveGeminiApiKey(this.config);
        const client = new GeminiClient();
        const testRes = await client.generateContent({
          apiKey,
          model: this.config.gemini.promptRefinerModel,
          parts: [{ text: 'Reply with ONLY the word "OK".' }],
          maxOutputTokens: 32,
          maxRetries: 1,
        });
        sendJson(res, 200, {
          ok: true,
          model: testRes.model,
          reply: testRes.text,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/roblox/test-open-cloud") {
        const apiKey = resolveOpenCloudApiKey(this.config);
        if (!apiKey) {
          sendJson(res, 400, { ok: false, error: "Roblox Open Cloud API key is not configured." });
          return;
        }
        const resp = await fetch("https://apis.roblox.com/assets/v1/assets/1", {
          headers: { "x-api-key": apiKey },
          signal: AbortSignal.timeout(10_000),
        });
        const body = await resp.text();
        if (resp.status === 403 || resp.status === 401) {
          sendJson(res, 200, {
            ok: false,
            status: resp.status,
            error:
              "Key lacks Roblox 'assets' Read+Write permission (or expired). Create a key at create.roblox.com/dashboard/credentials with API System = assets (Read + Write).",
            raw: body.slice(0, 250),
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          status: resp.status,
          message: "Open Cloud Assets API permission verified!",
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/vault/apply-lighting") {
        const body = await readJsonBody(req);
        const place = this.getActivePlaceInfo();
        const styleId = String(body.styleId || place.activeStyleId);
        const doc = this.vault.loadActiveStyle(styleId, []);
        const result = await this.sendCommand("apply_lighting_preset", {
          styleId,
          preset: doc.lightingPreset,
        });
        sendJson(res, 200, { ok: true, styleId, result });
        return;
      }

      // --- Local Staging & 1-Click Studio Auto-Swapper (Milestone 5) ---
      if (req.method === "GET" && pathname === "/api/studio/staging") {
        const stagingDir = resolveStagingDir(this.config);
        const files: Array<{ name: string; fullPath: string; bytes: number; modifiedAt: string }> = [];
        if (fs.existsSync(stagingDir)) {
          for (const entry of fs.readdirSync(stagingDir).sort()) {
            const lower = entry.toLowerCase();
            if (!lower.endsWith(".glb") && !lower.endsWith(".fbx")) continue;
            const fullPath = path.join(stagingDir, entry);
            const stat = fs.statSync(fullPath);
            files.push({
              name: entry,
              fullPath,
              bytes: stat.size,
              modifiedAt: stat.mtime.toISOString(),
            });
          }
        }
        files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
        sendJson(res, 200, { stagingDir, files });
        return;
      }

      if (req.method === "POST" && pathname === "/api/studio/autoswap") {
        const result = await this.sendCommand("autoswap_imported_meshes", {}, 20_000);
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/studio/audit-map") {
        const layout = this.layoutManager.getLayout();
        const result = await this.sendCommand(
          "audit_map",
          {
            worldName: layout?.worldName ?? "GameWorld",
            rooms: layout?.rooms ?? [],
          },
          20_000,
        );
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/studio/verify-integrity") {
        const layout = this.layoutManager.getLayout();
        const result = await this.sendCommand(
          "verify_game_integrity",
          {
            worldName: layout?.worldName ?? "GameWorld",
            rooms: layout?.rooms ?? [],
          },
          30_000,
        );
        sendJson(res, 200, { ok: true, result });
        return;
      }

      // --- Reusable Local Asset Library & Parallel Headless Blender Workers (Milestones 6 & 7) ---
      if (req.method === "GET" && pathname === "/api/library") {
        const styleId = parsedUrl.searchParams.get("styleId") || undefined;
        const query = parsedUrl.searchParams.get("query") || undefined;
        const entries = styleId || query
          ? this.pipeline.library.search({ styleId, query, limit: 50 })
          : this.pipeline.library.listAll();
        sendJson(res, 200, { count: entries.length, entries });
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/library/") && pathname.endsWith("/preview")) {
        const entryId = decodeURIComponent(
          pathname.slice("/api/library/".length, -"/preview".length),
        );
        const entry = this.pipeline.library.getEntry(entryId);
        if (!entry?.previewImagePath || !fs.existsSync(entry.previewImagePath)) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Library preview not found");
          return;
        }
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache" });
        fs.createReadStream(entry.previewImagePath).pipe(res);
        return;
      }

      if (req.method === "GET" && pathname === "/api/parallel/jobs") {
        const pool = new HeadlessBlenderPool();
        sendJson(res, 200, {
          blenderBin: pool.getBlenderBinary(),
          jobs: pool.listJobs(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/mcp/info") {
        const mcpSrv = this.mcpHttp.getServer();
        const localUrl = `http://${this.config.bridge.host}:${this.config.bridge.port}/mcp`;
        sendJson(res, 200, {
          attached: Boolean(mcpSrv),
          endpoint: localUrl,
          transport: "streamable-http",
          authRequired: resolveMcpAuthToken(this.config).length > 0,
          toolCount: mcpSrv ? mcpSrv.getToolDefinitions().length : 0,
          chatgptTunnelCmd: `cloudflared tunnel --url http://${this.config.bridge.host}:${this.config.bridge.port}`,
        });
        return;
      }

      // --- Multi-Phase Game Director (Milestone 3) ---
      if (req.method === "GET" && pathname === "/api/director/plan") {
        const state = {
          layout: this.layoutManager.getLayout(),
          assets: this.pipeline.listAssets(),
          scenePasses: this.scenePipeline.listPasses(),
        };
        sendJson(res, 200, {
          plan: this.gameDirector.getPlan(),
          progress: this.gameDirector.computeProgress(state),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/director/queue-next-phase") {
        const state = {
          layout: this.layoutManager.getLayout(),
          assets: this.pipeline.listAssets(),
          scenePasses: this.scenePipeline.listPasses(),
        };
        const next = this.gameDirector.buildNextPhaseBrief(state);
        if (next.done) {
          sendJson(res, 200, { ok: true, done: true, message: next.brief });
          return;
        }
        const plan = this.gameDirector.getPlan()!;
        const place = this.getActivePlaceInfo();
        const record = this.runners.dispatch(
          {
            placeId: plan.placeId || place.placeId,
            placeName: place.placeName,
            mode: "accepted_refined",
            promptToSend: next.brief,
            originalPrompt: `[Resume Phase: ${next.phaseId}] ${plan.title}`,
            activeStyleId: plan.styleId || place.activeStyleId,
          },
          this.config,
        );
        sendJson(res, 202, { ok: true, done: false, phaseId: next.phaseId, dispatch: record });
        return;
      }

      if (req.method === "POST" && pathname === "/api/director/clear") {
        this.gameDirector.clearPlan();
        sendJson(res, 200, { ok: true });
        return;
      }

      // --- Tracked 3D Assets, World Layout & Whole-Scene Critiques ---
      if (req.method === "GET" && pathname === "/api/world/layout") {
        sendJson(res, 200, {
          layout: this.layoutManager.getLayout(),
          scenePasses: this.scenePipeline.listPasses(),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/world/clear") {
        this.layoutManager.clearLayout();
        const clearedPasses = this.scenePipeline.clearPasses();
        sendJson(res, 200, { ok: true, clearedPasses });
        return;
      }

      if (req.method === "GET" && pathname === "/api/assets") {
        sendJson(res, 200, { assets: this.pipeline.listAssets() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/assets/clear") {
        const cleared = this.pipeline.clearAllAssets();
        sendJson(res, 200, { ok: true, cleared });
        return;
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/assets/")) {
        const id = decodeURIComponent(pathname.slice("/api/assets/".length));
        const deleted = this.pipeline.deleteAsset(id);
        sendJson(res, deleted ? 200 : 404, { ok: deleted, id });
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/assets/") && pathname.endsWith("/approve")) {
        const id = decodeURIComponent(pathname.slice("/api/assets/".length, -"/approve".length));
        const asset = this.pipeline.approveForExport(id, false);
        sendJson(res, 200, { ok: true, asset });
        return;
      }

      // --- Config Read / Update ---
      if (req.method === "GET" && pathname === "/api/config") {
        sendJson(res, 200, redactConfig(this.config));
        return;
      }

      if (req.method === "PATCH" && pathname === "/api/config") {
        const patch = await readJsonBody(req);
        applySafeConfigPatch(this.config, patch);
        if (this.configPath) {
          saveConfig(this.config, this.configPath);
        }
        sendJson(res, 200, redactConfig(this.config));
        return;
      }

      sendJson(res, 404, { error: `Unknown route: ${req.method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("StudioBridgeServer", `HTTP error on ${pathname}: ${msg}`);
      sendJson(res, 500, { error: msg });
    }
  }
}

/**
 * Proxy dispatcher used when an external MCP stdio process talks to an already-running
 * Envelope daemon so both share the exact same live Roblox Studio plugin connection.
 */
export class DaemonProxyDispatcher implements StudioCommandDispatcher {
  private readonly baseUrl: string;
  private cachedStyleId: string;

  constructor(host: string, port: number, defaultStyleId: string) {
    this.baseUrl = `http://${host}:${port}`;
    this.cachedStyleId = defaultStyleId;
  }

  isStudioConnected(): boolean {
    return true;
  }

  getLatestSnapshot(): SmartStudioSnapshot | undefined {
    return undefined;
  }

  getRecentLogs(): StudioLogEntry[] {
    return [];
  }

  getActivePlaceInfo(): { placeId: string; placeName: string; activeStyleId: string } {
    return {
      placeId: "daemon-managed",
      placeName: "Active Roblox Studio Place",
      activeStyleId: this.cachedStyleId,
    };
  }

  async fetchActivePlaceInfo(): Promise<{ placeId: string; placeName: string; activeStyleId: string }> {
    try {
      const resp = await fetch(`${this.baseUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          placeId?: string;
          placeName?: string;
          activeStyleId?: string;
        };
        if (data.activeStyleId) this.cachedStyleId = data.activeStyleId;
        return {
          placeId: data.placeId || "daemon-managed",
          placeName: data.placeName || "Active Roblox Studio Place",
          activeStyleId: this.cachedStyleId,
        };
      }
    } catch {
      // fallback to cached
    }
    return this.getActivePlaceInfo();
  }

  private readonly consumedIds = new Set<string>();

  async popNextExternalPrompt(): Promise<unknown> {
    const resp = await fetch(`${this.baseUrl}/api/prompt/next-external`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      return resp.json();
    }
    // Fallback if daemon hasn't been restarted yet: read queued prompts from GET /api/prompt/dispatches
    const listResp = await fetch(`${this.baseUrl}/api/prompt/dispatches`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!listResp.ok) {
      throw new Error(`Failed to fetch queued prompts from daemon (HTTP ${listResp.status})`);
    }
    const data = (await listResp.json()) as {
      dispatches?: Array<{ id: string; status: string }>;
    };
    const next = (data.dispatches ?? []).find(
      (d) => d.status === "queued" && !this.consumedIds.has(d.id),
    );
    if (!next) {
      return { hasPendingPrompt: false };
    }
    this.consumedIds.add(next.id);
    return { hasPendingPrompt: true, prompt: next };
  }

  setActiveStyle(styleId: string): void {
    this.cachedStyleId = styleId;
    void fetch(`${this.baseUrl}/api/vault/active-style`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ styleId }),
    }).catch(() => {});
  }

  async sendCommand(
    type: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<unknown> {
    const resp = await fetch(`${this.baseUrl}/api/studio/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, payload, timeoutMs }),
      signal: AbortSignal.timeout(timeoutMs + 5000),
    });
    const json = (await resp.json()) as { ok?: boolean; data?: unknown; error?: string };
    if (!resp.ok || !json.ok) {
      throw new Error(json.error ?? `Studio command "${type}" failed via daemon`);
    }
    return json.data;
  }
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readRawBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readRawBody(req)).trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function applySafeConfigPatch(target: EnvelopeConfig, patch: Record<string, unknown>): void {
  if (patch.bridge && typeof patch.bridge === "object") {
    const br = patch.bridge as Record<string, unknown>;
    if (typeof br.mcpAuthToken === "string" && br.mcpAuthToken !== "***configured***") {
      target.bridge.mcpAuthToken = br.mcpAuthToken.trim();
    }
  }
  if (patch.gemini && typeof patch.gemini === "object") {
    const g = patch.gemini as Record<string, unknown>;
    if (typeof g.apiKey === "string" && g.apiKey && g.apiKey !== "***configured***") {
      target.gemini.apiKey = g.apiKey;
    }
    if (typeof g.promptRefinerModel === "string" && g.promptRefinerModel.trim()) {
      target.gemini.promptRefinerModel = g.promptRefinerModel.trim();
    }
    if (typeof g.visualCriticModel === "string" && g.visualCriticModel.trim()) {
      target.gemini.visualCriticModel = g.visualCriticModel.trim();
    }
  }
  if (patch.runner && typeof patch.runner === "object") {
    const r = patch.runner as Record<string, unknown>;
    if (
      r.activeProfile === "claude-code" ||
      r.activeProfile === "anthropic-api" ||
      r.activeProfile === "antigravity" ||
      r.activeProfile === "external-mcp"
    ) {
      target.runner.activeProfile = r.activeProfile;
    }
    if (typeof r.anthropicApiKey === "string" && r.anthropicApiKey && r.anthropicApiKey !== "***configured***") {
      target.runner.anthropicApiKey = r.anthropicApiKey;
    }
    if (typeof r.anthropicModel === "string" && r.anthropicModel.trim()) {
      target.runner.anthropicModel = r.anthropicModel.trim();
    }
    if (typeof r.continueSessionsPerPlace === "boolean") {
      target.runner.continueSessionsPerPlace = r.continueSessionsPerPlace;
    }
  }
  if (patch.blender && typeof patch.blender === "object") {
    const b = patch.blender as Record<string, unknown>;
    if (typeof b.host === "string" && b.host.trim()) target.blender.host = b.host.trim();
    if (typeof b.port === "number" && Number.isFinite(b.port)) target.blender.port = b.port;
    if (typeof b.renderEngine === "string" && b.renderEngine.trim()) {
      target.blender.renderEngine = b.renderEngine.trim();
    }
  }
  if (patch.critique && typeof patch.critique === "object") {
    const c = patch.critique as Record<string, unknown>;
    if (typeof c.criticalMinPasses === "number") {
      target.critique.criticalMinPasses = Math.max(2, Math.min(3, Math.floor(c.criticalMinPasses)));
    }
    if (typeof c.criticalMaxPasses === "number") {
      target.critique.criticalMaxPasses = Math.max(2, Math.min(5, Math.floor(c.criticalMaxPasses)));
    }
    if (typeof c.pauseBeforeExport === "boolean") {
      target.critique.pauseBeforeExport = c.pauseBeforeExport;
    }
  }
  if (patch.roblox && typeof patch.roblox === "object") {
    const rb = patch.roblox as Record<string, unknown>;
    if (
      typeof rb.openCloudApiKey === "string" &&
      rb.openCloudApiKey &&
      rb.openCloudApiKey !== "***configured***"
    ) {
      target.roblox.openCloudApiKey = rb.openCloudApiKey;
    }
    if (rb.creatorType === "user" || rb.creatorType === "group") {
      target.roblox.creatorType = rb.creatorType;
    }
    if (typeof rb.creatorId === "string") target.roblox.creatorId = rb.creatorId.trim();
    if (typeof rb.allowLuauExecution === "boolean") {
      target.roblox.allowLuauExecution = rb.allowLuauExecution;
    }
    if (typeof rb.allowPlaytestVerification === "boolean") {
      target.roblox.allowPlaytestVerification = rb.allowPlaytestVerification;
    }
  }
}
