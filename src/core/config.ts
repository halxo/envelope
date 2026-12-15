import fs from "node:fs";
import path from "node:path";
import type { EnvelopeConfig } from "./types.ts";

export const PROJECT_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const DEFAULT_CONFIG_PATH = path.join(PROJECT_ROOT, "envelope.config.json");
export const STATE_DIR = path.join(PROJECT_ROOT, ".envelope");

export function createDefaultConfig(): EnvelopeConfig {
  return {
    bridge: {
      host: "127.0.0.1",
      port: 44812,
      mcpAuthToken: "",
    },
    gemini: {
      apiKeyEnv: "GEMINI_API_KEY",
      apiKey: "",
      promptRefinerModel: "gemini-3.5-flash-lite",
      visualCriticModel: "gemini-3.5-flash-lite",
      maxRetries: 3,
    },
    runner: {
      activeProfile: "claude-code",
      claudeCodeCommand: "claude",
      antigravityCommand: "agy",
      anthropicApiKeyEnv: "ANTHROPIC_API_KEY",
      anthropicApiKey: "",
      anthropicModel: "claude-sonnet-4-20250514",
      continueSessionsPerPlace: true,
    },
    blender: {
      mode: "socket",
      host: "127.0.0.1",
      port: 9876,
      mcpCommand: "uvx",
      mcpArgs: ["blender-mcp"],
      renderEngine: "CYCLES_CPU",
      renderResolution: 640,
    },
    critique: {
      criticalMinPasses: 2,
      criticalMaxPasses: 3,
      standardMinPasses: 0,
      pauseBeforeExport: false,
    },
    roblox: {
      openCloudApiKeyEnv: "ROBLOX_OPEN_CLOUD_API_KEY",
      openCloudApiKey: "",
      creatorType: "user",
      creatorId: "",
      stagingDir: ".envelope/staging",
      allowLuauExecution: false,
      allowPlaytestVerification: false,
    },
    vault: {
      rootDir: "vault",
      defaultStyle: "medium-realism",
      autoCacheReferences: true,
      placeStyleOverrides: {},
    },
  };
}

function deepMerge<T extends Record<string, unknown>>(base: T, override: Record<string, unknown>): T {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof result[key] === "object" &&
      result[key] !== null &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMerge(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as T;
}

export function loadConfig(configPath: string = DEFAULT_CONFIG_PATH): EnvelopeConfig {
  const defaults = createDefaultConfig();
  let merged = defaults;

  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    merged = deepMerge(defaults as unknown as Record<string, unknown>, parsed) as unknown as EnvelopeConfig;
  }

  // Environment variable overrides
  if (process.env.ENVELOPE_BRIDGE_PORT) {
    merged.bridge.port = Number(process.env.ENVELOPE_BRIDGE_PORT);
  }
  if (process.env.ENVELOPE_PROMPT_MODEL) {
    merged.gemini.promptRefinerModel = process.env.ENVELOPE_PROMPT_MODEL;
  }
  if (process.env.ENVELOPE_CRITIC_MODEL) {
    merged.gemini.visualCriticModel = process.env.ENVELOPE_CRITIC_MODEL;
  }
  if (process.env.ENVELOPE_BLENDER_PORT) {
    merged.blender.port = Number(process.env.ENVELOPE_BLENDER_PORT);
  }
  if (process.env.ENVELOPE_MCP_TOKEN) {
    merged.bridge.mcpAuthToken = process.env.ENVELOPE_MCP_TOKEN.trim();
  }

  return merged;
}

export function saveConfig(
  config: EnvelopeConfig,
  configPath: string = DEFAULT_CONFIG_PATH,
): void {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function resolveGeminiApiKey(config: EnvelopeConfig): string {
  return (
    config.gemini.apiKey.trim() ||
    process.env[config.gemini.apiKeyEnv]?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    ""
  );
}

export function resolveAnthropicApiKey(config: EnvelopeConfig): string {
  return (
    config.runner.anthropicApiKey.trim() ||
    process.env[config.runner.anthropicApiKeyEnv]?.trim() ||
    ""
  );
}

export function resolveOpenCloudApiKey(config: EnvelopeConfig): string {
  return (
    config.roblox.openCloudApiKey.trim() ||
    process.env[config.roblox.openCloudApiKeyEnv]?.trim() ||
    ""
  );
}

export function resolveMcpAuthToken(config: EnvelopeConfig): string {
  return (config.bridge.mcpAuthToken ?? "").trim() || (process.env.ENVELOPE_MCP_TOKEN ?? "").trim();
}

export function resolveVaultDir(config: EnvelopeConfig): string {
  return path.isAbsolute(config.vault.rootDir)
    ? config.vault.rootDir
    : path.join(PROJECT_ROOT, config.vault.rootDir);
}

export function resolveStagingDir(config: EnvelopeConfig): string {
  return path.isAbsolute(config.roblox.stagingDir)
    ? config.roblox.stagingDir
    : path.join(PROJECT_ROOT, config.roblox.stagingDir);
}

/**
 * Redacts secrets when returning config to the Roblox Studio GUI or web dashboard.
 */
export function redactConfig(config: EnvelopeConfig): Record<string, unknown> {
  return {
    ...config,
    bridge: {
      ...config.bridge,
      mcpAuthToken: config.bridge.mcpAuthToken ? "***configured***" : "",
      hasMcpAuthToken: resolveMcpAuthToken(config).length > 0,
    },
    gemini: {
      ...config.gemini,
      apiKey: config.gemini.apiKey ? "***configured***" : "",
      hasApiKey: resolveGeminiApiKey(config).length > 0,
    },
    runner: {
      ...config.runner,
      anthropicApiKey: config.runner.anthropicApiKey ? "***configured***" : "",
      hasAnthropicApiKey: resolveAnthropicApiKey(config).length > 0,
    },
    roblox: {
      ...config.roblox,
      openCloudApiKey: config.roblox.openCloudApiKey ? "***configured***" : "",
      hasOpenCloudApiKey: resolveOpenCloudApiKey(config).length > 0,
    },
  };
}
