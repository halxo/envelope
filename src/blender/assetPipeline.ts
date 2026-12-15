import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR, resolveStagingDir } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type {
  ArticulatedSubPartSpec,
  AssetRole,
  AssetTier,
  BlenderMeshDiagnostics,
  CritiquePassRecord,
  EnvelopeConfig,
  LibraryAssetEntry,
  PbrBakeResult,
  RenderAngleArtifact,
  TrackedAsset,
} from "../core/types.ts";
import type { AssetCritic } from "../gemini/assetCritic.ts";
import { RobloxAssetImporter, type RobloxImportResult } from "../roblox/openCloud.ts";
import { AssetLibrary } from "./assetLibrary.ts";
import type { BlenderExecutor } from "./blenderMcpClient.ts";
import {
  buildExportScript,
  buildLoadBlendSnapshotScript,
  buildRenderAndAuditScript,
  extractEnvelopeJson,
} from "./renderRigScript.ts";

export interface DeclareAssetInput {
  name: string;
  description: string;
  tier: AssetTier;
  role?: AssetRole;
  anchorId?: string;
  zoneId?: string;
  isModularKit?: boolean;
  blenderObjects?: string[];
  articulatedSubParts?: ArticulatedSubPartSpec[];
  targetStudSize?: [number, number, number];
  styleId?: string;
}

export interface ExportGateCheck {
  allowed: boolean;
  reason?: string;
}

function hasFatalHygieneError(diag: BlenderMeshDiagnostics): boolean {
  return (
    diag.nonManifoldEdges > 0 ||
    diag.invertedNormalFaces > 0 ||
    !diag.hasUvMap ||
    diag.triangleCount > 10_000
  );
}

function selectBestPass(passes: CritiquePassRecord[]): CritiquePassRecord | undefined {
  if (passes.length === 0) return undefined;
  const clean = passes.filter((p) => !hasFatalHygieneError(p.meshDiagnostics));
  const pool = clean.length > 0 ? clean : passes;
  return [...pool].sort((a, b) => b.score - a.score || b.passNumber - a.passNumber)[0];
}

function detectPassRegression(
  current: CritiquePassRecord,
  bestPrev: CritiquePassRecord,
): string | null {
  const reasons: string[] = [];

  if (bestPrev.meshDiagnostics.materialCount >= 3 && current.meshDiagnostics.materialCount <= 1) {
    reasons.push(
      `Multi-material wipe: Pass #${bestPrev.passNumber} had ${bestPrev.meshDiagnostics.materialCount} materials, Pass #${current.passNumber} dropped to ${current.meshDiagnostics.materialCount}`,
    );
  }

  if (current.score <= bestPrev.score - 10) {
    reasons.push(
      `Score dropped sharply from ${bestPrev.score}/100 (Pass #${bestPrev.passNumber}) to ${current.score}/100 (Pass #${current.passNumber})`,
    );
  }

  if (
    bestPrev.meshDiagnostics.triangleCount >= 100 &&
    current.meshDiagnostics.triangleCount < bestPrev.meshDiagnostics.triangleCount * 0.5 &&
    current.score < bestPrev.score
  ) {
    reasons.push(
      `Geometry collapse: triangles dropped from ${bestPrev.meshDiagnostics.triangleCount} to ${current.meshDiagnostics.triangleCount} with lower score`,
    );
  }

  return reasons.length > 0 ? reasons.join("; ") : null;
}

export class AssetPipeline {
  private readonly storePath: string;
  private readonly rendersRoot: string;
  private readonly workRoot: string;
  private assets: Record<string, TrackedAsset> = {};
  private readonly critic: AssetCritic;
  private readonly importer: RobloxAssetImporter;
  readonly library: AssetLibrary;

  constructor(
    critic: AssetCritic,
    options?: {
      storePath?: string;
      rendersRoot?: string;
      workRoot?: string;
      library?: AssetLibrary;
      importer?: RobloxAssetImporter;
    },
  ) {
    this.critic = critic;
    this.storePath = options?.storePath ?? path.join(STATE_DIR, "assets.json");
    this.rendersRoot = options?.rendersRoot ?? path.join(STATE_DIR, "renders");
    this.workRoot = options?.workRoot ?? path.join(STATE_DIR, "work");
    this.library = options?.library ?? new AssetLibrary();
    this.importer = options?.importer ?? new RobloxAssetImporter();
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.storePath)) {
      this.assets = {};
      return;
    }
    try {
      this.assets = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as Record<string, TrackedAsset>;
    } catch {
      this.assets = {};
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, `${JSON.stringify(this.assets, null, 2)}\n`, "utf8");
  }

  /**
   * Concurrency-safe per-asset merge so parallel headless Blender workers never clobber
   * sibling assets' critique passes or export status in assets.json.
   */
  private persistAsset(asset: TrackedAsset): void {
    this.load();
    this.assets[asset.id] = asset;
    this.persist();
  }

  listAssets(): TrackedAsset[] {
    this.load();
    return Object.values(this.assets).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getAsset(assetIdOrName: string): TrackedAsset | undefined {
    this.load();
    if (this.assets[assetIdOrName]) return this.assets[assetIdOrName];
    const lower = assetIdOrName.toLowerCase();
    return Object.values(this.assets).find((a) => a.name.toLowerCase() === lower);
  }

  declareAssets(
    inputs: DeclareAssetInput[],
    defaultStyleId: string,
    config: EnvelopeConfig,
  ): TrackedAsset[] {
    this.load();
    const now = new Date().toISOString();
    const results: TrackedAsset[] = [];

    for (const input of inputs) {
      const lowerName = input.name.trim().toLowerCase();
      // Automatic deduplication: if an asset with the same name already exists, reuse & update metadata
      // instead of creating duplicate cards across resumed turns or crashes!
      const existing = Object.values(this.assets).find(
        (a) => a.name.trim().toLowerCase() === lowerName,
      );

      if (existing) {
        existing.description = input.description || existing.description;
        existing.tier = input.tier || existing.tier;
        if (input.role) existing.role = input.role;
        if (input.anchorId) existing.anchorId = input.anchorId;
        if (input.zoneId) existing.zoneId = input.zoneId;
        if (input.isModularKit !== undefined) existing.isModularKit = input.isModularKit;
        if (input.blenderObjects && input.blenderObjects.length > 0) {
          existing.blenderObjects = input.blenderObjects;
        }
        if (input.articulatedSubParts && input.articulatedSubParts.length > 0) {
          existing.articulatedSubParts = input.articulatedSubParts;
        }
        if (input.targetStudSize) existing.targetStudSize = input.targetStudSize;
        if (input.styleId) existing.styleId = input.styleId;
        existing.updatedAt = now;
        results.push(existing);
        continue;
      }

      const slug = input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const id = `${slug || "asset"}-${crypto.randomBytes(3).toString("hex")}`;
      const isCritical = input.tier === "critical";

      const tracked: TrackedAsset = {
        id,
        name: input.name,
        description: input.description,
        tier: input.tier,
        role: input.role ?? (isCritical ? "hero" : "dressing"),
        anchorId: input.anchorId,
        zoneId: input.zoneId,
        isModularKit: input.isModularKit,
        styleId: input.styleId || defaultStyleId,
        blenderObjects: input.blenderObjects ?? [],
        articulatedSubParts: input.articulatedSubParts,
        targetStudSize: input.targetStudSize,
        status: "declared",
        minPassesRequired: isCritical
          ? Math.max(2, config.critique.criticalMinPasses)
          : Math.max(0, config.critique.standardMinPasses),
        maxPassesAllowed: isCritical
          ? Math.max(3, config.critique.criticalMaxPasses)
          : 1,
        passes: [],
        createdAt: now,
        updatedAt: now,
      };

      this.assets[id] = tracked;
      results.push(tracked);
    }

    this.persist();
    return results;
  }

  /**
   * Executes one full critique pass:
   * 1. Runs Blender 6-angle render + mesh hygiene script + saves per-pass `.blend` snapshot
   * 2. Calls Gemini 3D Visual Critic with renders + active style reference images
   * 3. Runs deterministic regression detection vs best prior pass; auto-rolls back Blender if regressed
   * 4. Updates the asset's enforced state machine
   */
  async runCritiquePass(params: {
    assetId: string;
    blenderObjects?: string[];
    blender: BlenderExecutor;
    config: EnvelopeConfig;
  }): Promise<{ asset: TrackedAsset; pass: CritiquePassRecord; nextAction: string }> {
    const asset = this.getAsset(params.assetId);
    if (!asset) {
      throw new Error(
        `Unknown asset "${params.assetId}". Declare the asset first using declare_assets.`,
      );
    }

    if (params.blenderObjects && params.blenderObjects.length > 0) {
      asset.blenderObjects = params.blenderObjects;
    }

    const passNumber = asset.passes.length + 1;
    const passDir = path.join(this.rendersRoot, asset.id, `pass-${passNumber}`);
    const blendSnapshotPath = path.join(this.workRoot, asset.id, `pass-${passNumber}.blend`);
    fs.mkdirSync(passDir, { recursive: true });
    fs.mkdirSync(path.dirname(blendSnapshotPath), { recursive: true });

    asset.status = "critiquing";
    asset.updatedAt = new Date().toISOString();
    this.persistAsset(asset);

    const script = buildRenderAndAuditScript({
      objectNames: asset.blenderObjects,
      outputDir: passDir,
      renderEngine: params.config.blender.renderEngine,
      resolution: params.config.blender.renderResolution,
      saveBlendPath: blendSnapshotPath,
    });

    const rawStdout = await params.blender.executePython(script);
    const renderOutput = extractEnvelopeJson<{
      diagnostics: BlenderMeshDiagnostics;
      renders: Array<{ angle: RenderAngleArtifact["angle"]; filePath: string }>;
      blendSnapshotPath?: string | null;
    }>(rawStdout);

    // Sync actual Blender object names if omitted during declaration
    if (asset.blenderObjects.length === 0 && renderOutput.diagnostics.objectNames.length > 0) {
      asset.blenderObjects = renderOutput.diagnostics.objectNames;
    }

    const renders: RenderAngleArtifact[] = renderOutput.renders.map((r) => ({
      angle: r.angle,
      filePath: r.filePath,
      relativeUrl: `/renders/${encodeURIComponent(asset.id)}/pass-${passNumber}/${path.basename(r.filePath)}`,
    }));

    const bestPrev = selectBestPass(asset.passes);

    const pass = await this.critic.critiquePass({
      asset,
      passNumber,
      diagnostics: renderOutput.diagnostics,
      renders,
      config: params.config,
    });

    const resolvedBlend =
      renderOutput.blendSnapshotPath && fs.existsSync(renderOutput.blendSnapshotPath)
        ? renderOutput.blendSnapshotPath
        : fs.existsSync(blendSnapshotPath)
          ? blendSnapshotPath
          : undefined;
    if (resolvedBlend) {
      pass.blendSnapshotPath = resolvedBlend;
    }

    // Deterministic regression guard & auto-rollback to best previous pass .blend
    let autoRolledBack = false;
    if (bestPrev) {
      const regressionReason = detectPassRegression(pass, bestPrev);
      if (regressionReason) {
        pass.regressedFromPass = bestPrev.passNumber;
        pass.regressionReason = regressionReason;
        pass.verdict = "needs_revision";

        if (bestPrev.blendSnapshotPath && fs.existsSync(bestPrev.blendSnapshotPath)) {
          try {
            const loadScript = buildLoadBlendSnapshotScript(bestPrev.blendSnapshotPath);
            await params.blender.executePython(loadScript);
            pass.autoRolledBackToPass = bestPrev.passNumber;
            autoRolledBack = true;
            logger.warn(
              "AssetPipeline",
              `Auto-rolled back "${asset.name}" to Pass #${bestPrev.passNumber} (.blend restored)`,
              { regressionReason },
            );
          } catch (rollbackErr) {
            logger.warn(
              "AssetPipeline",
              `Failed to auto-rollback "${asset.name}": ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`,
            );
          }
        }
      }
    }

    asset.passes.push(pass);

    // Track best pass overall
    const bestOverall = selectBestPass(asset.passes);
    if (bestOverall) {
      asset.bestPassNumber = bestOverall.passNumber;
      if (bestOverall.blendSnapshotPath) {
        asset.bestBlendPath = bestOverall.blendSnapshotPath;
      }
    }

    asset.updatedAt = new Date().toISOString();

    const reachedMin = passNumber >= asset.minPassesRequired;
    const reachedMax = passNumber >= asset.maxPassesAllowed;
    const hasHygieneError = hasFatalHygieneError(pass.meshDiagnostics);

    let nextAction: string;
    if (autoRolledBack && bestPrev) {
      if (reachedMax && bestPrev.score >= 75 && !hasFatalHygieneError(bestPrev.meshDiagnostics)) {
        // Final pass regressed, so Blender was restored to the high-scoring best previous pass!
        if (params.config.critique.pauseBeforeExport) {
          asset.status = "ready_for_approval";
          nextAction = `AUTO-ROLLBACK COMPLETE: Pass #${passNumber} regressed (${pass.regressionReason}). Envelope automatically restored Pass #${bestPrev.passNumber}'s .blend snapshot (score ${bestPrev.score}/100) in Blender. Paused for developer sign-off before export.`;
        } else {
          asset.status = "approved";
          nextAction = `AUTO-ROLLBACK COMPLETE: Pass #${passNumber} regressed (${pass.regressionReason}). Envelope automatically restored Pass #${bestPrev.passNumber}'s .blend snapshot (score ${bestPrev.score}/100) in Blender — you may now export "${asset.id}" cleanly!`;
        }
      } else {
        asset.status = "needs_revision";
        nextAction = `REGRESSION AUTO-ROLLED BACK: Pass #${passNumber} regressed (${pass.regressionReason}). Envelope automatically restored Pass #${bestPrev.passNumber}'s .blend snapshot in Blender! Re-apply targeted fixes carefully WITHOUT wiping materials or collapsing geometry, then run pass ${passNumber + 1}.`;
      }
    } else if (!reachedMin) {
      asset.status = "needs_revision";
      nextAction = `MANDATORY REFINEMENT (${passNumber}/${asset.minPassesRequired} minimum passes completed): Apply ALL critical and major weak-point fixes in Blender, then call critique_critical_asset again.`;
    } else if (pass.verdict === "needs_revision" && !reachedMax) {
      asset.status = "needs_revision";
      nextAction = `REVISION REQUIRED (pass ${passNumber}/${asset.maxPassesAllowed}): Fix the listed weak points in Blender and run pass ${passNumber + 1}.`;
    } else if (hasHygieneError) {
      asset.status = "needs_revision";
      nextAction = `MESH HYGIENE FAILURE: Resolve topology/UV/normal/triangle-count errors in Blender before exporting to Roblox.`;
    } else if (params.config.critique.pauseBeforeExport) {
      asset.status = "ready_for_approval";
      nextAction = `Critique loop complete (${passNumber} passes, score ${pass.score}/100). Paused for developer sign-off in Roblox Studio or the local Web Viewer before export.`;
    } else {
      asset.status = "approved";
      nextAction = `APPROVED (${passNumber} passes, score ${pass.score}/100). You may now call export_asset_to_roblox for "${asset.id}".`;
    }

    this.persistAsset(asset);
    logger.info("AssetPipeline", `Critique pass ${passNumber} finished for ${asset.id}`, {
      score: pass.score,
      status: asset.status,
      autoRolledBack,
    });

    return { asset, pass, nextAction };
  }

  /**
   * Restores a specific pass (or the highest-scoring "best" pass) `.blend` snapshot back into Blender.
   */
  async rollbackAssetPass(params: {
    assetId: string;
    passNumber?: number | "best";
    blender: BlenderExecutor;
  }): Promise<{
    asset: TrackedAsset;
    restoredPassNumber: number;
    blendSnapshotPath: string;
    meshObjects: string[];
  }> {
    const asset = this.getAsset(params.assetId);
    if (!asset) {
      throw new Error(`Asset not found: ${params.assetId}`);
    }

    let targetPass: CritiquePassRecord | undefined;
    if (params.passNumber === undefined || params.passNumber === "best") {
      targetPass = selectBestPass(asset.passes);
    } else {
      targetPass = asset.passes.find((p) => p.passNumber === params.passNumber);
    }

    if (!targetPass?.blendSnapshotPath || !fs.existsSync(targetPass.blendSnapshotPath)) {
      throw new Error(
        `No saved .blend snapshot found for "${asset.name}" (requested pass: ${params.passNumber ?? "best"}).`,
      );
    }

    const stdout = await params.blender.executePython(
      buildLoadBlendSnapshotScript(targetPass.blendSnapshotPath),
    );
    const parsed = extractEnvelopeJson<{ loadedBlendPath: string; meshObjects: string[] }>(stdout);

    if (parsed.meshObjects.length > 0) {
      asset.blenderObjects = parsed.meshObjects;
      asset.updatedAt = new Date().toISOString();
      this.persist();
    }

    return {
      asset,
      restoredPassNumber: targetPass.passNumber,
      blendSnapshotPath: targetPass.blendSnapshotPath,
      meshObjects: parsed.meshObjects,
    };
  }

  /**
   * Reuses a proven model from the local Asset Library by copying its .glb/.fbx into the current
   * game's staging folder and marking the tracked asset as already exported (skipping redundant modeling).
   */
  async reuseFromLibrary(params: {
    entry: LibraryAssetEntry;
    targetName?: string;
    anchorId?: string;
    role?: AssetRole;
    config: EnvelopeConfig;
  }): Promise<{ asset: TrackedAsset; importResult: RobloxImportResult }> {
    const { entry } = params;
    if (!fs.existsSync(entry.modelFilePath)) {
      throw new Error(`Library model file is missing on disk: ${entry.modelFilePath}`);
    }

    const name = params.targetName?.trim() || entry.name;
    const stagingDir = resolveStagingDir(params.config);
    fs.mkdirSync(stagingDir, { recursive: true });

    const ext = path.extname(entry.modelFilePath) || ".glb";
    const safeName = name.replace(/[^a-zA-Z0-9_-]/g, "_");
    const stagedPath = path.join(stagingDir, `${safeName}${ext}`);
    fs.copyFileSync(entry.modelFilePath, stagedPath);

    const [asset] = this.declareAssets(
      [
        {
          name,
          description: entry.description,
          tier: entry.tier,
          role: params.role ?? entry.role,
          anchorId: params.anchorId,
          articulatedSubParts: entry.articulatedSubParts,
          targetStudSize: entry.dimensionsStuds,
          styleId: entry.styleId,
        },
      ],
      entry.styleId,
      params.config,
    );

    const importResult = await this.importer.importExportedMesh({
      assetName: name,
      description: entry.description,
      exportedFilePath: stagedPath,
      config: params.config,
    });

    asset!.librarySourceId = entry.id;
    asset!.bestBlendPath = entry.blendFilePath;
    asset!.exportedFilePath = importResult.localFilePath;
    asset!.robloxAssetId = importResult.robloxAssetId;
    asset!.status = "exported";
    asset!.updatedAt = new Date().toISOString();
    this.persist();

    return { asset: asset!, importResult };
  }

  /**
   * Removes a single tracked asset and cleans up its cached renders, work snapshots, and baked textures.
   */
  deleteAsset(assetId: string): boolean {
    this.load();
    const asset = this.getAsset(assetId);
    if (!asset) return false;
    delete this.assets[asset.id];
    this.persist();
    fs.rmSync(path.join(this.rendersRoot, asset.id), { recursive: true, force: true });
    fs.rmSync(path.join(this.workRoot, asset.id), { recursive: true, force: true });
    fs.rmSync(path.join(STATE_DIR, "bakes", asset.id), { recursive: true, force: true });
    return true;
  }

  /**
   * Clears all tracked assets and their render/work/bake previews (e.g. when starting a new game).
   */
  clearAllAssets(): number {
    this.load();
    const ids = Object.keys(this.assets);
    this.assets = {};
    this.persist();
    for (const id of ids) {
      fs.rmSync(path.join(this.rendersRoot, id), { recursive: true, force: true });
      fs.rmSync(path.join(this.workRoot, id), { recursive: true, force: true });
      fs.rmSync(path.join(STATE_DIR, "bakes", id), { recursive: true, force: true });
    }
    return ids.length;
  }

  /**
   * Records a completed PBR texture bake onto a tracked asset so Studio/Web UI & exports know it has baked maps.
   */
  recordPbrBake(assetId: string, bakeResult: PbrBakeResult): TrackedAsset {
    const asset = this.getAsset(assetId);
    if (!asset) throw new Error(`Asset not found: ${assetId}`);
    asset.pbrBake = bakeResult;
    asset.updatedAt = new Date().toISOString();
    this.persist();
    return asset;
  }

  /**
   * Manual sign-off used when `pauseBeforeExport` is enabled (still blocks if min passes weren't met).
   */
  approveForExport(assetId: string, forceBypass = false): TrackedAsset {
    const asset = this.getAsset(assetId);
    if (!asset) throw new Error(`Asset not found: ${assetId}`);
    if (!forceBypass && asset.tier === "critical" && asset.passes.length < asset.minPassesRequired) {
      throw new Error(
        `Cannot approve critical asset "${asset.name}": only ${asset.passes.length}/${asset.minPassesRequired} required Gemini critique passes have completed.`,
      );
    }
    asset.status = "approved";
    asset.updatedAt = new Date().toISOString();
    this.persist();
    return asset;
  }

  /**
   * Hard MCP enforcement gate preventing Claude from exporting unrefined critical assets.
   */
  assertExportAllowed(assetId: string): ExportGateCheck {
    const asset = this.getAsset(assetId);
    if (!asset) {
      return {
        allowed: false,
        reason: `Asset "${assetId}" is not declared. Call declare_assets before exporting.`,
      };
    }

    if (asset.tier === "critical") {
      if (asset.passes.length < asset.minPassesRequired) {
        return {
          allowed: false,
          reason: `EXPORT BLOCKED: Critical asset "${asset.name}" has completed ${asset.passes.length}/${asset.minPassesRequired} required Gemini critique passes. Build/refine in Blender and run critique_critical_asset before exporting.`,
        };
      }
      if (asset.status === "needs_revision") {
        const remaining = Math.max(0, asset.maxPassesAllowed - asset.passes.length);
        return {
          allowed: false,
          reason: `EXPORT BLOCKED: Critical asset "${asset.name}" is marked needs_revision after pass #${asset.passes.length} (${remaining} refinement pass(es) remaining or mesh hygiene errors unresolved). Fix weak points in Blender and call critique_critical_asset.`,
        };
      }
      if (asset.status === "ready_for_approval") {
        return {
          allowed: false,
          reason: `EXPORT PAUSED: Critical asset "${asset.name}" is awaiting manual developer approval in the Studio Critique Tab or Web Viewer (pauseBeforeExport is enabled).`,
        };
      }
    }

    return { allowed: true };
  }

  async exportToRoblox(params: {
    assetId: string;
    format?: "glb" | "fbx";
    archiveToLibrary?: boolean;
    blender: BlenderExecutor;
    config: EnvelopeConfig;
  }): Promise<{
    asset: TrackedAsset;
    importResult: RobloxImportResult;
    libraryEntry: LibraryAssetEntry | null;
  }> {
    const gate = this.assertExportAllowed(params.assetId);
    if (!gate.allowed) {
      throw new Error(gate.reason);
    }

    const asset = this.getAsset(params.assetId)!;
    const format = params.format ?? "glb";
    const stagingDir = resolveStagingDir(params.config);
    fs.mkdirSync(stagingDir, { recursive: true });
    const safeName = asset.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    const exportPath = path.join(stagingDir, `${safeName}.${format}`);

    const exportScript = buildExportScript({
      objectNames: asset.blenderObjects,
      exportPath,
      format,
    });
    const stdout = await params.blender.executePython(exportScript);
    extractEnvelopeJson<{ exportPath: string; bytes: number }>(stdout);

    const importResult = await this.importer.importExportedMesh({
      assetName: asset.name,
      description: asset.description,
      exportedFilePath: exportPath,
      config: params.config,
    });

    asset.exportedFilePath = importResult.localFilePath;
    asset.robloxAssetId = importResult.robloxAssetId;
    asset.status = "exported";
    asset.updatedAt = new Date().toISOString();
    this.persistAsset(asset);

    // Auto-archive proven assets (>=80/100 critical or standard) to the local reusable library
    let libraryEntry: LibraryAssetEntry | null = null;
    if (params.archiveToLibrary !== false) {
      try {
        libraryEntry = this.library.archiveExportedAsset({
          asset,
          exportedModelPath: importResult.localFilePath,
        });
      } catch (err) {
        logger.warn(
          "AssetPipeline",
          `Could not archive "${asset.name}" to local library: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return { asset, importResult, libraryEntry };
  }
}
