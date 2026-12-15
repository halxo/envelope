import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type { EnvelopeConfig, LibraryAssetEntry, TrackedAsset } from "../core/types.ts";
import type { RobloxImportResult } from "../roblox/openCloud.ts";
import type { AssetPipeline } from "./assetPipeline.ts";
import type { BlenderExecutor } from "./blenderMcpClient.ts";
import { buildBakePbrTexturesScript } from "./pbrBakeScript.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START, extractEnvelopeJson } from "./renderRigScript.ts";

export interface ParallelWorkerJobRecord {
  id: string;
  kind: "build_and_critique" | "refine_and_critique" | "bake_and_export";
  assetId: string;
  assetName: string;
  status: "queued" | "running" | "completed" | "failed";
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  passNumber?: number;
  score?: number;
  verdict?: string;
  exportedFilePath?: string;
  error?: string;
}

export interface HeadlessBuildJobInput {
  assetId: string;
  pythonCode: string;
  blenderObjects?: string[];
}

export interface HeadlessRefineJobInput {
  assetId: string;
  refinePythonCode: string;
  fromPass?: number | "latest" | "best";
  blenderObjects?: string[];
}

export interface HeadlessExportJobInput {
  assetId: string;
  bakePbr?: boolean;
  bakeResolution?: 512 | 1024;
  bakeSamples?: number;
  repackUvs?: boolean;
  format?: "glb" | "fbx";
  anchorId?: string;
}

export interface HeadlessRunnerFn {
  (params: {
    blenderBin: string;
    blendFile?: string;
    factoryStartup?: boolean;
    pythonScript: string;
    timeoutMs: number;
  }): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export function resolveBlenderBinary(override?: string): string {
  if (override && fs.existsSync(override)) return override;
  const candidates = [
    process.env.ENVELOPE_BLENDER_BIN,
    "/usr/bin/blender",
    "/usr/local/bin/blender",
    "blender",
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (c === "blender" || fs.existsSync(c)) {
      return c;
    }
  }
  return "blender";
}

/**
 * Executes a single isolated `blender --background` worker process with a temporary Python script.
 * Always cleans up its temp `.py` script after exit and enforces a hard timeout.
 */
export const defaultHeadlessRunner: HeadlessRunnerFn = async (params) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-blender-worker-"));
  const scriptPath = path.join(tmpDir, "worker.py");
  fs.writeFileSync(scriptPath, params.pythonScript, "utf8");

  const args: string[] = ["--background"];
  if (params.blendFile && fs.existsSync(params.blendFile)) {
    args.push(path.resolve(params.blendFile));
  } else if (params.factoryStartup !== false) {
    args.push("--factory-startup");
  }
  args.push("--python-exit-code", "1", "--python", scriptPath);

  return new Promise((resolve, reject) => {
    const child = spawn(params.blenderBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // Ensure Cycles CPU never initializes CUDA/OptiX/Vulkan devices in headless background workers
        CYCLES_CPU_THREADS: String(Math.max(2, Math.floor((os.cpus().length || 4) / 2))),
      },
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, params.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      reject(new Error(`Failed to spawn headless Blender (${params.blenderBin}): ${err.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (timedOut) {
        reject(new Error(`Headless Blender worker timed out after ${Math.round(params.timeoutMs / 1000)}s.`));
        return;
      }
      const exitCode = code ?? 1;
      if (exitCode !== 0) {
        reject(
          new Error(
            `Headless Blender worker exited with code ${exitCode}.\nSTDERR:\n${stderr.slice(-1200)}\nSTDOUT:\n${stdout.slice(-800)}`,
          ),
        );
        return;
      }
      resolve({ stdout, stderr, exitCode });
    });
  });
};

/**
 * BlenderExecutor adapter backed by an isolated `blender --background` subprocess.
 * Combines an optional one-shot `preludeCode` (e.g. modeling/refinement/baking script)
 * with the pipeline's render/audit or export script inside a SINGLE headless process!
 */
export class HeadlessBlenderExecutor implements BlenderExecutor {
  private readonly blenderBin: string;
  private readonly initialBlendFile?: string;
  private readonly factoryStartup: boolean;
  private readonly timeoutMs: number;
  private readonly threadsPerWorker: number;
  private readonly runner: HeadlessRunnerFn;
  private pendingPrelude?: string;

  constructor(options: {
    blenderBin: string;
    initialBlendFile?: string;
    factoryStartup?: boolean;
    preludeCode?: string;
    timeoutMs?: number;
    threadsPerWorker?: number;
    runner?: HeadlessRunnerFn;
  }) {
    this.blenderBin = options.blenderBin;
    this.initialBlendFile = options.initialBlendFile;
    this.factoryStartup = options.factoryStartup ?? !options.initialBlendFile;
    this.pendingPrelude = options.preludeCode;
    this.timeoutMs = options.timeoutMs ?? 180_000;
    this.threadsPerWorker = Math.max(1, options.threadsPerWorker ?? 4);
    this.runner = options.runner ?? defaultHeadlessRunner;
  }

  async ping(): Promise<boolean> {
    return fs.existsSync(this.blenderBin) || this.blenderBin === "blender";
  }

  async getSceneInfo(): Promise<Record<string, unknown>> {
    return { mode: "headless-background", blenderBin: this.blenderBin };
  }

  async executePython(code: string): Promise<string> {
    // In headless mode, auto-rollback open_mainfile calls don't need to mutate a live GUI window
    // because the best pass `.blend` snapshot is already persisted safely on disk!
    if (code.includes("wm.open_mainfile") && !this.pendingPrelude) {
      const match = /BLEND_PATH = ("[^"]+")/.exec(code);
      const blendPath = match ? (JSON.parse(match[1]!) as string) : "";
      return `${ENVELOPE_JSON_START}\n${JSON.stringify({ loadedBlendPath: blendPath, meshObjects: [] })}\n${ENVELOPE_JSON_END}`;
    }

    const threadCapPreamble = [
      "import bpy",
      "try:",
      "    bpy.context.scene.render.threads_mode = 'FIXED'",
      `    bpy.context.scene.render.threads = ${this.threadsPerWorker}`,
      "except Exception:",
      "    pass",
    ].join("\n");

    const factoryCleanPreamble =
      this.factoryStartup && this.pendingPrelude
        ? [
            "# Clear default Blender startup Cube/Light/Camera cleanly before modeling",
            "for _o in list(bpy.data.objects):",
            "    bpy.data.objects.remove(_o, do_unlink=True)",
          ].join("\n")
        : "";

    const combinedParts = [threadCapPreamble, factoryCleanPreamble];
    if (this.pendingPrelude) {
      combinedParts.push("# --- USER MODELING / REFINEMENT SCRIPT ---\n" + this.pendingPrelude);
      this.pendingPrelude = undefined;
    }
    combinedParts.push("# --- ENVELOPE PIPELINE SCRIPT ---\n" + code);

    const res = await this.runner({
      blenderBin: this.blenderBin,
      blendFile: this.initialBlendFile,
      factoryStartup: this.factoryStartup,
      pythonScript: combinedParts.filter(Boolean).join("\n\n"),
      timeoutMs: this.timeoutMs,
    });
    return res.stdout;
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = nextIdx++;
      if (current >= items.length) break;
      results[current] = await worker(items[current]!, current);
    }
  });

  await Promise.all(runners);
  return results;
}

/**
 * Milestone 7: Parallel Multi-Agent Headless Blender Worker Pool.
 * Runs multiple isolated `blender --background` CPU-Cycles workers concurrently so
 * batches of 2–4+ hero models build, render, critique, refine, bake, and export in parallel!
 */
export class HeadlessBlenderPool {
  private readonly jobsPath: string;
  private readonly blenderBin: string;
  private readonly runner: HeadlessRunnerFn;
  private jobs: ParallelWorkerJobRecord[] = [];

  constructor(options?: {
    jobsPath?: string;
    blenderBin?: string;
    runner?: HeadlessRunnerFn;
  }) {
    this.jobsPath = options?.jobsPath ?? path.join(STATE_DIR, "parallel-jobs.json");
    this.blenderBin = resolveBlenderBinary(options?.blenderBin);
    this.runner = options?.runner ?? defaultHeadlessRunner;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.jobsPath)) {
      this.jobs = [];
      return;
    }
    try {
      this.jobs = JSON.parse(fs.readFileSync(this.jobsPath, "utf8")) as ParallelWorkerJobRecord[];
    } catch {
      this.jobs = [];
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.jobsPath), { recursive: true });
    // Keep last 60 job records so UI stays snappy
    const trimmed = this.jobs.slice(-60);
    this.jobs = trimmed;
    fs.writeFileSync(this.jobsPath, `${JSON.stringify(trimmed, null, 2)}\n`, "utf8");
  }

  private upsertJob(rec: ParallelWorkerJobRecord): void {
    this.load();
    const idx = this.jobs.findIndex((j) => j.id === rec.id);
    if (idx >= 0) this.jobs[idx] = rec;
    else this.jobs.push(rec);
    this.persist();
  }

  listJobs(): ParallelWorkerJobRecord[] {
    this.load();
    return [...this.jobs].reverse();
  }

  getBlenderBinary(): string {
    return this.blenderBin;
  }

  private resolveConcurrency(requested?: number): number {
    const cpuCount = os.cpus().length || 4;
    const defaultMax = Math.max(1, Math.min(3, Math.floor(cpuCount / 2)));
    if (requested === undefined) return defaultMax;
    return Math.max(1, Math.min(6, Math.round(requested)));
  }

  private makeHeadlessConfig(config: EnvelopeConfig): EnvelopeConfig {
    return {
      ...config,
      blender: {
        ...config.blender,
        // ALWAYS force CYCLES_CPU in headless background workers to guarantee zero GPU deadlocks!
        renderEngine: "CYCLES_CPU",
      },
    };
  }

  async runParallelBuildAndCritique(params: {
    jobs: HeadlessBuildJobInput[];
    pipeline: AssetPipeline;
    config: EnvelopeConfig;
    maxConcurrency?: number;
  }): Promise<{
    completed: number;
    failed: number;
    concurrencyUsed: number;
    results: Array<
      | {
          ok: true;
          assetId: string;
          assetName: string;
          passNumber: number;
          score: number;
          verdict: string;
          status: string;
          weakPoints: unknown[];
          blendSnapshotPath: string | null;
          nextAction: string;
          durationMs: number;
        }
      | { ok: false; assetId: string; error: string; durationMs: number }
    >;
  }> {
    const concurrency = this.resolveConcurrency(params.maxConcurrency);
    const threadsPerWorker = Math.max(2, Math.floor((os.cpus().length || 4) / concurrency));
    const safeConfig = this.makeHeadlessConfig(params.config);

    const results = await runWithConcurrency(params.jobs, concurrency, async (job) => {
      const startMs = Date.now();
      const tracked = params.pipeline.getAsset(job.assetId);
      const record: ParallelWorkerJobRecord = {
        id: `job-${crypto.randomBytes(3).toString("hex")}`,
        kind: "build_and_critique",
        assetId: tracked?.id ?? job.assetId,
        assetName: tracked?.name ?? job.assetId,
        status: "running",
        startedAt: new Date().toISOString(),
      };
      this.upsertJob(record);

      try {
        const executor = new HeadlessBlenderExecutor({
          blenderBin: this.blenderBin,
          factoryStartup: true,
          preludeCode: job.pythonCode,
          threadsPerWorker,
          runner: this.runner,
        });

        const critique = await params.pipeline.runCritiquePass({
          assetId: job.assetId,
          blenderObjects: job.blenderObjects,
          blender: executor,
          config: safeConfig,
        });

        const durationMs = Date.now() - startMs;
        this.upsertJob({
          ...record,
          assetId: critique.asset.id,
          assetName: critique.asset.name,
          status: "completed",
          finishedAt: new Date().toISOString(),
          durationMs,
          passNumber: critique.pass.passNumber,
          score: critique.pass.score,
          verdict: critique.pass.verdict,
        });

        return {
          ok: true as const,
          assetId: critique.asset.id,
          assetName: critique.asset.name,
          passNumber: critique.pass.passNumber,
          score: critique.pass.score,
          verdict: critique.pass.verdict,
          status: critique.asset.status,
          weakPoints: critique.pass.weakPoints,
          blendSnapshotPath: critique.pass.blendSnapshotPath ?? null,
          nextAction: critique.nextAction,
          durationMs,
        };
      } catch (err) {
        const durationMs = Date.now() - startMs;
        const message = err instanceof Error ? err.message : String(err);
        logger.error("HeadlessBlenderPool", `build_and_critique failed for ${job.assetId}: ${message}`);
        this.upsertJob({
          ...record,
          status: "failed",
          finishedAt: new Date().toISOString(),
          durationMs,
          error: message,
        });
        return { ok: false as const, assetId: job.assetId, error: message, durationMs };
      }
    });

    return {
      completed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      concurrencyUsed: concurrency,
      results,
    };
  }

  async runParallelRefineAndCritique(params: {
    jobs: HeadlessRefineJobInput[];
    pipeline: AssetPipeline;
    config: EnvelopeConfig;
    maxConcurrency?: number;
  }): Promise<{
    completed: number;
    failed: number;
    concurrencyUsed: number;
    results: Array<
      | {
          ok: true;
          assetId: string;
          assetName: string;
          passNumber: number;
          score: number;
          verdict: string;
          status: string;
          weakPoints: unknown[];
          blendSnapshotPath: string | null;
          autoRolledBackToPass: number | null;
          nextAction: string;
          durationMs: number;
        }
      | { ok: false; assetId: string; error: string; durationMs: number }
    >;
  }> {
    const concurrency = this.resolveConcurrency(params.maxConcurrency);
    const threadsPerWorker = Math.max(2, Math.floor((os.cpus().length || 4) / concurrency));
    const safeConfig = this.makeHeadlessConfig(params.config);

    const results = await runWithConcurrency(params.jobs, concurrency, async (job) => {
      const startMs = Date.now();
      const tracked = params.pipeline.getAsset(job.assetId);
      const record: ParallelWorkerJobRecord = {
        id: `job-${crypto.randomBytes(3).toString("hex")}`,
        kind: "refine_and_critique",
        assetId: tracked?.id ?? job.assetId,
        assetName: tracked?.name ?? job.assetId,
        status: "running",
        startedAt: new Date().toISOString(),
      };
      this.upsertJob(record);

      try {
        if (!tracked) {
          throw new Error(`Unknown asset "${job.assetId}". Declare and build it first.`);
        }

        let sourceBlend: string | undefined;
        if (typeof job.fromPass === "number") {
          sourceBlend = tracked.passes.find((p) => p.passNumber === job.fromPass)?.blendSnapshotPath;
        } else if (job.fromPass === "best") {
          sourceBlend = tracked.bestBlendPath;
        } else {
          sourceBlend =
            tracked.passes[tracked.passes.length - 1]?.blendSnapshotPath ?? tracked.bestBlendPath;
        }

        if (!sourceBlend || !fs.existsSync(sourceBlend)) {
          throw new Error(
            `No saved .blend snapshot found for "${tracked.name}". Run pass 1 first before refining in parallel.`,
          );
        }

        const executor = new HeadlessBlenderExecutor({
          blenderBin: this.blenderBin,
          initialBlendFile: sourceBlend,
          factoryStartup: false,
          preludeCode: job.refinePythonCode,
          threadsPerWorker,
          runner: this.runner,
        });

        const critique = await params.pipeline.runCritiquePass({
          assetId: tracked.id,
          blenderObjects: job.blenderObjects,
          blender: executor,
          config: safeConfig,
        });

        const durationMs = Date.now() - startMs;
        this.upsertJob({
          ...record,
          status: "completed",
          finishedAt: new Date().toISOString(),
          durationMs,
          passNumber: critique.pass.passNumber,
          score: critique.pass.score,
          verdict: critique.pass.verdict,
        });

        return {
          ok: true as const,
          assetId: critique.asset.id,
          assetName: critique.asset.name,
          passNumber: critique.pass.passNumber,
          score: critique.pass.score,
          verdict: critique.pass.verdict,
          status: critique.asset.status,
          weakPoints: critique.pass.weakPoints,
          blendSnapshotPath: critique.pass.blendSnapshotPath ?? null,
          autoRolledBackToPass: critique.pass.autoRolledBackToPass ?? null,
          nextAction: critique.nextAction,
          durationMs,
        };
      } catch (err) {
        const durationMs = Date.now() - startMs;
        const message = err instanceof Error ? err.message : String(err);
        this.upsertJob({
          ...record,
          status: "failed",
          finishedAt: new Date().toISOString(),
          durationMs,
          error: message,
        });
        return { ok: false as const, assetId: job.assetId, error: message, durationMs };
      }
    });

    return {
      completed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      concurrencyUsed: concurrency,
      results,
    };
  }

  async runParallelBakeAndExport(params: {
    jobs: HeadlessExportJobInput[];
    pipeline: AssetPipeline;
    config: EnvelopeConfig;
    maxConcurrency?: number;
  }): Promise<{
    completed: number;
    failed: number;
    concurrencyUsed: number;
    results: Array<
      | {
          ok: true;
          asset: TrackedAsset;
          importResult: RobloxImportResult;
          libraryEntry: LibraryAssetEntry | null;
          bakedPbr: boolean;
          anchorId?: string;
          durationMs: number;
        }
      | { ok: false; assetId: string; error: string; durationMs: number }
    >;
  }> {
    const concurrency = this.resolveConcurrency(params.maxConcurrency);
    const threadsPerWorker = Math.max(2, Math.floor((os.cpus().length || 4) / concurrency));
    const safeConfig = this.makeHeadlessConfig(params.config);

    const results = await runWithConcurrency(params.jobs, concurrency, async (job) => {
      const startMs = Date.now();
      const tracked = params.pipeline.getAsset(job.assetId);
      const record: ParallelWorkerJobRecord = {
        id: `job-${crypto.randomBytes(3).toString("hex")}`,
        kind: "bake_and_export",
        assetId: tracked?.id ?? job.assetId,
        assetName: tracked?.name ?? job.assetId,
        status: "running",
        startedAt: new Date().toISOString(),
      };
      this.upsertJob(record);

      try {
        const gate = params.pipeline.assertExportAllowed(job.assetId);
        if (!gate.allowed) {
          throw new Error(gate.reason);
        }
        const asset = params.pipeline.getAsset(job.assetId)!;
        const sourceBlend =
          asset.bestBlendPath ?? asset.passes[asset.passes.length - 1]?.blendSnapshotPath;
        if (!sourceBlend || !fs.existsSync(sourceBlend)) {
          throw new Error(
            `No saved .blend snapshot found for "${asset.name}". Run critique_critical_asset or blender_parallel_build_and_critique first.`,
          );
        }

        let preludeCode: string | undefined;
        let bakedPbr = false;
        if (job.bakePbr && asset.blenderObjects.length > 0) {
          const bakeOutDir = path.join(STATE_DIR, "bakes", asset.id);
          preludeCode = buildBakePbrTexturesScript({
            assetName: asset.name,
            objectNames: asset.blenderObjects,
            outputDir: bakeOutDir,
            resolution: job.bakeResolution === 512 ? 512 : 1024,
            samples: job.bakeSamples ?? 16,
            repackUvs: Boolean(job.repackUvs),
          });
          bakedPbr = true;
        }

        const executor = new HeadlessBlenderExecutor({
          blenderBin: this.blenderBin,
          initialBlendFile: sourceBlend,
          factoryStartup: false,
          preludeCode,
          threadsPerWorker,
          runner: this.runner,
        });

        const exported = await params.pipeline.exportToRoblox({
          assetId: asset.id,
          format: job.format ?? "glb",
          blender: executor,
          config: safeConfig,
        });

        const durationMs = Date.now() - startMs;
        this.upsertJob({
          ...record,
          status: "completed",
          finishedAt: new Date().toISOString(),
          durationMs,
          exportedFilePath: exported.importResult.localFilePath,
        });

        return {
          ok: true as const,
          asset: exported.asset,
          importResult: exported.importResult,
          libraryEntry: exported.libraryEntry,
          bakedPbr,
          anchorId: job.anchorId ?? asset.anchorId,
          durationMs,
        };
      } catch (err) {
        const durationMs = Date.now() - startMs;
        const message = err instanceof Error ? err.message : String(err);
        this.upsertJob({
          ...record,
          status: "failed",
          finishedAt: new Date().toISOString(),
          durationMs,
          error: message,
        });
        return { ok: false as const, assetId: job.assetId, error: message, durationMs };
      }
    });

    return {
      completed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      concurrencyUsed: concurrency,
      results,
    };
  }
}

export { extractEnvelopeJson };
