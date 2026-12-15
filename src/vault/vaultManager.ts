import fs from "node:fs";
import path from "node:path";
import type {
  AtomicNote,
  AtomicNoteMeta,
  StyleVaultDocument,
  StyleVaultSummary,
} from "../core/types.ts";
import { ReferenceCache } from "./referenceCache.ts";

interface ParsedFrontmatter {
  meta: Record<string, string | string[]>;
  body: string;
}

export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(markdown);
  if (!match) {
    return { meta: {}, body: markdown };
  }
  const yamlBlock = match[1] ?? "";
  const body = match[2] ?? "";
  const meta: Record<string, string | string[]> = {};

  for (const rawLine of yamlBlock.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    if (val.startsWith("[") && val.endsWith("]")) {
      meta[key] = val
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      meta[key] = val.replace(/^["']|["']$/g, "");
    }
  }

  return { meta, body };
}

export class VaultManager {
  private readonly vaultRoot: string;
  public readonly referenceCache: ReferenceCache;

  constructor(vaultRoot: string) {
    this.vaultRoot = vaultRoot;
    this.referenceCache = new ReferenceCache(vaultRoot);
  }

  /**
   * Lists lightweight style summaries ONLY (never loads inactive style notes into context).
   */
  listStyles(): StyleVaultSummary[] {
    const stylesDir = path.join(this.vaultRoot, "styles");
    if (!fs.existsSync(stylesDir)) return [];

    const summaries: StyleVaultSummary[] = [];
    for (const dirName of fs.readdirSync(stylesDir).sort()) {
      const styleDir = path.join(stylesDir, dirName);
      const metaPath = path.join(styleDir, "style.json");
      if (!fs.existsSync(metaPath)) continue;
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
      const refs = this.referenceCache.readManifest(dirName);
      summaries.push({
        id: dirName,
        name: String(meta.name ?? dirName),
        tagline: String(meta.tagline ?? ""),
        polyBudgetRange: String(meta.polyBudgetRange ?? ""),
        lightingTechnology: String(
          (meta.lightingPreset as Record<string, unknown> | undefined)?.Technology ?? "Future",
        ),
        referenceCount: refs.length,
      });
    }
    return summaries;
  }

  hasStyle(styleId: string): boolean {
    return fs.existsSync(path.join(this.vaultRoot, "styles", styleId, "style.json"));
  }

  /**
   * Loads ONLY the single requested Visual Style Vault so inactive styles never pollute model context.
   */
  loadActiveStyle(styleId: string, sectionNames?: string[]): StyleVaultDocument {
    const styleDir = path.join(this.vaultRoot, "styles", styleId);
    const metaPath = path.join(styleDir, "style.json");
    if (!fs.existsSync(metaPath)) {
      const available = this.listStyles().map((s) => s.id).join(", ");
      throw new Error(`Visual style vault "${styleId}" does not exist. Available: ${available}`);
    }

    const metadata = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
    const notes: Record<string, string> = {};

    const mdFiles = fs
      .readdirSync(styleDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    for (const file of mdFiles) {
      const key = path.basename(file, ".md");
      if (sectionNames && sectionNames.length > 0 && !sectionNames.includes(key)) {
        continue;
      }
      notes[key] = fs.readFileSync(path.join(styleDir, file), "utf8");
    }

    return {
      id: styleId,
      name: String(metadata.name ?? styleId),
      tagline: String(metadata.tagline ?? ""),
      metadata,
      notes,
      lightingPreset: (metadata.lightingPreset as Record<string, unknown> | undefined) ?? {},
      references: this.referenceCache.readManifest(styleId),
    };
  }

  /**
   * Formats ONLY the active Visual Style Vault into a compact, unambiguous prompt block.
   */
  formatStyleForPrompt(styleId: string, sections?: string[]): string {
    const doc = this.loadActiveStyle(styleId, sections);
    const lines: string[] = [
      `# ACTIVE VISUAL STYLE VAULT: ${doc.name} (\`${doc.id}\`)`,
      `> ${doc.tagline}`,
      `> STRICT RULE: Follow ONLY this visual style vault. Do NOT mix conventions from any other visual style.`,
      "",
    ];

    for (const [section, content] of Object.entries(doc.notes)) {
      lines.push(`## [${section}]`);
      lines.push(content.trim());
      lines.push("");
    }

    if (doc.references.length > 0) {
      lines.push("## [reference-images]");
      for (const ref of doc.references) {
        const status = ref.localPath ? `cached: ${ref.localPath}` : `url: ${ref.url}`;
        lines.push(`- **${ref.title}** (\`${ref.id}\`, ${ref.license}) — Focus: ${ref.focus}. ${ref.caption} [${status}]`);
      }
      lines.push("");
    }

    return lines.join("\n");
  }

  /**
   * Lists compact frontmatter index of all shared atomic engineering notes (never dumps full bodies).
   */
  listAtomicNotes(categoryFilter?: string): AtomicNoteMeta[] {
    const notesRoot = path.join(this.vaultRoot, "notes");
    if (!fs.existsSync(notesRoot)) return [];

    const results: AtomicNoteMeta[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          const rel = path.relative(notesRoot, full).replace(/\\/g, "/");
          const id = rel.replace(/\.md$/, "");
          const category = rel.includes("/") ? rel.split("/")[0]! : "general";
          if (categoryFilter && category !== categoryFilter) continue;

          const raw = fs.readFileSync(full, "utf8");
          const { meta } = parseFrontmatter(raw);
          results.push({
            id,
            title: String(meta.title ?? path.basename(id)),
            category,
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            summary: String(meta.summary ?? ""),
            filePath: full,
          });
        }
      }
    };

    walk(notesRoot);
    return results.sort((a, b) => a.id.localeCompare(b.id));
  }

  searchAtomicNotes(query: string, categoryFilter?: string): AtomicNoteMeta[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1);
    const all = this.listAtomicNotes(categoryFilter);
    if (terms.length === 0) return all;

    return all
      .map((note) => {
        const haystack = `${note.id} ${note.title} ${note.category} ${note.tags.join(" ")} ${note.summary}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (haystack.includes(term)) score += 1;
        }
        return { note, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.note);
  }

  readAtomicNote(noteId: string): AtomicNote {
    const normalized = noteId.replace(/\.md$/, "").replace(/^\/+/, "");
    const notesRoot = path.join(this.vaultRoot, "notes");
    const fullPath = path.resolve(notesRoot, `${normalized}.md`);

    // Prevent path traversal outside vault/notes
    if (!fullPath.startsWith(path.resolve(notesRoot) + path.sep)) {
      throw new Error(`Invalid atomic note path: ${noteId}`);
    }
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Atomic note not found: ${normalized}`);
    }

    const raw = fs.readFileSync(fullPath, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    const category = normalized.includes("/") ? normalized.split("/")[0]! : "general";

    return {
      id: normalized,
      title: String(meta.title ?? path.basename(normalized)),
      category,
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      summary: String(meta.summary ?? ""),
      filePath: fullPath,
      content: body.trim(),
    };
  }
}
