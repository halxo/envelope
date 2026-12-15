import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type {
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
}

export interface LiveWorldState {
  layout: SpatialLayoutGraph | null;
  assets: TrackedAsset[];
  scenePasses: SceneCritiquePassRecord[];
}

export interface LiveGameProgress {
  planId: string;
  title: string;
  currentPhaseId: GamePhaseId | "done";
  completedPhases: number;
  totalPhases: number;
  layoutDeclared: boolean;
  worldName?: string;
  assetsByRole: {
    environment: { total: number; ready: number; exported: number };
    hero: { total: number; ready: number; exported: number };
    dressing: { total: number; ready: number; exported: number };
  };
  sceneCritiqueCount: number;
  latestSceneScore?: number;
  latestSceneVerdict?: string;
}

const PHASE_ORDER: GamePhaseId[] = [
  "layout",
  "environment",
  "hero_assets",
  "dressing",
  "scene_review",
  "gameplay_and_qa",
];

function createDefaultPhases(now: string): GamePhaseSpec[] {
  return [
    {
      id: "layout",
      title: "1. World Layout & Studio Scaffolding",
      goal: "Declare R15-validated rooms, sightlines, and prop anchors via declare_world_layout, scaffold Studio SpawnLocation/anchors, install ArticulatedPropController, and declare all 3 asset layers.",
      status: "in_progress",
      checklist: [
        "Call declare_world_layout (ceilings >=12 studs, doorways >=5x8 studs, clear sightline)",
        "Call studio_scaffold_world_anchors & studio_install_articulation_runtime",
        "Call declare_assets across environment, hero, and dressing roles with anchorIds",
      ],
      startedAt: now,
    },
    {
      id: "environment",
      title: "2. Macro Environment Shell (Blender)",
      goal: "Build the enclosed room/bunker shell (floors, walls, ceilings, windows/doorways), apply multi-material-safe PBR presets, complete 2-3x Gemini critiques, bake PBR maps, and export.",
      status: "pending",
      checklist: [
        "Build all role='environment' sub-meshes (<=9,500 tris each for enterable collision)",
        "Run 2-3x critique_critical_asset passes until approved",
        "Enhance PBR (upgradeAllMaterialSlots/targetMaterialName) & bake if needed, then export_asset_to_roblox",
      ],
    },
    {
      id: "hero_assets",
      title: "3. Hero Interactive Assets & Articulated Rigs",
      goal: "Build all critical interactive props/stations with separate pivot-aligned moving sub-parts, validate pivots, pass 2-3x Gemini critiques, bake PBR safely, and export via anchorIds.",
      status: "pending",
      checklist: [
        "Build every role='hero' asset keeping moving sub-parts separate",
        "Run blender_set_subpart_pivot + blender_validate_articulation on moving parts",
        "Pass 2-3x critique_critical_asset (zero visual regressions), bake PBR safely, export via anchorId",
      ],
    },
    {
      id: "dressing",
      title: "4. Atmospheric Dressing Props",
      goal: "Build and export overhead lighting fixtures, wall conduits/pipes, warning signs, crates, and corner clutter so zero bare dead walls remain.",
      status: "pending",
      checklist: [
        "Build all role='dressing' props matching the active Visual Style Vault",
        "Export dressing meshes to their wall/ceiling/floor anchorIds",
      ],
    },
    {
      id: "scene_review",
      title: "5. Whole-Scene Assembly & Level Critique",
      goal: "Assemble environment + hero + dressing layers in Blender at exact layout meter coordinates and pass Gemini's 4-angle whole-scene critique (with 5.5-stud R15 scale dummy).",
      status: "pending",
      checklist: [
        "Position all built assets at exact layout blenderCoordinates in Blender",
        "Run critique_assembled_scene (player_eye, 3/4, opposite_corner, top_floorplan)",
        "Resolve any enclosure, scale, sightline, grounding, or dead-space flaws",
      ],
    },
    {
      id: "gameplay_and_qa",
      title: "6. Gameplay, Game-Feel (VFX/Audio/Loops) & QA",
      goal: "Apply style lighting, install Game-Feel runtime (JuiceController, VfxEmitterLib, AudioController, RoundLoopManager), spawn live VFX presets, author --!strict Server/Client/Shared Luau + replayable round loop & HUD, and verify zero Studio Output errors.",
      status: "pending",
      checklist: [
        "Call studio_apply_style_lighting & studio_install_game_feel_runtime",
        "Place atmospheric & hazard VFX via studio_spawn_vfx_preset (dust_motes, steam_vent, energy_glow, warning_strobe, etc.)",
        "Create RemoteEvents, Shared config/SoundConfig, Server RoundLoopManager + simulation, Client HUD + JuiceController + ArticulatedPropController bindings",
        "Verify studio_get_output_logs shows zero syntax or runtime errors",
      ],
    },
  ];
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

    this.plan = {
      id: `plan-${crypto.randomBytes(3).toString("hex")}`,
      title,
      originalPrompt: input.originalPrompt.trim(),
      refinedBlueprint: (input.refinedBlueprint ?? input.originalPrompt).trim(),
      styleId: input.styleId || defaultStyleId,
      placeId: input.placeId || defaultPlaceId,
      currentPhaseId: "layout",
      phases: createDefaultPhases(now),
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

    const latestScene = state.scenePasses[0];

    return {
      planId: this.plan.id,
      title: this.plan.title,
      currentPhaseId: this.plan.currentPhaseId,
      completedPhases: this.plan.phases.filter(
        (p) => p.status === "completed" || p.status === "skipped",
      ).length,
      totalPhases: this.plan.phases.length,
      layoutDeclared: state.layout !== null,
      worldName: state.layout?.worldName,
      assetsByRole: {
        environment: bucket("environment"),
        hero: bucket("hero"),
        dressing: bucket("dressing"),
      },
      sceneCritiqueCount: state.scenePasses.length,
      latestSceneScore: latestScene?.score,
      latestSceneVerdict: latestScene?.verdict,
    };
  }

  /**
   * Validates hard prerequisites for finishing a phase, marks it completed (or skipped),
   * and automatically activates the next pending phase.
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

    // Advance currentPhaseId to next pending/in_progress phase
    const nextPhase = PHASE_ORDER.map((id) => this.plan!.phases.find((p) => p.id === id)!).find(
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
        return `PHASE BLOCKED: Critical hero asset(s) still need critique/export: ${unfinished.map((a) => `${a.name} (${a.status}, ${a.passes.length}/${a.minPassesRequired} passes)`).join(", ")}.`;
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
   * so Claude/Antigravity can resume cleanly in a fresh context window with zero wasted tokens!
   */
  buildNextPhaseBrief(state: LiveWorldState): {
    done: boolean;
    phaseId: GamePhaseId | "done";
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
        brief: `Game Plan "${this.plan.title}" has completed all 6 phases!`,
      };
    }

    const activePhase = this.plan.phases.find((p) => p.id === this.plan!.currentPhaseId)!;
    const doneAssets = state.assets.filter((a) => a.status === "exported" || a.status === "approved");
    const remainingForPhase = this.selectRemainingAssetsForPhase(activePhase.id, state.assets);

    const lines: string[] = [
      `# ENVELOPE GAME DIRECTOR — RESUME / EXECUTE PHASE: ${activePhase.title}`,
      `- **Game Title**: ${this.plan.title}`,
      `- **Active Visual Style Vault**: \`${this.plan.styleId}\` (call \`get_active_style_vault\` if needed; load ONLY this style)`,
      `- **Current Phase ID**: \`${activePhase.id}\``,
      `- **Phase Goal**: ${activePhase.goal}`,
      "",
      "## COMPLETED WORK (DO NOT REBUILD OR RE-DECLARE)",
      `- Completed phases: ${
        this.plan.phases
          .filter((p) => p.status === "completed" || p.status === "skipped")
          .map((p) => `${p.id} [${p.status}]`)
          .join(", ") || "none yet"
      }`,
      `- World Layout: ${state.layout ? `DECLARED (${state.layout.worldName}, ${state.layout.rooms.length} room(s), ${state.layout.anchors.length} anchor(s))` : "NOT YET DECLARED"}`,
      `- Already approved/exported assets (${doneAssets.length}): ${
        doneAssets.map((a) => `${a.name} [${a.role}/${a.status}]`).join(", ") || "none yet"
      }`,
      "",
      "## EXACT WORK REMAINING FOR THIS PHASE ONLY",
      ...activePhase.checklist.map((item) => `- [ ] ${item}`),
    ];

    if (remainingForPhase.length > 0) {
      lines.push("", "### Unfinished Assets Targeted in This Phase:");
      for (const a of remainingForPhase) {
        const lastScore = a.passes[a.passes.length - 1]?.score;
        lines.push(
          `- **${a.name}** (\`id: ${a.id}\`, role=${a.role}, tier=${a.tier}, status=${a.status}, passes=${a.passes.length}/${a.minPassesRequired}${lastScore !== undefined ? `, lastScore=${lastScore}/100` : ""}${a.anchorId ? `, anchor=${a.anchorId}` : ""}) — ${a.description}`,
        );
      }
    }

    lines.push(
      "",
      "## PHASE COMPLETION CONTRACT",
      `Focus STRICTLY on phase \`${activePhase.id}\`. When every checklist item above is complete, call \`complete_game_phase(phaseId="${activePhase.id}", notes="...")\` and then call \`get_next_phase_brief\` if you still have room in this turn (or stop cleanly so the developer can resume the next phase in a fresh chat!).`,
      "",
      "## BLUEPRINT REFERENCE (Ground Truth)",
      this.plan.refinedBlueprint.slice(0, 6000),
    );

    return {
      done: false,
      phaseId: activePhase.id,
      brief: lines.join("\n"),
    };
  }

  private selectRemainingAssetsForPhase(phaseId: GamePhaseId, assets: TrackedAsset[]): TrackedAsset[] {
    if (phaseId === "environment") {
      return assets.filter((a) => a.role === "environment" && a.status !== "exported");
    }
    if (phaseId === "hero_assets") {
      return assets.filter((a) => (a.role ?? "hero") === "hero" && a.status !== "exported");
    }
    if (phaseId === "dressing") {
      return assets.filter((a) => a.role === "dressing" && a.status !== "exported");
    }
    return [];
  }
}
