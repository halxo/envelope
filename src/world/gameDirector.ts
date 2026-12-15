import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type {
  GameBuildOrder,
  GamePhaseId,
  GamePhaseSpec,
  GamePlan,
  SceneCritiquePassRecord,
  SpatialLayoutGraph,
  TrackedAsset,
} from "../core/types.ts";

export interface InitGamePlanInput {
  title: string;
  originalPrompt: string;
  refinedBlueprint?: string;
  styleId?: string;
  placeId?: string;
  buildOrder?: GameBuildOrder;
  heroBatchSize?: number;
}

export interface LiveWorldState {
  layout: SpatialLayoutGraph | null;
  assets: TrackedAsset[];
  scenePasses: SceneCritiquePassRecord[];
}

export interface HeroBatchProgress {
  total: number;
  completed: number;
  remaining: number;
  batchSize: number;
  currentBatch: number;
  totalBatches: number;
}

export interface ZoneProgressSummary {
  zoneId: string;
  name: string;
  zoneType: string;
  totalAssets: number;
  exportedAssets: number;
}

export interface LiveGameProgress {
  planId: string;
  title: string;
  buildOrder: GameBuildOrder;
  currentPhaseId: GamePhaseId | "done";
  completedPhases: number;
  totalPhases: number;
  layoutDeclared: boolean;
  worldName?: string;
  mapScale?: string;
  zoneCount: number;
  zones: ZoneProgressSummary[];
  assetsByRole: {
    environment: { total: number; ready: number; exported: number };
    hero: { total: number; ready: number; exported: number };
    dressing: { total: number; ready: number; exported: number };
  };
  heroBatching: HeroBatchProgress;
  sceneCritiqueCount: number;
  latestSceneScore?: number;
  latestSceneVerdict?: string;
}

export interface PhaseBatchInfo {
  role: "environment" | "hero" | "dressing";
  batchIndex: number;
  totalBatches: number;
  batchSize: number;
  totalAssetsInRole: number;
  completedInRole: number;
  remainingInRole: number;
  targetedAssetIds: string[];
  hasMoreBatchesAfterThis: boolean;
}

const DEFAULT_HERO_BATCH_SIZE = 3;
const DEFAULT_DRESSING_BATCH_SIZE = 4;

function getPhaseOrder(buildOrder: GameBuildOrder): GamePhaseId[] {
  if (buildOrder === "art-first") {
    return [
      "layout",
      "environment",
      "hero_assets",
      "dressing",
      "scene_review",
      "gameplay_and_qa",
    ];
  }
  return [
    "layout",
    "playable_slice",
    "environment",
    "hero_assets",
    "dressing",
    "scene_review",
    "gameplay_and_qa",
  ];
}

function createPhasesForOrder(now: string, buildOrder: GameBuildOrder): GamePhaseSpec[] {
  const byId: Record<GamePhaseId, Omit<GamePhaseSpec, "title">> = {
    layout: {
      id: "layout",
      goal: "Declare R15-validated rooms, sightlines, and prop anchors via declare_world_layout, scaffold Studio SpawnLocation/anchors, install ArticulatedPropController + Game-Feel runtimes, check search_asset_library for reusable approved models, and declare ALL 3 asset layers (unlimited hero models supported via automatic batching).",
      status: "in_progress",
      checklist: [
        "Call declare_world_layout with MULTIPLE interconnected zones/buildings/outdoor districts, zone connections, terrain/perimeter framing, and anchors",
        "Call studio_scaffold_world_anchors, studio_generate_terrain (if outdoor/hybrid), studio_build_paths (linking all zones), studio_install_articulation_runtime, studio_install_game_feel_runtime & studio_install_world_systems",
        "Check search_asset_library for matching approved style models you can reuse instantly",
        "Call declare_assets across environment (including modular architectural kits), hero (as many as the game needs!), and dressing (scatter trees/rocks/lights/clutter) bound to zoneId/anchorIds",
      ],
      startedAt: now,
    },
    playable_slice: {
      id: "playable_slice",
      goal: "Get a complete, playable vertical slice running in Roblox Studio FIRST before heavy 3D modeling: apply style lighting, wire Server/Client/Shared --!strict Luau gameplay + RoundLoopManager + HUD + JuiceController to declared anchor names so real 3D models hot-swap seamlessly as each Blender batch finishes.",
      status: "pending",
      checklist: [
        "Call studio_apply_style_lighting for the active Visual Style Vault",
        "Reuse any matching library assets via reuse_library_asset (instant staged .glb + Studio anchor)",
        "Create RemoteEvents, Shared config/SoundConfig, Server simulation + RoundLoopManager, and Client HUD + JuiceController bound to anchor/asset names",
        "Verify studio_get_output_logs has zero syntax or runtime errors — game is now playable early!",
      ],
    },
    environment: {
      id: "environment",
      goal: "Build the enclosed room/bunker shell (floors, walls, ceilings, windows/doorways) in Blender, apply multi-material-safe PBR presets, complete 2-3x Gemini critiques, bake PBR maps, and export.",
      status: "pending",
      checklist: [
        "Use blender_reset_workspace between separate environment modules to keep Blender RAM clean",
        "Build all role='environment' sub-meshes (<=9,500 tris each for enterable collision)",
        "Run 2-3x critique_critical_asset passes until approved (auto-snapshots .blend per pass)",
        "Enhance PBR (upgradeAllMaterialSlots/targetMaterialName) & bake if needed, then export_asset_to_roblox",
      ],
    },
    hero_assets: {
      id: "hero_assets",
      goal: "Build ALL critical interactive hero assets in focused batches (2-3 models per turn, unlimited total hero models!). Keep moving sub-parts separate with validated pivots, pass 2-3x Gemini critiques per hero model with per-pass .blend snapshots, bake PBR safely, export via anchorIds, and repeat batches until every hero asset is exported.",
      status: "pending",
      checklist: [
        "Work strictly on the CURRENT BATCH of hero models listed below — use blender_parallel_build_and_critique / blender_parallel_refine_and_critique / blender_parallel_bake_and_export to process the whole 2-3 model batch concurrently in headless Blender workers!",
        "Call blender_reset_workspace before starting each new hero model so Blender stays clean",
        "Keep moving sub-parts separate and run blender_set_subpart_pivot + blender_validate_articulation",
        "Pass 2-3x critique_critical_asset (auto-rollback guards against visual regressions), bake PBR safely, and export_asset_to_roblox via anchorId",
      ],
    },
    dressing: {
      id: "dressing",
      goal: "Build (or reuse from search_asset_library) overhead lighting fixtures, wall conduits/pipes, warning signs, crates, and corner clutter so zero bare dead walls remain.",
      status: "pending",
      checklist: [
        "Reuse matching approved props via reuse_library_asset or model new role='dressing' & modular kit props in Blender",
        "Stamp modular kits across streets/corridors/buildings via studio_place_asset_instances (1 model -> 20+ instances!)",
        "Populate outdoor zones & courtyards organically via studio_scatter_zone (trees, boulders, crates, lights with auto building exclusions)",
      ],
    },
    scene_review: {
      id: "scene_review",
      goal: "Assemble environment + hero + dressing layers in Blender at exact layout meter coordinates and pass Gemini's 4-angle whole-scene critique (with 5.5-stud R15 scale dummy).",
      status: "pending",
      checklist: [
        "For multi-zone maps, assemble each key zone cleanly via blender_assemble_zone_scene(zoneId=...) instead of cramming the whole world into one file",
        "Run critique_assembled_scene (player_eye, 3/4, opposite_corner, top_floorplan) and resolve enclosure, scale, sightline, grounding, or dead-space flaws",
        "Run studio_audit_map to verify zero floating objects, solid spawn ground, and healthy prop density across every zone",
      ],
    },
    gameplay_and_qa: {
      id: "gameplay_and_qa",
      goal: buildOrder === "playable-first"
        ? "Finalize the shipped game: run studio_autoswap_imported_meshes to snap all real 3D models into place, bind ArticulatedPropController sub-parts and live studio_spawn_vfx_preset emitters onto the real meshes, polish Audio/Juice/HUD, and verify zero Studio Output errors."
        : "Apply style lighting, install Game-Feel runtime (JuiceController, VfxEmitterLib, AudioController, RoundLoopManager), spawn live VFX presets, author --!strict Server/Client/Shared Luau + replayable round loop & HUD, and verify zero Studio Output errors.",
      status: "pending",
      checklist: buildOrder === "playable-first"
        ? [
            "Run studio_autoswap_imported_meshes once locally staged .glb files are imported into Studio",
            "Place atmospheric & hazard VFX via studio_spawn_vfx_preset (dust_motes, steam_vent, energy_glow, warning_strobe, etc.)",
            "Verify ArticulatedPropController, ZoneAtmosphereController, ObjectiveWayfinder & WorldInteractionKit bindings match real imported sub-part/anchor names",
            "Run studio_verify_game_integrity until errorCount == 0 and shipReadinessScore >= 85 (self-heal any compile errors, missing WaitForChild refs, or floating props!)",
          ]
        : [
            "Call studio_apply_style_lighting & studio_install_game_feel_runtime",
            "Place atmospheric & hazard VFX via studio_spawn_vfx_preset (dust_motes, steam_vent, energy_glow, warning_strobe, etc.)",
            "Create RemoteEvents, Shared config/SoundConfig, Server RoundLoopManager + simulation, Client HUD + JuiceController + ArticulatedPropController bindings",
            "Verify studio_get_output_logs shows zero syntax or runtime errors",
          ],
    },
  };

  const titleLabels: Record<GamePhaseId, string> = {
    layout: "World Layout, Anchors & Asset Manifest",
    playable_slice: "Playable-First Vertical Slice (Core Loop + UI)",
    environment: "Macro Environment Shell (Blender)",
    hero_assets: "Hero Interactive Assets (Unlimited Batched Queue)",
    dressing: "Atmospheric Dressing Props",
    scene_review: "Whole-Scene Assembly & Level Critique",
    gameplay_and_qa:
      buildOrder === "playable-first"
        ? "Final Auto-Swap, VFX/Audio Polish & QA"
        : "Gameplay, Game-Feel (VFX/Audio/Loops) & QA",
  };

  const order = getPhaseOrder(buildOrder);
  return order.map((id, idx) => ({
    ...byId[id],
    title: `${idx + 1}. ${titleLabels[id]}`,
  }));
}

export class GameDirector {
  private readonly filePath: string;
  private plan: GamePlan | null = null;

  constructor(filePath: string = path.join(STATE_DIR, "game-plan.json")) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) {
      this.plan = null;
      return;
    }
    try {
      this.plan = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as GamePlan;
    } catch {
      this.plan = null;
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.plan, null, 2)}\n`, "utf8");
  }

  getPlan(): GamePlan | null {
    this.load();
    return this.plan;
  }

  clearPlan(): void {
    this.plan = null;
    if (fs.existsSync(this.filePath)) {
      fs.rmSync(this.filePath, { force: true });
    }
  }

  initPlan(input: InitGamePlanInput, defaultStyleId: string, defaultPlaceId: string): GamePlan {
    const now = new Date().toISOString();
    const title =
      input.title.trim() ||
      input.originalPrompt.trim().slice(0, 60) ||
      "Untitled Roblox Game";
    const buildOrder: GameBuildOrder =
      input.buildOrder === "art-first" ? "art-first" : "playable-first";
    const heroBatchSize = Math.max(
      1,
      Math.min(10, Math.round(Number(input.heroBatchSize ?? DEFAULT_HERO_BATCH_SIZE) || DEFAULT_HERO_BATCH_SIZE)),
    );

    this.plan = {
      id: `plan-${crypto.randomBytes(3).toString("hex")}`,
      title,
      originalPrompt: input.originalPrompt.trim(),
      refinedBlueprint: (input.refinedBlueprint ?? input.originalPrompt).trim(),
      styleId: input.styleId || defaultStyleId,
      placeId: input.placeId || defaultPlaceId,
      buildOrder,
      heroBatchSize,
      currentPhaseId: "layout",
      phases: createPhasesForOrder(now, buildOrder),
      createdAt: now,
      updatedAt: now,
    };
    this.persist();
    return this.plan;
  }

  computeProgress(state: LiveWorldState): LiveGameProgress | null {
    this.load();
    if (!this.plan) return null;

    const bucket = (role: "environment" | "hero" | "dressing") => {
      const list = state.assets.filter((a) => (a.role ?? "hero") === role);
      const ready = list.filter((a) => a.status === "approved" || a.status === "exported").length;
      const exported = list.filter((a) => a.status === "exported").length;
      return { total: list.length, ready, exported };
    };

    const hero = bucket("hero");
    const batchSize = Math.max(1, this.plan.heroBatchSize ?? DEFAULT_HERO_BATCH_SIZE);
    const totalBatches = Math.max(1, Math.ceil(hero.total / batchSize));
    const remaining = Math.max(0, hero.total - hero.exported);
    const currentBatch =
      remaining === 0
        ? totalBatches
        : Math.min(totalBatches, Math.floor(hero.exported / batchSize) + 1);

    const latestScene = state.scenePasses[0];

    const anchorToZone = new Map<string, string>();
    for (const anchor of state.layout?.anchors ?? []) {
      anchorToZone.set(anchor.id, anchor.roomId);
    }
    const zones: ZoneProgressSummary[] = (state.layout?.rooms ?? []).map((room) => {
      const zoneAssets = state.assets.filter((a) => {
        const z = a.zoneId ?? (a.anchorId ? anchorToZone.get(a.anchorId) : undefined);
        return z === room.id;
      });
      return {
        zoneId: room.id,
        name: room.name,
        zoneType: room.zoneType ?? (state.layout?.settingType === "outdoor" ? "outdoor_zone" : "indoor_room"),
        totalAssets: zoneAssets.length,
        exportedAssets: zoneAssets.filter((a) => a.status === "exported").length,
      };
    });

    return {
      planId: this.plan.id,
      title: this.plan.title,
      buildOrder: this.plan.buildOrder ?? "art-first",
      currentPhaseId: this.plan.currentPhaseId,
      completedPhases: this.plan.phases.filter(
        (p) => p.status === "completed" || p.status === "skipped",
      ).length,
      totalPhases: this.plan.phases.length,
      layoutDeclared: state.layout !== null,
      worldName: state.layout?.worldName,
      mapScale: state.layout?.mapScale,
      zoneCount: state.layout?.rooms.length ?? 0,
      zones,
      assetsByRole: {
        environment: bucket("environment"),
        hero,
        dressing: bucket("dressing"),
      },
      heroBatching: {
        total: hero.total,
        completed: hero.exported,
        remaining,
        batchSize,
        currentBatch,
        totalBatches,
      },
      sceneCritiqueCount: state.scenePasses.length,
      latestSceneScore: latestScene?.score,
      latestSceneVerdict: latestScene?.verdict,
    };
  }

  /**
   * Validates hard prerequisites for finishing a phase, marks it completed (or skipped),
   * and automatically activates the next pending phase in the plan's configured order.
   */
  completePhase(params: {
    phaseId: GamePhaseId;
    notes?: string;
    skip?: boolean;
    state: LiveWorldState;
  }): { ok: boolean; error?: string; plan: GamePlan } {
    this.load();
    if (!this.plan) {
      throw new Error("No active GamePlan. Call init_game_plan first.");
    }

    const phase = this.plan.phases.find((p) => p.id === params.phaseId);
    if (!phase) {
      throw new Error(`Unknown phaseId: ${params.phaseId}`);
    }

    if (!params.skip) {
      const gateError = this.validatePhaseGate(params.phaseId, params.state);
      if (gateError) {
        return { ok: false, error: gateError, plan: this.plan };
      }
    }

    const now = new Date().toISOString();
    phase.status = params.skip ? "skipped" : "completed";
    phase.completedAt = now;
    if (params.notes) phase.notes = params.notes;

    // Advance currentPhaseId to next pending/in_progress phase in this plan's phase sequence
    const nextPhase = this.plan.phases.find(
      (p) => p.status === "pending" || p.status === "in_progress",
    );

    if (nextPhase) {
      nextPhase.status = "in_progress";
      nextPhase.startedAt = nextPhase.startedAt ?? now;
      this.plan.currentPhaseId = nextPhase.id;
    } else {
      this.plan.currentPhaseId = "done";
    }

    this.plan.updatedAt = now;
    this.persist();
    return { ok: true, plan: this.plan };
  }

  private validatePhaseGate(phaseId: GamePhaseId, state: LiveWorldState): string | null {
    if (phaseId === "layout") {
      if (!state.layout) {
        return "PHASE BLOCKED: Cannot complete 'layout' before calling declare_world_layout with a valid Spatial Layout Graph.";
      }
      return null;
    }

    if (phaseId === "environment") {
      const setting = state.layout?.settingType ?? "indoor";
      const envAssets = state.assets.filter((a) => a.role === "environment");
      if (setting !== "outdoor" && envAssets.length === 0) {
        return "PHASE BLOCKED: Indoor/hybrid games must declare and build at least one role='environment' asset (room shell / walls / floor / ceiling) before completing 'environment'.";
      }
      const unfinished = envAssets.filter(
        (a) => a.tier === "critical" && a.status !== "approved" && a.status !== "exported",
      );
      if (unfinished.length > 0) {
        return `PHASE BLOCKED: Critical environment asset(s) not yet approved/exported: ${unfinished.map((a) => `${a.name} (${a.status}, ${a.passes.length}/${a.minPassesRequired} passes)`).join(", ")}.`;
      }
      return null;
    }

    if (phaseId === "hero_assets") {
      const heroCritical = state.assets.filter(
        (a) => (a.role ?? "hero") === "hero" && a.tier === "critical",
      );
      const unfinished = heroCritical.filter(
        (a) => a.status !== "approved" && a.status !== "exported",
      );
      if (unfinished.length > 0) {
        return `PHASE BLOCKED: ${unfinished.length} critical hero asset(s) still need critique/export before completing 'hero_assets': ${unfinished.slice(0, 6).map((a) => `${a.name} (${a.status}, ${a.passes.length}/${a.minPassesRequired} passes)`).join(", ")}${unfinished.length > 6 ? `, +${unfinished.length - 6} more` : ""}. Call get_next_phase_brief to work through the next focused batch.`;
      }
      return null;
    }

    if (phaseId === "scene_review") {
      if (state.scenePasses.length === 0) {
        return "PHASE BLOCKED: Run critique_assembled_scene at least once before completing 'scene_review'.";
      }
      return null;
    }

    return null;
  }

  /**
   * Produces a compact, crash-resumable continuation brief scoped ONLY to the current active phase
   * — and for asset phases (especially unlimited `hero_assets`), slices unfinished assets into
   * focused batches of 2-3 models per turn so huge hero catalogs stay 90+/100 without context rot!
   */
  buildNextPhaseBrief(
    state: LiveWorldState,
    options?: { batchSizeOverride?: number; zoneId?: string },
  ): {
    done: boolean;
    phaseId: GamePhaseId | "done";
    batchInfo?: PhaseBatchInfo;
    brief: string;
  } {
    this.load();
    if (!this.plan) {
      throw new Error("No active GamePlan found. Accept a refined prompt or call init_game_plan first.");
    }

    if (this.plan.currentPhaseId === "done") {
      return {
        done: true,
        phaseId: "done",
        brief: `Game Plan "${this.plan.title}" has completed all ${this.plan.phases.length} phases!`,
      };
    }

    const activePhase = this.plan.phases.find((p) => p.id === this.plan!.currentPhaseId)!;
    const doneAssets = state.assets.filter((a) => a.status === "exported" || a.status === "approved");
    const phaseRole = this.phaseToAssetRole(activePhase.id);

    const anchorToZone = new Map<string, string>();
    for (const anchor of state.layout?.anchors ?? []) {
      anchorToZone.set(anchor.id, anchor.roomId);
    }
    const resolveAssetZone = (a: TrackedAsset): string | undefined =>
      a.zoneId ?? (a.anchorId ? anchorToZone.get(a.anchorId) : undefined);

    let batchInfo: PhaseBatchInfo | undefined;
    let currentTargets: TrackedAsset[] = [];
    let deferredTargets: TrackedAsset[] = [];

    if (phaseRole) {
      const allInRole = state.assets.filter((a) => {
        if ((a.role ?? "hero") !== phaseRole) return false;
        if (options?.zoneId) {
          return resolveAssetZone(a) === options.zoneId;
        }
        return true;
      });
      const remaining = allInRole.filter((a) => a.status !== "exported");
      const completedCount = allInRole.length - remaining.length;
      const defaultSize =
        phaseRole === "dressing"
          ? DEFAULT_DRESSING_BATCH_SIZE
          : (this.plan.heroBatchSize ?? DEFAULT_HERO_BATCH_SIZE);
      const batchSize = Math.max(
        1,
        Math.min(10, Math.round(options?.batchSizeOverride ?? defaultSize)),
      );

      // Prioritize in-progress assets first, then group coherently by zone order so the AI finishes one zone at a time!
      const zoneOrder = new Map<string, number>();
      (state.layout?.rooms ?? []).forEach((r, idx) => zoneOrder.set(r.id, idx));

      const prioritized = [...remaining].sort((a, b) => {
        const rank = (s: TrackedAsset["status"]) =>
          s === "approved" || s === "ready_for_approval"
            ? 0
            : s === "needs_revision" || s === "critiquing" || s === "modeled"
              ? 1
              : 2;
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        const za = zoneOrder.get(resolveAssetZone(a) ?? "") ?? 999;
        const zb = zoneOrder.get(resolveAssetZone(b) ?? "") ?? 999;
        if (za !== zb) return za - zb;
        return a.createdAt.localeCompare(b.createdAt);
      });

      currentTargets = prioritized.slice(0, batchSize);
      deferredTargets = prioritized.slice(batchSize);

      const totalBatches = Math.max(1, Math.ceil(allInRole.length / batchSize));
      const batchIndex =
        remaining.length === 0
          ? totalBatches
          : Math.min(totalBatches, Math.floor(completedCount / batchSize) + 1);

      batchInfo = {
        role: phaseRole,
        batchIndex,
        totalBatches,
        batchSize,
        totalAssetsInRole: allInRole.length,
        completedInRole: completedCount,
        remainingInRole: remaining.length,
        targetedAssetIds: currentTargets.map((a) => a.id),
        hasMoreBatchesAfterThis: deferredTargets.length > 0,
      };
    }

    const lines: string[] = [
      `# ENVELOPE GAME DIRECTOR — RESUME / EXECUTE PHASE: ${activePhase.title}`,
      `- **Game Title**: ${this.plan.title}`,
      `- **Build Order**: \`${this.plan.buildOrder ?? "playable-first"}\``,
      `- **Active Visual Style Vault**: \`${this.plan.styleId}\` (call \`get_active_style_vault\` if needed; load ONLY this style)`,
      `- **Current Phase ID**: \`${activePhase.id}\``,
      `- **Phase Goal**: ${activePhase.goal}`,
    ];

    if (batchInfo && batchInfo.totalAssetsInRole > 0) {
      lines.push(
        `- **Active Asset Batch**: **Batch ${batchInfo.batchIndex}/${batchInfo.totalBatches}** (${batchInfo.completedInRole}/${batchInfo.totalAssetsInRole} ${batchInfo.role} assets exported; targeting ${currentTargets.length} model(s) in this turn, ${deferredTargets.length} queued for subsequent batches — NO cap on total models!)`,
      );
    }

    lines.push(
      "",
      "## COMPLETED WORK (DO NOT REBUILD OR RE-DECLARE)",
      `- Completed phases: ${
        this.plan.phases
          .filter((p) => p.status === "completed" || p.status === "skipped")
          .map((p) => `${p.id} [${p.status}]`)
          .join(", ") || "none yet"
      }`,
      `- World Layout: ${state.layout ? `DECLARED (${state.layout.worldName}, mapScale=${state.layout.mapScale ?? "single_room"}, ${state.layout.rooms.length} zone(s), ${(state.layout.connections ?? []).length} connection(s), ${state.layout.anchors.length} anchor(s))` : "NOT YET DECLARED"}`,
      ...(state.layout && state.layout.rooms.length > 1
        ? [
            `- Map Zones (${state.layout.rooms.length}): ${state.layout.rooms
              .map((r) => {
                const zAssets = state.assets.filter((a) => resolveAssetZone(a) === r.id);
                const zExp = zAssets.filter((a) => a.status === "exported").length;
                return `${r.name} [${r.id}: ${zExp}/${zAssets.length}]`;
              })
              .join(", ")}`,
          ]
        : []),
      `- Already approved/exported assets (${doneAssets.length}): ${
        doneAssets.map((a) => `${a.name} [${a.role}/${a.status}]`).join(", ") || "none yet"
      }`,
      "",
      "## EXACT WORK REMAINING FOR THIS PHASE ONLY",
      ...activePhase.checklist.map((item) => `- [ ] ${item}`),
    );

    if (currentTargets.length > 0) {
      lines.push(
        "",
        batchInfo && batchInfo.totalBatches > 1
          ? `### CURRENT BATCH TARGETS (Batch ${batchInfo.batchIndex}/${batchInfo.totalBatches} — Focus ONLY on these ${currentTargets.length} model(s) now):`
          : "### Unfinished Assets Targeted in This Phase:",
      );
      for (const a of currentTargets) {
        const lastScore = a.passes[a.passes.length - 1]?.score;
        lines.push(
          `- **${a.name}** (\`id: ${a.id}\`, role=${a.role}, tier=${a.tier}, status=${a.status}, passes=${a.passes.length}/${a.minPassesRequired}${lastScore !== undefined ? `, lastScore=${lastScore}/100` : ""}${a.anchorId ? `, anchor=${a.anchorId}` : ""}) — ${a.description}`,
        );
      }
      lines.push(
        "",
        "> Tip: Before modeling each asset in this batch, check `search_asset_library` to see if an approved 80+/100 model in this style already exists, or call `blender_reset_workspace` so each new model starts in a clean Blender scene!",
      );
    }

    if (deferredTargets.length > 0) {
      lines.push(
        "",
        `### Queued For Next Batches (${deferredTargets.length} remaining ${phaseRole} asset(s) — DO NOT rush these in this turn):`,
        deferredTargets.map((a) => a.name).join(", "),
      );
    }

    lines.push(
      "",
      "## PHASE COMPLETION CONTRACT",
      batchInfo?.hasMoreBatchesAfterThis
        ? `Finish and export the ${currentTargets.length} asset(s) in **Batch ${batchInfo.batchIndex}/${batchInfo.totalBatches}**, then call \`get_next_phase_brief\` to receive Batch ${batchInfo.batchIndex + 1}/${batchInfo.totalBatches}. Do NOT call \`complete_game_phase(phaseId="${activePhase.id}")\` until all ${batchInfo.totalAssetsInRole} ${batchInfo.role} assets are approved/exported!`
        : `Focus STRICTLY on phase \`${activePhase.id}\`. When every checklist item above is complete, call \`complete_game_phase(phaseId="${activePhase.id}", notes="...")\` and then call \`get_next_phase_brief\` if you still have room in this turn (or stop cleanly so the developer can resume the next phase in a fresh chat!).`,
      "",
      "## BLUEPRINT REFERENCE (Ground Truth)",
      this.plan.refinedBlueprint.slice(0, 6000),
    );

    return {
      done: false,
      phaseId: activePhase.id,
      batchInfo,
      brief: lines.join("\n"),
    };
  }

  private phaseToAssetRole(phaseId: GamePhaseId): "environment" | "hero" | "dressing" | null {
    if (phaseId === "environment") return "environment";
    if (phaseId === "hero_assets") return "hero";
    if (phaseId === "dressing") return "dressing";
    return null;
  }
}
