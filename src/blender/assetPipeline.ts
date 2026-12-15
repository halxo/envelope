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
  PbrBakeResult,
  RenderAngleArtifact,
  TrackedAsset,
} from "../core/types.ts";
import type { AssetCritic } from "../gemini/assetCritic.ts";
import { RobloxAssetImporter, type RobloxImportResult } from "../roblox/openCloud.ts";
import type { BlenderExecutor } from "./blenderMcpClient.ts";
import {
  buildExportScript,
  buildRenderAndAuditScript,
  extractEnvelopeJson,
} from "./renderRigScript.ts";

export interface DeclareAssetInput {
  name: string;
  description: string;
  tier: AssetTier;
  role?: AssetRole;
  anchorId?: string;
  blenderObjects?: string[];
  articulatedSubParts?: ArticulatedSubPartSpec[];
  targetStudSize?: [number, number, number];
  styleId?: string;
}

export interface ExportGateCheck {
  allowed: boolean;
  reason?: string;
}

export class AssetPipeline {
  private readonly storePath: string;
  private readonly rendersRoot: string;
  private assets: Record<string, TrackedAsset> = {};
  private readonly critic: AssetCritic;
  private readonly importer: RobloxAssetImporter;

  constructor(
    critic: AssetCritic,
    options?: {
      storePath?: string;
      rendersRoot?: string;
      importer?: RobloxAssetImporter;
    },
  ) {
    this.critic = critic;
    this.storePath = options?.storePath ?? path.join(STATE_DIR, "assets.json");
    this.rendersRoot = options?.rendersRoot ?? path.join(STATE_DIR, "renders");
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
   * 1. Runs Blender 6-angle render + mesh hygiene script
   * 2. Calls Gemini 3D Visual Critic with renders + active style reference images
   * 3. Updates the asset's enforced state machine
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
    fs.mkdirSync(passDir, { recursive: true });

    asset.status = "critiquing";
    asset.updatedAt = new Date().toISOString();
    this.persist();

    const script = buildRenderAndAuditScript({
      objectNames: asset.blenderObjects,
      outputDir: passDir,
      renderEngine: params.config.blender.renderEngine,
      resolution: params.config.blender.renderResolution,
    });

    const rawStdout = await params.blender.executePython(script);
    const renderOutput = extractEnvelopeJson<{
      diagnostics: BlenderMeshDiagnostics;
      renders: Array<{ angle: RenderAngleArtifact["angle"]; filePath: string }>;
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

    const pass = await this.critic.critiquePass({
      asset,
      passNumber,
      diagnostics: renderOutput.diagnostics,
      renders,
      config: params.config,
    });

    asset.passes.push(pass);
    asset.updatedAt = new Date().toISOString();

    const reachedMin = passNumber >= asset.minPassesRequired;
    const reachedMax = passNumber >= asset.maxPassesAllowed;
    const hasHygieneError =
      pass.meshDiagnostics.nonManifoldEdges > 0 ||
      pass.meshDiagnostics.invertedNormalFaces > 0 ||
      !pass.meshDiagnostics.hasUvMap ||
      pass.meshDiagnostics.triangleCount > 10_000;

    let nextAction: string;
    if (!reachedMin) {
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

    this.persist();
    logger.info("AssetPipeline", `Critique pass ${passNumber} finished for ${asset.id}`, {
      score: pass.score,
      status: asset.status,
    });

    return { asset, pass, nextAction };
  }

  /**
   * Removes a single tracked asset and cleans up its cached renders and baked textures.
   */
  deleteAsset(assetId: string): boolean {
    this.load();
    const asset = this.getAsset(assetId);
    if (!asset) return false;
    delete this.assets[asset.id];
    this.persist();
    fs.rmSync(path.join(this.rendersRoot, asset.id), { recursive: true, force: true });
    fs.rmSync(path.join(STATE_DIR, "bakes", asset.id), { recursive: true, force: true });
    return true;
  }

  /**
   * Clears all tracked assets and their render/bake previews (e.g. when starting a new game).
   */
  clearAllAssets(): number {
    this.load();
    const ids = Object.keys(this.assets);
    this.assets = {};
    this.persist();
    for (const id of ids) {
      fs.rmSync(path.join(this.rendersRoot, id), { recursive: true, force: true });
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
    blender: BlenderExecutor;
    config: EnvelopeConfig;
  }): Promise<{ asset: TrackedAsset; importResult: RobloxImportResult }> {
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
    this.persist();

    return { asset, importResult };
  }
}
