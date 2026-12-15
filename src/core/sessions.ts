import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "./config.ts";
import type { PlaceSessionState } from "./types.ts";

export class SessionStore {
  private readonly filePath: string;
  private sessions: Record<string, PlaceSessionState> = {};

  constructor(filePath: string = path.join(STATE_DIR, "sessions.json")) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) {
      this.sessions = {};
      return;
    }
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      this.sessions = JSON.parse(raw) as Record<string, PlaceSessionState>;
    } catch {
      this.sessions = {};
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.sessions, null, 2)}\n`, "utf8");
  }

  getOrCreate(placeId: string, placeName: string, defaultStyleId: string): PlaceSessionState {
    const key = placeId || "local-unsaved";
    const existing = this.sessions[key];
    if (existing) {
      if (placeName && existing.placeName !== placeName) {
        existing.placeName = placeName;
        this.persist();
      }
      return existing;
    }
    const created: PlaceSessionState = {
      placeId: key,
      placeName: placeName || "Untitled Place",
      activeStyleId: defaultStyleId,
      anthropicMessages: [],
      updatedAt: new Date().toISOString(),
    };
    this.sessions[key] = created;
    this.persist();
    return created;
  }

  setPlaceStyle(placeId: string, styleId: string, placeName = "Untitled Place"): PlaceSessionState {
    const session = this.getOrCreate(placeId, placeName, styleId);
    session.activeStyleId = styleId;
    session.updatedAt = new Date().toISOString();
    this.persist();
    return session;
  }

  updateRunnerSession(
    placeId: string,
    patch: Partial<Pick<PlaceSessionState, "claudeSessionId" | "antigravitySessionId">>,
  ): void {
    const session = this.getOrCreate(placeId, "Untitled Place", "low-poly");
    if (patch.claudeSessionId !== undefined) session.claudeSessionId = patch.claudeSessionId;
    if (patch.antigravitySessionId !== undefined) {
      session.antigravitySessionId = patch.antigravitySessionId;
    }
    session.updatedAt = new Date().toISOString();
    this.persist();
  }

  appendAnthropicTurn(placeId: string, userMessage: string, assistantMessage: string): void {
    const session = this.getOrCreate(placeId, "Untitled Place", "low-poly");
    session.anthropicMessages.push({ role: "user", content: userMessage });
    session.anthropicMessages.push({ role: "assistant", content: assistantMessage });
    // Keep bounded history to prevent context overflow
    if (session.anthropicMessages.length > 24) {
      session.anthropicMessages = session.anthropicMessages.slice(-24);
    }
    session.updatedAt = new Date().toISOString();
    this.persist();
  }

  resetChat(placeId: string): PlaceSessionState {
    const existing = this.getOrCreate(placeId, "Untitled Place", "low-poly");
    existing.claudeSessionId = undefined;
    existing.antigravitySessionId = undefined;
    existing.anthropicMessages = [];
    existing.updatedAt = new Date().toISOString();
    this.persist();
    return existing;
  }

  listAll(): PlaceSessionState[] {
    return Object.values(this.sessions);
  }
}
