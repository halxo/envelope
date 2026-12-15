export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const envLevel = (process.env.ENVELOPE_LOG_LEVEL?.toLowerCase() ?? "info") as LogLevel;
const minRank = LEVEL_RANK[envLevel] ?? LEVEL_RANK.info;

/**
 * Always writes to stderr so MCP stdio JSON-RPC stdout is never corrupted.
 */
export function log(level: LogLevel, scope: string, message: string, meta?: unknown): void {
  if (LEVEL_RANK[level] < minRank) return;
  const ts = new Date().toISOString();
  const suffix = meta !== undefined ? ` ${safeJson(meta)}` : "";
  process.stderr.write(`[${ts}] [${level.toUpperCase()}] [${scope}] ${message}${suffix}\n`);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const logger = {
  debug: (scope: string, msg: string, meta?: unknown) => log("debug", scope, msg, meta),
  info: (scope: string, msg: string, meta?: unknown) => log("info", scope, msg, meta),
  warn: (scope: string, msg: string, meta?: unknown) => log("warn", scope, msg, meta),
  error: (scope: string, msg: string, meta?: unknown) => log("error", scope, msg, meta),
};
