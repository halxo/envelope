#!/usr/bin/env node
import { AssetPipeline } from "./blender/assetPipeline.ts";
import { createBlenderClient } from "./blender/blenderMcpClient.ts";
import {
  DEFAULT_CONFIG_PATH,
  loadConfig,
  resolveGeminiApiKey,
  resolveOpenCloudApiKey,
  resolveVaultDir,
} from "./core/config.ts";
import { logger } from "./core/logger.ts";
import { SessionStore } from "./core/sessions.ts";
import { AssetCritic } from "./gemini/assetCritic.ts";
import { PromptRefiner } from "./gemini/promptRefiner.ts";
import { SceneCritic } from "./gemini/sceneCritic.ts";
import { createEnvelopeMcpServer } from "./mcp/server.ts";
import {
  DaemonProxyDispatcher,
  StudioBridgeServer,
  type StudioCommandDispatcher,
} from "./roblox/studioBridge.ts";
import { RunnerManager } from "./runners/runnerManager.ts";
import { buildRobloxPluginRbxmx } from "./setup/buildPlugin.ts";
import { runSetupWizard } from "./setup/setupWizard.ts";
import { VaultManager } from "./vault/vaultManager.ts";
import { GameDirector } from "./world/gameDirector.ts";
import { LayoutManager } from "./world/layoutManager.ts";
import { ScenePipeline } from "./world/scenePipeline.ts";

async function isDaemonAlreadyRunning(host: string, port: number): Promise<boolean> {
  try {
    const resp = await fetch(`http://${host}:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function cmdDaemon(): Promise<void> {
  const config = loadConfig(DEFAULT_CONFIG_PATH);
  const vault = new VaultManager(resolveVaultDir(config));
  const sessions = new SessionStore();
  const refiner = new PromptRefiner(vault);
  const critic = new AssetCritic(vault);
  const pipeline = new AssetPipeline(critic);
  const layoutManager = new LayoutManager();
  const scenePipeline = new ScenePipeline(new SceneCritic(vault));
  const gameDirector = new GameDirector();
  const blender = createBlenderClient(config);
  const runners = new RunnerManager(sessions);

  const bridge = new StudioBridgeServer({
    config,
    configPath: DEFAULT_CONFIG_PATH,
    vault,
    refiner,
    pipeline,
    layoutManager,
    scenePipeline,
    gameDirector,
    runners,
    sessions,
  });

  // Wire embedded MCP tool executor so Anthropic API runner can invoke all tools natively
  const mcpServer = createEnvelopeMcpServer({
    config,
    vault,
    pipeline,
    layoutManager,
    scenePipeline,
    gameDirector,
    blender,
    studio: bridge,
    runners,
  });
  runners.attachToolExecutor(mcpServer);
  bridge.attachMcpServer(mcpServer);

  const { host, port } = await bridge.start();
  process.stdout.write(
    [
      "",
      "Envelope Local Daemon is running!",
      `  • Studio Bridge HTTP : http://${host}:${port}`,
      `  • ChatGPT / HTTP MCP : http://${host}:${port}/mcp`,
      `  • 3D Critique Viewer : http://${host}:${port}/ui`,
      `  • Runner Profile     : ${config.runner.activeProfile}`,
      `  • Prompt Refiner     : ${config.gemini.promptRefinerModel}`,
      `  • 3D Visual Critic   : ${config.gemini.visualCriticModel}`,
      `  • Blender MCP Socket : ${config.blender.host}:${config.blender.port}`,
      "",
    ].join("\n"),
  );

  const shutdown = async () => {
    logger.info("CLI", "Shutting down Envelope daemon...");
    await bridge.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

async function cmdMcp(): Promise<void> {
  const config = loadConfig(DEFAULT_CONFIG_PATH);
  const vault = new VaultManager(resolveVaultDir(config));
  const sessions = new SessionStore();
  const refiner = new PromptRefiner(vault);
  const critic = new AssetCritic(vault);
  const pipeline = new AssetPipeline(critic);
  const layoutManager = new LayoutManager();
  const scenePipeline = new ScenePipeline(new SceneCritic(vault));
  const gameDirector = new GameDirector();
  const blender = createBlenderClient(config);
  const runners = new RunnerManager(sessions);

  let studioDispatcher: StudioCommandDispatcher;

  // Reuse an already-running Envelope daemon if available; otherwise embed the HTTP bridge!
  if (await isDaemonAlreadyRunning(config.bridge.host, config.bridge.port)) {
    logger.info(
      "CLI",
      `Connecting MCP stdio server to existing Envelope daemon at ${config.bridge.host}:${config.bridge.port}`,
    );
    studioDispatcher = new DaemonProxyDispatcher(
      config.bridge.host,
      config.bridge.port,
      config.vault.defaultStyle,
    );
  } else {
    const embeddedBridge = new StudioBridgeServer({
      config,
      configPath: DEFAULT_CONFIG_PATH,
      vault,
      refiner,
      pipeline,
      layoutManager,
      scenePipeline,
      gameDirector,
      runners,
      sessions,
    });
    await embeddedBridge.start();
    studioDispatcher = embeddedBridge;
  }

  const mcpServer = createEnvelopeMcpServer({
    config,
    vault,
    pipeline,
    layoutManager,
    scenePipeline,
    gameDirector,
    blender,
    studio: studioDispatcher,
    runners,
  });
  runners.attachToolExecutor(mcpServer);
  if (studioDispatcher instanceof StudioBridgeServer) {
    studioDispatcher.attachMcpServer(mcpServer);
  }
  mcpServer.startStdio();
}

async function cmdBuildPlugin(): Promise<void> {
  const result = buildRobloxPluginRbxmx();
  process.stdout.write(
    `Built Roblox Studio plugin: ${result.outFile} (${result.bytes} bytes, ${result.moduleCount} ModuleScripts)\n`,
  );
}

async function cmdSyncRefs(styleArg?: string): Promise<void> {
  const config = loadConfig(DEFAULT_CONFIG_PATH);
  const vault = new VaultManager(resolveVaultDir(config));
  const styles = styleArg ? [styleArg] : vault.listStyles().map((s) => s.id);

  for (const styleId of styles) {
    const res = await vault.referenceCache.syncStyleReferences(styleId, false);
    process.stdout.write(
      `[${styleId}] downloaded=${res.downloaded.length}, cached=${res.cached.length}, failed=${res.failed.length}\n`,
    );
    for (const f of res.failed) {
      process.stdout.write(`  ! failed ${f.id}: ${f.error}\n`);
    }
  }
}

async function cmdSetup(args: string[]): Promise<void> {
  const dryRun = args.includes("--dry-run");
  const skipRefs = args.includes("--skip-refs");
  const localOnly = args.includes("--local-only");
  const report = await runSetupWizard({
    dryRun,
    skipRefs,
    installGlobalConfigs: !localOnly,
  });

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.studioPluginsInstalledTo.length === 0) {
    process.stdout.write(
      `\nTip: Copy ${report.pluginBuilt} into your Roblox Studio Plugins folder (Plugins -> Plugins Folder inside Studio).\n`,
    );
  }
}

async function cmdStatus(): Promise<void> {
  const config = loadConfig(DEFAULT_CONFIG_PATH);
  const vault = new VaultManager(resolveVaultDir(config));
  const blender = createBlenderClient(config);

  const daemonUp = await isDaemonAlreadyRunning(config.bridge.host, config.bridge.port);
  const blenderUp = await blender.ping();

  const status = {
    daemon: {
      running: daemonUp,
      url: `http://${config.bridge.host}:${config.bridge.port}`,
      mcpHttpEndpoint: `http://${config.bridge.host}:${config.bridge.port}/mcp`,
      webViewer: `http://${config.bridge.host}:${config.bridge.port}/ui`,
    },
    blenderMcp: {
      reachable: blenderUp,
      target: `${config.blender.host}:${config.blender.port}`,
    },
    gemini: {
      apiKeyConfigured: resolveGeminiApiKey(config).length > 0,
      promptRefinerModel: config.gemini.promptRefinerModel,
      visualCriticModel: config.gemini.visualCriticModel,
    },
    roblox: {
      openCloudConfigured: Boolean(resolveOpenCloudApiKey(config) && config.roblox.creatorId),
      allowLuauExecution: config.roblox.allowLuauExecution,
      allowPlaytestVerification: config.roblox.allowPlaytestVerification,
    },
    runnerProfile: config.runner.activeProfile,
    vaultStyles: vault.listStyles(),
    atomicNotesCount: vault.listAtomicNotes().length,
  };

  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
}

function printHelp(): void {
  process.stdout.write(
    [
      "Envelope — Reimagined Roblox Studio AI Workflow & MCP",
      "",
      "Usage: node src/cli.ts <command> [options]",
      "",
      "Commands:",
      "  daemon                 Start the local Studio bridge, Gemini refiner, 3D critic & Web UI",
      "  mcp                    Start the unified Envelope MCP JSON-RPC 2.0 server on stdio",
      "  build-plugin           Bundle modular Luau plugin/src into dist/Envelope.rbxmx",
      "  sync-refs [styleId]    Download & locally cache curated online style reference images",
      "  setup [--dry-run] [--skip-refs] [--local-only]",
      "                         Build plugin, install to Studio, link Claude/Antigravity MCP configs",
      "  status                 Check daemon, Blender MCP, Gemini API key, and vault health",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "daemon":
      await cmdDaemon();
      break;
    case "mcp":
      await cmdMcp();
      break;
    case "build-plugin":
      await cmdBuildPlugin();
      break;
    case "sync-refs":
      await cmdSyncRefs(rest[0]);
      break;
    case "setup":
      await cmdSetup(rest);
      break;
    case "status":
      await cmdStatus();
      break;
    default:
      printHelp();
      if (cmd && cmd !== "--help" && cmd !== "-h") {
        process.exitCode = 1;
      }
  }
}

void main().catch((err) => {
  logger.error("CLI", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
