import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type { AssetRole, LibraryAssetEntry, TrackedAsset } from "../core/types.ts";

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "onto",
  "near",
  "over",
  "under",
  "asset",
  "prop",
  "model",
  "mesh",
  "roblox",
  "blender",
]);

function extractTags(name: string, description: string, extraTags?: string[]): string[] {
  const tokens = `${name} ${description} ${(extraTags ?? []).join(" ")}`
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 24);
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "asset"
  );
}

export interface SearchLibraryParams {
  query?: string;
  styleId?: string;
  role?: AssetRole;
  minScore?: number;
  limit?: number;
}

export class AssetLibrary {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private entries: Record<string, LibraryAssetEntry> = {};

  constructor(rootDir: string = path.join(STATE_DIR, "library")) {
    this.rootDir = rootDir;
    this.indexPath = path.join(rootDir, "index.json");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.indexPath)) {
      this.entries = {};
      return;
    }
    try {
      this.entries = JSON.parse(fs.readFileSync(this.indexPath, "utf8")) as Record<
        string,
        LibraryAssetEntry
      >;
    } catch {
      this.entries = {};
    }
  }

  private persist(): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    fs.writeFileSync(this.indexPath, `${JSON.stringify(this.entries, null, 2)}\n`, "utf8");
  }

  listAll(): LibraryAssetEntry[] {
    this.load();
    return Object.values(this.entries).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getEntry(idOrName: string, styleId?: string): LibraryAssetEntry | undefined {
    this.load();
    if (this.entries[idOrName]) return this.entries[idOrName];
    const lower = idOrName.trim().toLowerCase();
    return Object.values(this.entries).find(
      (e) => e.name.toLowerCase() === lower && (!styleId || e.styleId === styleId),
    );
  }

  /**
   * Archives an exported 3D asset (model .glb/.fbx + optional best .blend + preview .png)
   * into `.envelope/library/<styleId>/<slug>/` so future rooms and games can reuse proven models.
   */
  archiveExportedAsset(params: {
    asset: TrackedAsset;
    exportedModelPath: string;
    extraTags?: string[];
    minCritiqueScore?: number;
  }): LibraryAssetEntry | null {
    this.load();
    const { asset, exportedModelPath } = params;
    if (!fs.existsSync(exportedModelPath)) return null;

    // Determine best pass metrics
    const bestPass =
      (asset.bestPassNumber
        ? asset.passes.find((p) => p.passNumber === asset.bestPassNumber)
        : undefined) ??
      [...asset.passes].sort((a, b) => b.score - a.score)[0];

    const score = bestPass?.score ?? (asset.tier === "standard" ? 80 : 0);
    const minRequired = params.minCritiqueScore ?? 80;
    if (asset.tier === "critical" && score < minRequired) {
      return null;
    }

    const styleSlug = slugify(asset.styleId || "medium-realism");
    const nameSlug = slugify(asset.name);
    const entryDir = path.join(this.rootDir, styleSlug, nameSlug);
    fs.mkdirSync(entryDir, { recursive: true });

    const ext = path.extname(exportedModelPath) || ".glb";
    const destModelPath = path.join(entryDir, `model${ext}`);
    fs.copyFileSync(exportedModelPath, destModelPath);

    let destBlendPath: string | undefined;
    const sourceBlend = asset.bestBlendPath ?? bestPass?.blendSnapshotPath;
    if (sourceBlend && fs.existsSync(sourceBlend)) {
      destBlendPath = path.join(entryDir, "source.blend");
      fs.copyFileSync(sourceBlend, destBlendPath);
    }

    let destPreviewPath: string | undefined;
    const previewRender =
      bestPass?.renders.find((r) => r.angle === "three_quarter") ?? bestPass?.renders[0];
    if (previewRender && fs.existsSync(previewRender.filePath)) {
      destPreviewPath = path.join(entryDir, "preview.png");
      fs.copyFileSync(previewRender.filePath, destPreviewPath);
    }

    // Deduplicate by styleId + lowercase asset name so improved versions overwrite cleanly
    const existing = Object.values(this.entries).find(
      (e) => e.styleId === asset.styleId && e.name.toLowerCase() === asset.name.toLowerCase(),
    );
    const now = new Date().toISOString();
    const id = existing?.id ?? `lib-${styleSlug}-${nameSlug}-${crypto.randomBytes(2).toString("hex")}`;

    const entry: LibraryAssetEntry = {
      id,
      name: asset.name,
      styleId: asset.styleId,
      role: asset.role,
      tier: asset.tier,
      description: asset.description,
      tags: extractTags(asset.name, asset.description, params.extraTags),
      score,
      triangleCount: bestPass?.meshDiagnostics.triangleCount ?? 0,
      materialCount: bestPass?.meshDiagnostics.materialCount ?? 0,
      dimensionsStuds:
        bestPass?.meshDiagnostics.dimensionsStuds ?? asset.targetStudSize ?? [4, 4, 4],
      articulatedSubParts: asset.articulatedSubParts,
      modelFilePath: destModelPath,
      blendFilePath: destBlendPath,
      previewImagePath: destPreviewPath,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.entries[id] = entry;
    fs.writeFileSync(path.join(entryDir, "meta.json"), `${JSON.stringify(entry, null, 2)}\n`, "utf8");
    this.persist();
    return entry;
  }

  search(params: SearchLibraryParams = {}): LibraryAssetEntry[] {
    this.load();
    const queryTerms = (params.query ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    const minScore = params.minScore ?? 0;
    const limit = Math.max(1, Math.min(50, params.limit ?? 15));

    const scored = Object.values(this.entries)
      .filter((e) => {
        if (!fs.existsSync(e.modelFilePath)) return false;
        if (params.styleId && e.styleId !== params.styleId) return false;
        if (params.role && e.role !== params.role) return false;
        if (e.score < minScore) return false;
        return true;
      })
      .map((entry) => {
        if (queryTerms.length === 0) {
          return { entry, relevance: entry.score };
        }
        const hay = `${entry.name} ${entry.description} ${entry.tags.join(" ")}`.toLowerCase();
        let hits = 0;
        for (const term of queryTerms) {
          if (entry.name.toLowerCase().includes(term)) hits += 3;
          else if (entry.tags.includes(term)) hits += 2;
          else if (hay.includes(term)) hits += 1;
        }
        return { entry, relevance: hits > 0 ? hits * 100 + entry.score : 0 };
      })
      .filter((item) => queryTerms.length === 0 || item.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, limit);

    return scored.map((s) => s.entry);
  }
}
