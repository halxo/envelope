import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CONFIG_PATH,
  PROJECT_ROOT,
  createDefaultConfig,
  loadConfig,
  resolveVaultDir,
  saveConfig,
} from "../core/config.ts";
import { VaultManager } from "../vault/vaultManager.ts";
import { buildRobloxPluginRbxmx } from "./buildPlugin.ts";

export interface SetupOptions {
  dryRun?: boolean;
  skipRefs?: boolean;
  installGlobalConfigs?: boolean;
}

export interface SetupReport {
  pluginBuilt: string;
  studioPluginsInstalledTo: string[];
  mcpConfigsUpdated: string[];
  configCreated: boolean;
  referencesSynced: Record<string, { downloaded: number; cached: number; failed: number }>;
}

function detectRobloxPluginsDirs(): string[] {
  const home = os.homedir();
  const candidates: string[] = [];

  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "Roblox", "Plugins"));
  } else if (process.platform === "darwin") {
    candidates.push(path.join(home, "Documents", "Roblox", "Plugins"));
  } else {
    // Linux (Vinegar / Wine prefixes)
    candidates.push(
      path.join(
        home,
        ".var",
        "app",
        "org.vinegarhq.Vinegar",
        "data",
        "vinegar",
        "prefixes",
        "studio",
        "drive_c",
        "users",
        os.userInfo().username,
        "AppData",
        "Local",
        "Roblox",
        "Plugins",
      ),
      path.join(
        home,
        ".local",
        "share",
        "vinegar",
        "prefixes",
        "studio",
        "drive_c",
        "users",
        os.userInfo().username,
        "AppData",
        "Local",
        "Roblox",
        "Plugins",
      ),
    );
  }

  return candidates.filter((dir) => fs.existsSync(path.dirname(dir)));
}

function mergeMcpJsonFile(
  filePath: string,
  serverEntry: Record<string, unknown>,
  dryRun: boolean,
): boolean {
  let root: Record<string, unknown> = {};
  if (fs.existsSync(filePath)) {
    try {
      root = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    } catch {
      return false;
    }
  }
  const existingServers =
    root.mcpServers && typeof root.mcpServers === "object"
      ? (root.mcpServers as Record<string, unknown>)
      : {};
  root.mcpServers = {
    ...existingServers,
    envelope: serverEntry,
  };

  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${JSON.stringify(root, null, 2)}\n`, "utf8");
  }
  return true;
}

function mergeCodexTomlFile(
  filePath: string,
  nodePath: string,
  cliPath: string,
  dryRun: boolean,
): boolean {
  let content = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const sectionHeader = "[mcp_servers.envelope]";
  const block = [
    sectionHeader,
    `command = ${JSON.stringify(nodePath)}`,
    `args = [${JSON.stringify(cliPath)}, "mcp"]`,
    "",
  ].join("\n");

  if (content.includes(sectionHeader)) {
    content = content.replace(/\[mcp_servers\.envelope\][\s\S]*?(?=\n\[|$)/, block.trimEnd());
  } else {
    content = `${content.trimEnd()}${content.trim() ? "\n\n" : ""}${block}`;
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${content.trimEnd()}\n`, "utf8");
  }
  return true;
}

export async function runSetupWizard(options: SetupOptions = {}): Promise<SetupReport> {
  const dryRun = Boolean(options.dryRun);
  const skipRefs = Boolean(options.skipRefs);
  const installGlobal = options.installGlobalConfigs !== false;

  // 1. Build drop-in .rbxmx plugin
  const built = buildRobloxPluginRbxmx();

  // 2. Ensure envelope.config.json exists
  let configCreated = false;
  if (!fs.existsSync(DEFAULT_CONFIG_PATH)) {
    configCreated = true;
    if (!dryRun) {
      saveConfig(createDefaultConfig(), DEFAULT_CONFIG_PATH);
    }
  }
  const config = loadConfig(DEFAULT_CONFIG_PATH);

  // 3. Install Envelope.rbxmx into detected Roblox Studio Plugins folders
  const studioPluginsInstalledTo: string[] = [];
  for (const dir of detectRobloxPluginsDirs()) {
    const dest = path.join(dir, "Envelope.rbxmx");
    if (!dryRun) {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(built.outFile, dest);
    }
    studioPluginsInstalledTo.push(dest);
  }

  // 4. Register Envelope MCP server for Claude Code, Claude Desktop, and Antigravity
  const mcpServerEntry = {
    command: process.execPath,
    args: [path.join(PROJECT_ROOT, "src", "cli.ts"), "mcp"],
    env: {
      ENVELOPE_LOG_LEVEL: "info",
    },
  };

  const mcpConfigsUpdated: string[] = [];

  // Always create project-local .mcp.json (picked up by Claude Code & MCP clients automatically)
  const localMcpJson = path.join(PROJECT_ROOT, ".mcp.json");
  if (mergeMcpJsonFile(localMcpJson, mcpServerEntry, dryRun)) {
    mcpConfigsUpdated.push(localMcpJson);
  }

  if (installGlobal) {
    const home = os.homedir();
    const globalCandidates: string[] = [
      path.join(home, ".gemini", "config", "mcp_config.json"),
      path.join(home, ".gemini", "antigravity", "mcp_config.json"),
    ];

    if (process.platform === "darwin") {
      globalCandidates.push(
        path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
      );
    } else if (process.platform === "win32" && process.env.APPDATA) {
      globalCandidates.push(path.join(process.env.APPDATA, "Claude", "claude_desktop_config.json"));
    } else {
      globalCandidates.push(path.join(home, ".config", "Claude", "claude_desktop_config.json"));
    }

    for (const cfgPath of globalCandidates) {
      // Only update global configs whose parent directory already exists (avoid creating unused app dirs)
      if (fs.existsSync(path.dirname(cfgPath))) {
        if (mergeMcpJsonFile(cfgPath, mcpServerEntry, dryRun)) {
          mcpConfigsUpdated.push(cfgPath);
        }
      }
    }

    // OpenAI Codex CLI (`~/.codex/config.toml`) if Codex is installed on this machine
    const codexConfig = path.join(home, ".codex", "config.toml");
    if (fs.existsSync(path.dirname(codexConfig))) {
      if (
        mergeCodexTomlFile(
          codexConfig,
          process.execPath,
          path.join(PROJECT_ROOT, "src", "cli.ts"),
          dryRun,
        )
      ) {
        mcpConfigsUpdated.push(codexConfig);
      }
    }
  }

  // 5. Optionally pre-cache online visual style reference images
  const referencesSynced: Record<string, { downloaded: number; cached: number; failed: number }> = {};
  if (!skipRefs && !dryRun) {
    const vault = new VaultManager(resolveVaultDir(config));
    for (const style of vault.listStyles()) {
      const res = await vault.referenceCache.syncStyleReferences(style.id, false);
      referencesSynced[style.id] = {
        downloaded: res.downloaded.length,
        cached: res.cached.length,
        failed: res.failed.length,
      };
    }
  }

  return {
    pluginBuilt: built.outFile,
    studioPluginsInstalledTo,
    mcpConfigsUpdated,
    configCreated,
    referencesSynced,
  };
}
