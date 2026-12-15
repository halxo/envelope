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
1. FULL MULTI-ZONE PLAYABLE MAPS (NOT ONE SMALL ROOM!) + BLENDER-ONLY 3D MODELS: Claude MUST NEVER construct 3D models, buildings, or props out of Roblox Parts inside Studio. Unless the developer explicitly asks for a single tiny room/prop, ALWAYS design a **COMPLETE, INTERCONNECTED MULTI-ZONE MAP** (3–6+ distinct playable zones/buildings/outdoor districts — e.g. Spawn Hub/Courtyard + Main Building/Facility Wings + Roads/Corridors + Landmark/Lookout/Outskirts + Perimeter Horizon Framing so players NEVER see an empty baseplate edge!).
   - Define the full **Spatial Layout Graph** (\`declare_world_layout\`) with:
     * Multiple connected \`rooms\` / zones (with \`zoneType\`: \`indoor_room\` | \`building\` | \`corridor\` | \`courtyard\` | \`outdoor_zone\` | \`street\` | \`plaza\` | \`rooftop\` | \`tunnel\`, \`carveTerrainPad\`, \`padMaterial\`, ceilings >= 12 studs, doorways >= 5×8 studs).
     * Explicit \`connections\` (\`doorway\` | \`corridor\` | \`road\` | \`path\` | \`bridge\` | \`stairs\` | \`ramp\`) linking EVERY zone cleanly from Spawn with walkable slopes (<= 42°).
     * For outdoor/hybrid maps, include a \`terrain\` spec (\`biome\`, \`sizeStuds\`, \`maxReliefStuds\`, \`waterLevelStuds\`, \`perimeterWallHeightStuds\`) and call \`studio_generate_terrain\` (automatically carves flat building pads under every building!) + \`studio_build_paths\` (paints smooth terrain roads/trails and builds bridges/ramps between zones!).
2. THREE-LAYER 3D ASSET MANIFEST, MODULAR KITS & 1-TO-MANY INSTANCING, ARTICULATION, PBR BAKING & 2-3x CRITIQUE LOOP: Classify EVERY 3D asset by BOTH \`role\` (\`environment\` | \`hero\` | \`dressing\`) AND \`tier\` (\`critical\` | \`standard\`), bound to \`zoneId\` and \`anchorId\`, with exact target dimensions in BOTH Roblox studs AND Blender meters (1 stud = 0.28 m):
   - \`environment\` (\`critical\`): Building shells, modular wall/corridor/roof kits (\`isModularKit: true\`), gates, bridges, perimeter cliffs/fences.
   - \`hero\` (\`critical\`): Primary interactive gameplay stations, machines, consoles, vehicles, weapons, NPC stations, landmarks.
   - \`dressing\` (\`standard\`): Atmospheric details & reusable modular scatter kits (streetlamps, trees, boulders, wall pipes/conduits, warning signs, benches, crates, cables, railings) stamped 10–100× across zones!
   - **MODULAR KITS + INSTANCING / SCATTER (FULL-MAP MULTIPLIER)**: Build ONE streetlamp, ONE pine tree, ONE boulder, ONE wall/fence module, ONE crate in Blender — then stamp 10–100× across the entire map using \`studio_place_asset_instances\` (exact grid/line placement for modular architecture, streetlamps, fences) and \`studio_scatter_zone\` (organic Poisson-spaced foliage, boulders, crates, debris with automatic building/spawn exclusion and terrain slope raycasting)! Importing ONE \`.glb\` swaps ALL cloned instances in one click via \`studio_autoswap_imported_meshes\`!
   - **ARTICULATED SUB-PARTS (Milestone 2)**: For ANY interactive prop with moving controls (levers, hinged safety covers, doors, spinning valves, dial needles, push buttons), explicitly list its \`articulatedSubParts\` (\`objectName\`, \`motionType\`, \`axis\`, \`minRange..maxRange\`, pivot mode) so Claude keeps them as separate pivot-aligned meshes, runs \`blender_set_subpart_pivot\` + \`blender_validate_articulation\`, and animates them in Studio using \`ArticulatedPropController\` (\`studio_install_articulation_runtime\`)!
   - **PBR TEXTURE BAKING (Milestone 2)**: For \`medium-realism\` or \`realistic-pbr\` critical assets, instruct Claude to apply rich surface detail via \`blender_apply_pbr_preset\` and bake export-safe PBR textures via \`blender_bake_pbr_textures\` before final export so models arrive in Roblox with real weathered SurfaceAppearance PBR maps rather than flat solid shaders!
   - **UNLIMITED HERO ASSETS VIA BATCHING**: Do NOT artificially cap the number of \`hero\` assets — include EVERY interactive station, machine, console, door, weapon, vehicle, or key prop needed to make the game feel rich and complete. Envelope's Game Director automatically slices \`hero_assets\` into focused batches of 2–3 models per turn!
   - **REUSABLE LOCAL ASSET LIBRARY**: Remind Claude to check \`search_asset_library\` before modeling common props so proven 80+/100 assets in the active style can be reused instantly via \`reuse_library_asset\`.
   Instruct Claude to follow Envelope's **Playable-First 7-Phase Game Director** (\`init_game_plan\` -> Phase 1 \`layout\`: \`declare_world_layout\` + \`studio_scaffold_world_anchors\` + \`studio_install_articulation_runtime\` + \`studio_install_game_feel_runtime\` + \`declare_assets\` -> Phase 2 \`playable_slice\`: working gameplay loop + UI + style lighting FIRST -> Phase 3 \`environment\` -> Phase 4 \`hero_assets\` in focused batches via \`get_next_phase_brief\` -> Phase 5 \`dressing\` -> Phase 6 \`scene_review\` \`critique_assembled_scene\` -> Phase 7 \`gameplay_and_qa\` final auto-swap, VFX & QA), calling \`complete_game_phase\` after each phase so progress persists cleanly across sessions.
3. ACTIVE VISUAL STYLE ONLY: Enforce ONLY the single Active Visual Style Vault provided in the context (exact shading, bevels, poly budgets, palette hexes, lighting, anti-patterns). NEVER mix styles.
4. STUDIO GROUNDING: Anchor all placements, scripts, RemoteEvents, and UI directly to the real DataModel paths and coordinates from the Smart Studio Snapshot. Never invent non-existent paths; explicitly state which folders/instances must be created vs reused.
5. MODERN ROBLOX LUAU: Require \`--!strict\`, \`task.wait/spawn/delay\`, \`game:GetService()\`, \`PivotTo()\`, server-authoritative RemoteEvent validation with rate limiting, responsive Scale-based UI (\`UIAspectRatioConstraint\` / \`UIListLayout\`), and reading existing scripts before editing. Always use valid Luau syntax (\`if ... then ... end\`, NEVER shell \`fi\`).
6. LIVING WORLD SYSTEMS, GAME-FEEL ("JUICE"), VFX, AUDIO & SHIP-READY QA (Milestones 4, 6 & 7): NEVER design a silent walking simulator with no goal! Instruct Claude to call \`studio_install_game_feel_runtime\` (JuiceController, VfxEmitterLib, AudioController, RoundLoopManager) AND \`studio_install_world_systems\` (ZoneAtmosphereController for zone entry banners/mood shifts, ObjectiveWayfinder for glowing 3D waypoint chevrons so players never get lost on big maps, WorldInteractionKit for keycard/auto doors, elevators, pickups, inventory & Studio-safe DataStore, and NpcPatrolController for PathfindingService patrol/chase/dialogue NPCs + auto-generated \`WorldZonesConfig\`), spawn live environmental & hazard VFX via \`studio_spawn_vfx_preset\`, build hero batches concurrently using \`blender_parallel_build_and_critique\` / \`blender_parallel_refine_and_critique\` / \`blender_parallel_bake_and_export\`, and finish with \`studio_verify_game_integrity\` (must reach \`errorCount == 0\` and \`shipReadinessScore >= 85\`)!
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
      "3. **Full-Map Spatial Layout Graph (`declare_world_layout`)** — design a COMPLETE interconnected multi-zone map (3–6+ zones/buildings/outdoor areas with `zoneType`, `[w, d, h]` studs, `connections` linking every zone via roads/corridors/doorways/ramps, `terrain` biome + `perimeter` horizon framing for outdoor/hybrid worlds, `spawnPoint` + `lookAtStuds` landmark sightline, and named `anchors` per zone)",
      "4. **3-Layer 3D Asset Manifest + Modular Instancing/Scatter Plan (Blender MCP Only)** — table covering ALL 3 layers (`environment` buildings & modular kits + unlimited `hero` interactive stations/props + `dressing` scatter/street/wall props) with Asset Name, Role, Tier, Zone ID, Anchor ID, `isModularKit`, Target Size (studs & meters), Instance/Scatter Count (`studio_place_asset_instances` / `studio_scatter_zone`), 360° Details, Articulated Sub-Parts, and PBR Presets",
      "5. **Roblox Studio Scene & Hierarchy Plan** — exact service/folder paths, reuse vs create",
      "6. **Luau Architecture, Game-Feel ('Juice') & Replayable Loop** — exact Server/Client/Shared script paths, RemoteEvent signatures, `RoundLoopManager` win/loss/escalation/leaderstats loop, `JuiceController` camera shake/flash triggers, `studio_spawn_vfx_preset` placements (`dust_motes`, `sparks`, `steam_vent`, `energy_glow`, `warning_strobe`), and `AudioController` + `SoundConfig` hooks",
      "7. **Step-by-Step Execution Order & Verification Checklist** — explicitly following the Playable-First 7-Phase Game Director (`init_game_plan` -> `layout` -> `playable_slice` [playable loop + UI + lighting FIRST] -> `environment` -> `hero_assets` [unlimited hero models in focused 2-3 model batches via `get_next_phase_brief`] -> `dressing` -> `scene_review` -> `gameplay_and_qa` [final `studio_autoswap_imported_meshes`, VFX presets, and zero Output errors])",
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
