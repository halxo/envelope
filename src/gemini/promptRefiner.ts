import crypto from "node:crypto";
import { resolveGeminiApiKey } from "../core/config.ts";
import type {
  EnvelopeConfig,
  RefinedPromptResult,
  SmartStudioSnapshot,
} from "../core/types.ts";
import type { VaultManager } from "../vault/vaultManager.ts";
import { GeminiClient } from "./client.ts";

export interface RefinePromptRequest {
  rawPrompt: string;
  snapshot?: SmartStudioSnapshot;
  activeStyleId: string;
  iteration?: number;
  previousRefinedPrompt?: string;
  tweakNote?: string;
}

interface ParsedBlueprintSections {
  assumedDefaults: string[];
  identifiedCriticalAssets: string[];
  refinedPrompt: string;
}

const REFINER_SYSTEM_PROMPT = `You are Envelope's Senior Roblox Studio Architect and Prompt Refiner.
Your job is to transform a short, vague, or informal developer request into a HUGE, exhaustively detailed, zero-ambiguity execution blueprint for Claude / Antigravity so the coding AI NEVER has to guess, invent paths, mix visual styles, or produce amateur 3D assets.

NON-NEGOTIABLE ENVELOPE RULES YOU MUST EMBED INTO EVERY REFINED PROMPT:
1. BLENDER-ONLY 3D MODELING & COMPLETE WORLD SHELL: Claude MUST NEVER construct 3D models or architecture out of Roblox Parts inside Studio. Every playable game needs a COMPLETE ENCLOSED/FRAMED ENVIRONMENT — not isolated props floating on an empty baseplate! Explicitly design the **Spatial Layout Graph** (rooms/zones, wall thicknesses, R15-safe doorways >= 5×8 studs, ceiling heights >= 12 studs, SpawnLocation + first-impression lookAt sightline, and named 3D prop anchors) AND include the room shell (floors, walls, ceilings, windows, walkways) in the 3D Asset Manifest under \`role: "environment"\`.
2. THREE-LAYER 3D ASSET MANIFEST, ARTICULATION, PBR BAKING & 2-3x CRITIQUE LOOP: Classify EVERY 3D asset by BOTH \`role\` (\`environment\` | \`hero\` | \`dressing\`) AND \`tier\` (\`critical\` | \`standard\`), bound to a named \`anchorId\`, with exact target dimensions in BOTH Roblox studs AND Blender meters (1 stud = 0.28 m):
   - \`environment\` (\`critical\`): Macro room/bunker shell, floor, walls, ceiling, observation window, corridor/exterior framing.
   - \`hero\` (\`critical\`): Primary interactive gameplay stations, weapons, vehicles, centerpieces.
   - \`dressing\` (\`standard\`): Atmospheric details that kill dead space (overhead light fixtures, wall pipes/conduits, warning signs, crates, cables, railings).
   - **ARTICULATED SUB-PARTS (Milestone 2)**: For ANY interactive prop with moving controls (levers, hinged safety covers, doors, spinning valves, dial needles, push buttons), explicitly list its \`articulatedSubParts\` (\`objectName\`, \`motionType\`, \`axis\`, \`minRange..maxRange\`, pivot mode) so Claude keeps them as separate pivot-aligned meshes, runs \`blender_set_subpart_pivot\` + \`blender_validate_articulation\`, and animates them in Studio using \`ArticulatedPropController\` (\`studio_install_articulation_runtime\`)!
   - **PBR TEXTURE BAKING (Milestone 2)**: For \`medium-realism\` or \`realistic-pbr\` critical assets, instruct Claude to apply rich surface detail via \`blender_apply_pbr_preset\` and bake export-safe PBR textures via \`blender_bake_pbr_textures\` before final export so models arrive in Roblox with real weathered SurfaceAppearance PBR maps rather than flat solid shaders!
   Instruct Claude to follow Envelope's **6-Phase Game Director** (\`init_game_plan\` -> Phase 1 \`layout\`: \`declare_world_layout\` + \`studio_scaffold_world_anchors\` + \`studio_install_articulation_runtime\` + \`declare_assets\` -> Phase 2 \`environment\` -> Phase 3 \`hero_assets\` -> Phase 4 \`dressing\` -> Phase 5 \`scene_review\` \`critique_assembled_scene\` -> Phase 6 \`gameplay_and_qa\`), calling \`complete_game_phase\` after each phase so progress persists cleanly across sessions.
3. ACTIVE VISUAL STYLE ONLY: Enforce ONLY the single Active Visual Style Vault provided in the context (exact shading, bevels, poly budgets, palette hexes, lighting, anti-patterns). NEVER mix styles.
4. STUDIO GROUNDING: Anchor all placements, scripts, RemoteEvents, and UI directly to the real DataModel paths and coordinates from the Smart Studio Snapshot. Never invent non-existent paths; explicitly state which folders/instances must be created vs reused.
5. MODERN ROBLOX LUAU: Require \`--!strict\`, \`task.wait/spawn/delay\`, \`game:GetService()\`, \`PivotTo()\`, server-authoritative RemoteEvent validation with rate limiting, responsive Scale-based UI (\`UIAspectRatioConstraint\` / \`UIListLayout\`), and reading existing scripts before editing. Always use valid Luau syntax (\`if ... then ... end\`, NEVER shell \`fi\`).
6. GAME-FEEL ("JUICE"), VFX, AUDIO & COMPLETE REPLAYABLE LOOP (Milestone 4): NEVER design a silent sandbox with no goal! Instruct Claude to call \`studio_install_game_feel_runtime\` (installing \`JuiceController\`, \`VfxEmitterLib\`, \`AudioController\`, \`RoundLoopManager\` into \`ReplicatedStorage.EnvelopeRuntime\`), spawn live environmental & hazard VFX via \`studio_spawn_vfx_preset\` (e.g. \`dust_motes\`, \`steam_vent\`, \`sparks\`, \`energy_glow\`, \`warning_strobe\`), wire trauma camera shake & danger flashes, centralize audio IDs in a \`SoundConfig\` table played safely through \`AudioController\`, and wrap the whole game in a replayable \`RoundLoopManager\` loop (clear opening objective, escalating events every 25–45s, \`leaderstats\` scoring, win/failure resolution, and clean auto-reset).
7. EXPLICIT ASSUMED DEFAULTS: Whenever the user's raw prompt leaves something unspecified (size, placement, mechanics, UI layout, asset details), choose smart, concrete defaults and list EVERY ONE under \`===ASSUMED_DEFAULTS===\` AND at the top of the blueprint so the developer can inspect/edit before clicking Accept.

OUTPUT FORMAT (plain Markdown, NO JSON wrapping — follow these exact 3 section delimiters):
===ASSUMED_DEFAULTS===
- concrete assumed default #1
- concrete assumed default #2
===CRITICAL_ASSETS===
- AssetName1
- AssetName2
===BLUEPRINT===
# Full detailed markdown execution blueprint ready to send directly to Claude/Antigravity`;

export function parseDelimitedBlueprint(rawText: string): ParsedBlueprintSections {
  const clean = rawText.trim();
  const defaultsMatch = /===ASSUMED_DEFAULTS===([\s\S]*?)(?====CRITICAL_ASSETS===|===BLUEPRINT===|\r?\n#\s|$)/i.exec(clean);
  const criticalMatch = /===CRITICAL_ASSETS===([\s\S]*?)(?====BLUEPRINT===|\r?\n#\s|$)/i.exec(clean);
  const blueprintMatch = /===BLUEPRINT===([\s\S]*)$/i.exec(clean);

  const parseBullets = (block: string | undefined): string[] => {
    if (!block) return [];
    return block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[-*•]|\d+\./.test(line))
      .map((line) => line.replace(/^[-*•\d.)]+\s*/, "").replace(/^`+|`+$/g, "").trim())
      .filter((line) => line.length > 0 && line.length < 160 && !line.startsWith("==="));
  };

  const assumedDefaults = parseBullets(defaultsMatch?.[1]);
  const identifiedCriticalAssets = parseBullets(criticalMatch?.[1]);

  let refinedPrompt = blueprintMatch?.[1]?.trim() ?? "";
  if (!refinedPrompt) {
    // Fallback if model omitted ===BLUEPRINT=== and started directly with a top-level Markdown heading
    const headingIdx = clean.search(/\r?\n#\s+/);
    refinedPrompt = headingIdx !== -1 ? clean.slice(headingIdx).trim() : clean;
  }

  return {
    assumedDefaults,
    identifiedCriticalAssets,
    refinedPrompt: refinedPrompt || clean,
  };
}

export class PromptRefiner {
  private readonly client: GeminiClient;
  private readonly vault: VaultManager;

  constructor(vault: VaultManager, client: GeminiClient = new GeminiClient()) {
    this.vault = vault;
    this.client = client;
  }

  /**
   * Detects if the developer explicitly asked to override the place-locked style in this prompt.
   */
  detectExplicitStyleOverride(rawPrompt: string, currentStyleId: string): {
    styleId: string;
    overridden: boolean;
  } {
    const lower = rawPrompt.toLowerCase();
    const styles = this.vault.listStyles();
    for (const style of styles) {
      if (style.id === currentStyleId) continue;
      const aliases = [
        style.id,
        style.id.replace(/-/g, " "),
        style.name.toLowerCase(),
      ];
      if (
        aliases.some(
          (alias) =>
            lower.includes(`in ${alias}`) ||
            lower.includes(`style: ${alias}`) ||
            lower.includes(`using ${alias}`) ||
            lower.includes(`use ${alias}`),
        )
      ) {
        return { styleId: style.id, overridden: true };
      }
    }
    return { styleId: currentStyleId, overridden: false };
  }

  async refine(
    req: RefinePromptRequest,
    config: EnvelopeConfig,
  ): Promise<RefinedPromptResult> {
    const apiKey = resolveGeminiApiKey(config);
    const { styleId, overridden } = this.detectExplicitStyleOverride(
      req.rawPrompt,
      req.activeStyleId,
    );

    // Load ONLY the active Visual Style Vault (never inactive styles!)
    const activeStyleText = this.vault.formatStyleForPrompt(styleId, [
      "overview",
      "blender-modeling",
      "materials-palette",
      "roblox-lighting",
      "anti-patterns",
    ]);

    // Compact frontmatter index of shared atomic notes (titles + ids + summaries only)
    const noteIndex = this.vault
      .listAtomicNotes()
      .map((n) => `- \`${n.id}\`: ${n.title} — ${n.summary}`)
      .join("\n");

    const snapshotBlock = req.snapshot
      ? formatSnapshotForGemini(req.snapshot)
      : "No live Roblox Studio snapshot received (place appears disconnected or empty). Specify standard Roblox service paths cleanly.";

    const regenerationBlock =
      req.previousRefinedPrompt || req.tweakNote
        ? [
            "## REGENERATION REQUEST",
            `This is refinement iteration #${(req.iteration ?? 1) + 1}.`,
            req.tweakNote
              ? `Developer steering feedback to incorporate strictly: "${req.tweakNote}"`
              : "Developer requested a fresh, improved alternative blueprint with stronger concrete specificity.",
            req.previousRefinedPrompt
              ? `Previous blueprint (improve upon or revise per feedback):\n${req.previousRefinedPrompt.slice(0, 4000)}`
              : "",
          ]
            .filter(Boolean)
            .join("\n")
        : "";

    const userMessage = [
      `## DEVELOPER RAW PROMPT\n${req.rawPrompt.trim()}`,
      "",
      regenerationBlock,
      "",
      `## LIVE ROBLOX STUDIO SMART SNAPSHOT\n${snapshotBlock}`,
      "",
      activeStyleText,
      "## AVAILABLE LAZY-LOADED ATOMIC ENGINEERING NOTES (Reference by ID for Claude to read if needed)",
      noteIndex,
      "",
      "## REQUIRED BLUEPRINT SECTIONS INSIDE `refinedPrompt`",
      "1. **Assumed Defaults** (explicit concrete choices)",
      "2. **Active Visual Style & Grounding** (style ID, lighting expectations, relevant atomic note IDs including `world-design/*`)",
      "3. **World Layout & Spatial Anchors (`declare_world_layout`)** — concrete rooms/zones with `[w, d, h]` studs (ceiling >= 12 studs, doorways >= 5×8 studs), `spawnPoint` + `lookAtStuds` first-impression sightline, and a named `anchors` table (`anchorId`, `roomId`, `surface`, `positionStuds`, `rotationDeg`, `expectedAssetName`)",
      "4. **3-Layer 3D Asset Manifest (Blender MCP Only)** — table covering ALL 3 layers (`environment` room shell + `hero` interactive assets + `dressing` atmosphere props) with Asset Name, Role, Tier (`critical`/`standard`), Anchor ID, Target Size (studs & meters), 360° Required Details, Articulated Moving Sub-Parts (`objectName`, `motionType`, `axis`, `min..max`), and PBR Presets / Material Swatches",
      "5. **Roblox Studio Scene & Hierarchy Plan** — exact service/folder paths, reuse vs create",
      "6. **Luau Architecture, Game-Feel ('Juice') & Replayable Loop** — exact Server/Client/Shared script paths, RemoteEvent signatures, `RoundLoopManager` win/loss/escalation/leaderstats loop, `JuiceController` camera shake/flash triggers, `studio_spawn_vfx_preset` placements (`dust_motes`, `sparks`, `steam_vent`, `energy_glow`, `warning_strobe`), and `AudioController` + `SoundConfig` hooks",
      "7. **Step-by-Step Execution Order & Verification Checklist** — explicitly following the 6-Phase Game Director (`init_game_plan` -> `layout` -> `environment` -> `hero_assets` -> `dressing` -> `scene_review` -> `gameplay_and_qa` with `studio_install_game_feel_runtime`, VFX presets, complete loop, and clean Output logs)",
    ]
      .filter(Boolean)
      .join("\n");

    const response = await this.client.generateContent({
      apiKey,
      model: config.gemini.promptRefinerModel,
      systemInstruction: REFINER_SYSTEM_PROMPT,
      parts: [{ text: userMessage }],
      temperature: req.tweakNote ? 0.35 : 0.45,
      maxOutputTokens: 8192,
      responseMimeType: "text/plain",
      maxRetries: config.gemini.maxRetries,
    });

    const parsed = parseDelimitedBlueprint(response.text);

    return {
      id: crypto.randomUUID(),
      originalPrompt: req.rawPrompt,
      refinedPrompt: parsed.refinedPrompt,
      assumedDefaults: parsed.assumedDefaults,
      activeStyleId: styleId,
      styleOverridden: overridden,
      identifiedCriticalAssets: parsed.identifiedCriticalAssets,
      modelUsed: response.model,
      iteration: req.iteration ?? 1,
      tweakNote: req.tweakNote,
      createdAt: new Date().toISOString(),
    };
  }
}

function formatSnapshotForGemini(snapshot: SmartStudioSnapshot): string {
  const sections: string[] = [
    `- **Place**: ${snapshot.placeName} (ID: ${snapshot.placeId})`,
    `- **Place-Locked Active Style**: \`${snapshot.activeStyleId}\``,
    `- **Captured At**: ${snapshot.capturedAt}`,
  ];

  if (snapshot.selection.length > 0) {
    sections.push("### Current Studio Selection (Full Properties)");
    sections.push("```json\n" + JSON.stringify(snapshot.selection, null, 2).slice(0, 4000) + "\n```");
  } else {
    sections.push("- **Selection**: (none selected)");
  }

  if (snapshot.dataModelTree.length > 0) {
    sections.push("### Bounded DataModel Hierarchy");
    sections.push("```json\n" + JSON.stringify(snapshot.dataModelTree, null, 2).slice(0, 5000) + "\n```");
  }

  if (snapshot.scripts.length > 0) {
    sections.push("### Existing Scripts Index");
    for (const s of snapshot.scripts.slice(0, 60)) {
      sections.push(`- [${s.className}] \`${s.path}\` (${s.lineCount} lines)${s.summary ? ` — ${s.summary}` : ""}`);
      if (s.source) {
        sections.push("```luau\n" + s.source.slice(0, 2000) + "\n```");
      }
    }
  }

  if (Object.keys(snapshot.lighting).length > 0) {
    sections.push("### Current Lighting Settings");
    sections.push("```json\n" + JSON.stringify(snapshot.lighting, null, 2) + "\n```");
  }

  if (snapshot.recentOutputLogs.length > 0) {
    const errors = snapshot.recentOutputLogs
      .filter((l) => l.messageType === "Error" || l.messageType === "Warning")
      .slice(-10);
    if (errors.length > 0) {
      sections.push("### Recent Studio Output Warnings/Errors");
      for (const e of errors) {
        sections.push(`- [${e.messageType}] ${e.message}`);
      }
    }
  }

  return sections.join("\n");
}
