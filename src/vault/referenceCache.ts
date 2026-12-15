import fs from "node:fs";
import path from "node:path";
import { logger } from "../core/logger.ts";
import type { ReferenceImageEntry } from "../core/types.ts";

export interface LoadedReferenceImage {
  entry: ReferenceImageEntry;
  filePath: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  base64: string;
  bytes: number;
}

const IMAGE_EXTENSIONS: Record<string, "image/png" | "image/jpeg" | "image/webp"> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function guessMimeFromUrlOrPath(target: string): "image/png" | "image/jpeg" | "image/webp" {
  const clean = target.split("?")[0] ?? target;
  const ext = path.extname(clean).toLowerCase();
  return IMAGE_EXTENSIONS[ext] ?? "image/jpeg";
}

function safeFileName(id: string, url: string): string {
  const cleanUrl = url.split("?")[0] ?? url;
  const ext = path.extname(cleanUrl).toLowerCase();
  const safeExt = IMAGE_EXTENSIONS[ext] ? ext : ".jpg";
  return `${id.replace(/[^a-zA-Z0-9_-]/g, "_")}${safeExt}`;
}

export class ReferenceCache {
  private readonly vaultRoot: string;

  constructor(vaultRoot: string) {
    this.vaultRoot = vaultRoot;
  }

  getCacheDir(styleId: string): string {
    return path.join(this.vaultRoot, "styles", styleId, "references", "cache");
  }

  getCustomDropInDir(styleId: string): string {
    return path.join(this.vaultRoot, "styles", styleId, "references", "custom");
  }

  readManifest(styleId: string): ReferenceImageEntry[] {
    const manifestPath = path.join(this.vaultRoot, "styles", styleId, "references.json");
    if (!fs.existsSync(manifestPath)) return [];
    const raw = fs.readFileSync(manifestPath, "utf8");
    const entries = JSON.parse(raw) as ReferenceImageEntry[];

    const cacheDir = this.getCacheDir(styleId);
    const enriched = entries.map((entry) => {
      const candidate = path.join(cacheDir, safeFileName(entry.id, entry.url));
      return {
        ...entry,
        localPath: fs.existsSync(candidate) ? candidate : undefined,
        isUserDropIn: false,
      };
    });

    // Include any user drop-in reference images from references/custom/
    const customDir = this.getCustomDropInDir(styleId);
    if (fs.existsSync(customDir)) {
      for (const file of fs.readdirSync(customDir).sort()) {
        const ext = path.extname(file).toLowerCase();
        if (!IMAGE_EXTENSIONS[ext]) continue;
        const fullPath = path.join(customDir, file);
        const baseName = path.basename(file, ext);
        enriched.push({
          id: `custom-${baseName}`,
          title: `User Reference: ${baseName}`,
          url: `file://${fullPath}`,
          license: "User Provided",
          sourcePage: fullPath,
          focus: "Custom project visual target",
          caption: `User drop-in visual reference (${file}) — treat as highest-priority style match.`,
          localPath: fullPath,
          isUserDropIn: true,
        });
      }
    }

    return enriched;
  }

  async syncStyleReferences(
    styleId: string,
    force = false,
  ): Promise<{ downloaded: string[]; cached: string[]; failed: Array<{ id: string; error: string }> }> {
    const entries = this.readManifest(styleId).filter((e) => !e.isUserDropIn);
    const cacheDir = this.getCacheDir(styleId);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.mkdirSync(this.getCustomDropInDir(styleId), { recursive: true });

    const downloaded: string[] = [];
    const cached: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];

    for (const entry of entries) {
      const targetPath = path.join(cacheDir, safeFileName(entry.id, entry.url));
      if (!force && fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
        cached.push(entry.id);
        continue;
      }
      try {
        const resp = await fetch(entry.url, {
          headers: {
            "User-Agent": "EnvelopeRobloxStudioMCP/0.1 (+https://github.com/envelope-roblox-mcp)",
          },
          signal: AbortSignal.timeout(20_000),
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < 512) {
          throw new Error(`Downloaded payload unexpectedly small (${buf.length} bytes)`);
        }
        fs.writeFileSync(targetPath, buf);
        downloaded.push(entry.id);
        logger.info("ReferenceCache", `Cached reference ${styleId}/${entry.id}`, {
          bytes: buf.length,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failed.push({ id: entry.id, error: msg });
        logger.warn("ReferenceCache", `Failed downloading ${styleId}/${entry.id}: ${msg}`);
      }
    }

    return { downloaded, cached, failed };
  }

  async loadStyleReferenceImages(
    styleId: string,
    autoDownload = true,
    maxImages = 4,
  ): Promise<LoadedReferenceImage[]> {
    if (autoDownload) {
      await this.syncStyleReferences(styleId, false);
    }
    const entries = this.readManifest(styleId);
    const results: LoadedReferenceImage[] = [];

    // Prioritize user drop-ins first, then curated references
    const ordered = [
      ...entries.filter((e) => e.isUserDropIn),
      ...entries.filter((e) => !e.isUserDropIn),
    ].slice(0, maxImages);

    for (const entry of ordered) {
      if (!entry.localPath || !fs.existsSync(entry.localPath)) continue;
      const buf = fs.readFileSync(entry.localPath);
      results.push({
        entry,
        filePath: entry.localPath,
        mimeType: guessMimeFromUrlOrPath(entry.localPath),
        base64: buf.toString("base64"),
        bytes: buf.length,
      });
    }
    return results;
  }
}
