import path from "node:path";
import {
  buildSetSubpartPivotScript,
  buildValidateArticulationScript,
} from "../blender/articulationRigScript.ts";
import type { AssetPipeline, DeclareAssetInput } from "../blender/assetPipeline.ts";
import type { BlenderExecutor } from "../blender/blenderMcpClient.ts";
import {
  HeadlessBlenderPool,
  type HeadlessBuildJobInput,
  type HeadlessExportJobInput,
  type HeadlessRefineJobInput,
} from "../blender/headlessWorkerPool.ts";
import {
  PBR_PRESET_NAMES,
  buildApplyPbrPresetScript,
  buildBakePbrTexturesScript,
  type PbrPresetName,
} from "../blender/pbrBakeScript.ts";
import {
  buildResetWorkspaceScript,
  extractEnvelopeJson,
} from "../blender/renderRigScript.ts";
import {
  buildAssembleZoneSceneScript,
  type ZoneBlendPlacement,
} from "../blender/sceneRigScript.ts";
import { STATE_DIR } from "../core/config.ts";
import type {
  ArticulatedSubPartSpec,
  AssetRole,
  EnvelopeConfig,
  GameBuildOrder,
  GamePhaseId,
  PivotPresetMode,
} from "../core/types.ts";
import { SceneCritic } from "../gemini/sceneCritic.ts";
import { ARTICULATED_PROP_CONTROLLER_LUAU } from "../roblox/articulationRuntime.ts";
import {
  GAME_FEEL_MODULES,
  GAME_FEEL_MODULE_NAMES,
  VFX_PRESET_NAMES,
  type GameFeelModuleName,
} from "../roblox/gameFeelRuntime.ts";
import { validateLuauSyntax } from "../roblox/luauValidator.ts";
import {
  WORLD_SYSTEMS_MODULES,
  WORLD_SYSTEMS_MODULE_NAMES,
  buildWorldZonesConfigLuau,
  type WorldSystemModuleName,
} from "../roblox/worldSystemsRuntime.ts";
import type { StudioCommandDispatcher } from "../roblox/studioBridge.ts";
import {
  McpStdioServer,
  jsonResult,
  textResult,
  type McpContentBlock,
} from "../runners/mcpProtocol.ts";
import type { RunnerManager } from "../runners/runnerManager.ts";
import type { VaultManager } from "../vault/vaultManager.ts";
import { GameDirector } from "../world/gameDirector.ts";
import {
  LayoutManager,
  robloxStudsToBlenderMeters,
  type DeclareLayoutInput,
} from "../world/layoutManager.ts";
import { ScenePipeline } from "../world/scenePipeline.ts";

export interface EnvelopeMcpDeps {
  config: EnvelopeConfig;
  vault: VaultManager;
  pipeline: AssetPipeline;
  blender: BlenderExecutor;
  studio: StudioCommandDispatcher;
  runners: RunnerManager;
  layoutManager?: LayoutManager;
  scenePipeline?: ScenePipeline;
  gameDirector?: GameDirector;
  headlessPool?: HeadlessBlenderPool;
}

export function createEnvelopeMcpServer(deps: EnvelopeMcpDeps): McpStdioServer {
  const { config, vault, pipeline, blender, studio, runners } = deps;
  const layoutManager = deps.layoutManager ?? new LayoutManager();
  const scenePipeline = deps.scenePipeline ?? new ScenePipeline(new SceneCritic(vault));
  const gameDirector = deps.gameDirector ?? new GameDirector();
  const headlessPool = deps.headlessPool ?? new HeadlessBlenderPool();
  const server = new McpStdioServer("envelope-roblox-mcp", "0.1.0");

  // =========================================================================
  // 1. ATOMIC NOTES & PLACE-LOCKED VISUAL STYLE VAULT TOOLS
  // =========================================================================

  const getLivePlaceInfo = async () =>
    studio.fetchActivePlaceInfo ? studio.fetchActivePlaceInfo() : studio.getActivePlaceInfo();

  server.registerTool({
    name: "list_style_vaults",
    description:
      "Lists lightweight summaries of available Visual Style Vaults and reports which single style is currently active for this Roblox place (never dumps inactive style docs).",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const place = await getLivePlaceInfo();
      return jsonResult({
        activePlace: place,
        availableStyles: vault.listStyles(),
      });
    },
  });

  server.registerTool({
    name: "get_active_style_vault",
    description:
      "Loads ONLY the single active Visual Style Vault (modeling rules, palette, lighting, critique rubric, anti-patterns) so context stays lean and unambiguous.",
    inputSchema: {
      type: "object",
      properties: {
        styleId: {
          type: "string",
          description: "Optional explicit override style ID; defaults to the place-locked active style.",
        },
        sections: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional subset of sections: overview, blender-modeling, materials-palette, roblox-lighting, critique-rubric, anti-patterns.",
        },
      },
    },
    handler: async (args) => {
      const styleId =
        typeof args.styleId === "string" && args.styleId.trim()
          ? args.styleId.trim()
          : (await getLivePlaceInfo()).activeStyleId;
      const sections = Array.isArray(args.sections)
        ? args.sections.map(String)
        : undefined;
      return textResult(vault.formatStyleForPrompt(styleId, sections));
    },
  });

  server.registerTool({
    name: "get_style_references",
    description:
      "Returns the curated online reference images (auto-cached locally + any user drop-ins) for ONLY the active Visual Style Vault as multimodal image blocks so you can visually match proportions, bevels, and palette.",
    inputSchema: {
      type: "object",
      properties: {
        styleId: {
          type: "string",
          description: "Optional style ID override; defaults to the active place style.",
        },
      },
    },
    handler: async (args) => {
      const styleId =
        typeof args.styleId === "string" && args.styleId.trim()
          ? args.styleId.trim()
          : (await getLivePlaceInfo()).activeStyleId;
      const images = await vault.referenceCache.loadStyleReferenceImages(
        styleId,
        config.vault.autoCacheReferences,
        4,
      );
      const content: McpContentBlock[] = [
        {
          type: "text",
          text: `Loaded ${images.length} visual reference image(s) for active style "${styleId}". Match their silhouette clarity, bevel language, and color grouping strictly.`,
        },
      ];
      for (const img of images) {
        content.push({
          type: "text",
          text: `[${img.entry.id}] ${img.entry.title} (${img.entry.license}) — Focus: ${img.entry.focus}. ${img.entry.caption}`,
        });
        content.push({
          type: "image",
          mimeType: img.mimeType,
          data: img.base64,
        });
      }
      return { content };
    },
  });

  server.registerTool({
    name: "set_active_style_vault",
    description: "Updates the place-locked Visual Style Vault for the current Roblox Studio place.",
    inputSchema: {
      type: "object",
      required: ["styleId"],
      properties: {
        styleId: { type: "string" },
      },
    },
    handler: async (args) => {
      const styleId = String(args.styleId ?? "");
      studio.setActiveStyle(styleId);
      return jsonResult({ ok: true, activeStyleId: styleId });
    },
  });

  server.registerTool({
    name: "search_atomic_notes",
    description:
      "Searches compact frontmatter metadata of shared atomic Roblox/Blender/MCP engineering notes without flooding context. Follow up with read_atomic_note for specific notes you need.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords (e.g. 'fbx axes', 'remotes', 'undo', 'ui scaling')." },
        category: {
          type: "string",
          description: "Optional category filter: blender-to-roblox, roblox-luau, mcp-workflow.",
        },
      },
    },
    handler: async (args) => {
      const query = typeof args.query === "string" ? args.query : "";
      const category = typeof args.category === "string" ? args.category : undefined;
      return jsonResult({ notes: vault.searchAtomicNotes(query, category) });
    },
  });

  server.registerTool({
    name: "read_atomic_note",
    description: "Reads a single shared atomic engineering note by ID (e.g. 'blender-to-roblox/scale-and-axes').",
    inputSchema: {
      type: "object",
      required: ["noteId"],
      properties: {
        noteId: { type: "string" },
      },
    },
    handler: async (args) => {
      const note = vault.readAtomicNote(String(args.noteId ?? ""));
      return textResult(`# ${note.title} (\`${note.id}\`)\n\n${note.content}`);
    },
  });

  // =========================================================================
  // 1.5 MULTI-PHASE AUTONOMOUS GAME DIRECTOR (MILESTONE 3)
  // =========================================================================

  const getLiveWorldState = () => ({
    layout: layoutManager.getLayout(),
    assets: pipeline.listAssets(),
    scenePasses: scenePipeline.listPasses(),
  });

  server.registerTool({
    name: "init_game_plan",
    description:
      "Initializes a persisted Playable-First 7-phase Game Plan (.envelope/game-plan.json: layout -> playable_slice -> environment -> hero_assets [unlimited hero models sliced into focused batches!] -> dressing -> scene_review -> gameplay_and_qa) so full-game builds stay playable early and crash-resumable across sessions.",
    inputSchema: {
      type: "object",
      required: ["title", "originalPrompt"],
      properties: {
        title: { type: "string" },
        originalPrompt: { type: "string" },
        refinedBlueprint: { type: "string" },
        styleId: { type: "string" },
        buildOrder: {
          type: "string",
          enum: ["playable-first", "art-first"],
          description: "Defaults to 'playable-first' (working vertical slice BEFORE heavy 3D asset batches).",
        },
        heroBatchSize: {
          type: "number",
          description: "How many hero models to focus on per turn in hero_assets (default 3; total hero models are UNLIMITED).",
        },
      },
    },
    handler: async (args) => {
      const place = await getLivePlaceInfo();
      const plan = gameDirector.initPlan(
        {
          title: String(args.title ?? "Untitled Game"),
          originalPrompt: String(args.originalPrompt ?? ""),
          refinedBlueprint:
            typeof args.refinedBlueprint === "string" ? args.refinedBlueprint : undefined,
          styleId: typeof args.styleId === "string" ? args.styleId : place.activeStyleId,
          placeId: place.placeId,
          buildOrder:
            args.buildOrder === "art-first"
              ? ("art-first" as GameBuildOrder)
              : ("playable-first" as GameBuildOrder),
          heroBatchSize: typeof args.heroBatchSize === "number" ? args.heroBatchSize : undefined,
        },
        place.activeStyleId,
        place.placeId,
      );
      return jsonResult({
        ok: true,
        plan,
        nextStep:
          "Begin Phase 1 ('layout'): call declare_world_layout, studio_scaffold_world_anchors, studio_install_articulation_runtime, studio_install_game_feel_runtime, check search_asset_library, and declare_assets (unlimited hero assets!), then complete_game_phase(phaseId='layout').",
      });
    },
  });

  server.registerTool({
    name: "get_game_plan_status",
    description:
      "Returns the persisted Game Plan plus live completion metrics across layout, environment/hero/dressing assets, hero batch progress, and whole-scene critiques.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const plan = gameDirector.getPlan();
      if (!plan) {
        return jsonResult({ hasPlan: false });
      }
      return jsonResult({
        hasPlan: true,
        progress: gameDirector.computeProgress(getLiveWorldState()),
        plan,
      });
    },
  });

  server.registerTool({
    name: "get_next_phase_brief",
    description:
      "Generates a compact, crash-resumable continuation brief listing ONLY the unfinished work for the active phase — automatically slicing unlimited hero/environment/dressing queues into focused batches (default 3 models per turn) grouped cleanly by map zone.",
    inputSchema: {
      type: "object",
      properties: {
        batchSize: {
          type: "number",
          description: "Optional per-turn batch size override (1-10) for asset phases.",
        },
        zoneId: {
          type: "string",
          description: "Optional zone/room ID from declare_world_layout to focus this turn strictly on one district/zone.",
        },
      },
    },
    handler: async (args) => {
      const res = gameDirector.buildNextPhaseBrief(getLiveWorldState(), {
        batchSizeOverride: typeof args.batchSize === "number" ? args.batchSize : undefined,
        zoneId: typeof args.zoneId === "string" && args.zoneId.trim() ? args.zoneId.trim() : undefined,
      });
      return textResult(res.brief);
    },
  });

  server.registerTool({
    name: "complete_game_phase",
    description:
      "Validates hard phase prerequisites (e.g. layout declared, critical environment/hero assets approved, whole-scene critique run), marks the phase completed (or skipped), and advances the Game Director to the next phase.",
    inputSchema: {
      type: "object",
      required: ["phaseId"],
      properties: {
        phaseId: {
          type: "string",
          enum: [
            "layout",
            "playable_slice",
            "environment",
            "hero_assets",
            "dressing",
            "scene_review",
            "gameplay_and_qa",
          ],
        },
        notes: { type: "string", description: "Brief summary of what was completed in this phase." },
        skip: {
          type: "boolean",
          description: "Optional: skip a non-applicable phase (e.g. dressing on a minimal build).",
        },
      },
    },
    handler: async (args) => {
      const phaseId = String(args.phaseId ?? "") as GamePhaseId;
      const result = gameDirector.completePhase({
        phaseId,
        notes: typeof args.notes === "string" ? args.notes : undefined,
        skip: Boolean(args.skip),
        state: getLiveWorldState(),
      });
      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: result.error ?? "Phase gate blocked." }],
        };
      }
      return jsonResult({
        ok: true,
        completedPhase: phaseId,
        nextPhaseId: result.plan.currentPhaseId,
        progress: gameDirector.computeProgress(getLiveWorldState()),
      });
    },
  });

  // =========================================================================
  // 2. WORLD LAYOUT, SPATIAL ANCHORS & WHOLE-SCENE CRITIQUE (MILESTONE 1)
  // =========================================================================

  server.registerTool({
    name: "declare_world_layout",
    description:
      "FIRST STEP for any game/map: declares and validates the Multi-Zone Spatial Layout Graph (connected buildings/zones with R15-safe doorways >=4.5x7.5 studs and ceilings >=10 studs, BFS reachability & overlap checks, walkable ramp/stair slopes <=42 deg, optional Terrain biome + flat building pads + perimeter horizon framing, SpawnLocation + lookAt sightline, and named 3D prop anchors). Returns exact right-handed Blender meter coordinates matching Roblox studs.",
    inputSchema: {
      type: "object",
      required: ["worldName", "rooms", "spawnPoint", "anchors"],
      properties: {
        worldName: { type: "string", description: "Workspace folder name (e.g. ReactorComplex)." },
        settingType: { type: "string", enum: ["indoor", "outdoor", "hybrid"] },
        styleId: { type: "string" },
        rooms: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "name", "centerStuds", "sizeStuds"],
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              zoneType: {
                type: "string",
                enum: [
                  "indoor_room",
                  "building",
                  "corridor",
                  "courtyard",
                  "outdoor_zone",
                  "street",
                  "plaza",
                  "rooftop",
                  "tunnel",
                ],
              },
              centerStuds: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              sizeStuds: {
                type: "array",
                items: { type: "number" },
                minItems: 3,
                maxItems: 3,
                description: "[widthStuds, depthStuds, heightStuds]",
              },
              wallThicknessStuds: { type: "number" },
              carveTerrainPad: { type: "boolean" },
              padMaterial: { type: "string", description: "Terrain material for carved pad e.g. Concrete, Asphalt, Cobblestone, Grass." },
              environmentAssets: { type: "array", items: { type: "string" } },
              openings: {
                type: "array",
                items: {
                  type: "object",
                  required: ["wall", "widthStuds", "heightStuds", "kind"],
                  properties: {
                    wall: { type: "string", enum: ["north", "south", "east", "west"] },
                    widthStuds: { type: "number" },
                    heightStuds: { type: "number" },
                    offsetStuds: { type: "number" },
                    sillHeightStuds: { type: "number" },
                    kind: { type: "string", enum: ["doorway", "window"] },
                  },
                },
              },
            },
          },
        },
        connections: {
          type: "array",
          description: "Walkable connections linking rooms/zones (doorway, corridor, road, path, bridge, stairs, ramp, portal). Validated for BFS reachability from Spawn and <=42 deg slope.",
          items: {
            type: "object",
            required: ["id", "fromRoomId", "toRoomId", "kind"],
            properties: {
              id: { type: "string" },
              fromRoomId: { type: "string" },
              toRoomId: { type: "string" },
              kind: {
                type: "string",
                enum: ["doorway", "corridor", "road", "path", "bridge", "stairs", "ramp", "portal"],
              },
              widthStuds: { type: "number" },
              waypointsStuds: {
                type: "array",
                items: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              },
              surfaceMaterial: { type: "string" },
              notes: { type: "string" },
            },
          },
        },
        terrain: {
          type: "object",
          description: "Optional macro Roblox Smooth Terrain spec for outdoor/hybrid worlds.",
          required: ["biome", "sizeStuds"],
          properties: {
            biome: {
              type: "string",
              enum: [
                "flat_grounds",
                "rolling_hills",
                "coastal_island",
                "industrial_valley",
                "canyon_basin",
                "snowy_highlands",
              ],
            },
            sizeStuds: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
            baseElevationStuds: { type: "number" },
            maxReliefStuds: { type: "number" },
            waterLevelStuds: { type: "number" },
            seed: { type: "number" },
            perimeterWallHeightStuds: { type: "number" },
          },
        },
        perimeter: {
          type: "object",
          description: "Horizon boundary framing so the player never sees an empty void edge.",
          required: ["kind", "boundsStuds"],
          properties: {
            kind: {
              type: "string",
              enum: ["natural_cliffs", "fence_line", "water_coastline", "city_skyline", "interior_walls"],
            },
            boundsStuds: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
            notes: { type: "string" },
          },
        },
        spawnPoint: {
          type: "object",
          required: ["roomId", "positionStuds", "lookAtStuds"],
          properties: {
            roomId: { type: "string" },
            positionStuds: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
            lookAtStuds: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
          },
        },
        anchors: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "roomId", "surface", "positionStuds"],
            properties: {
              id: { type: "string" },
              roomId: { type: "string" },
              surface: {
                type: "string",
                enum: [
                  "floor",
                  "wall_north",
                  "wall_south",
                  "wall_east",
                  "wall_west",
                  "ceiling",
                  "prop_mount",
                ],
              },
              parentAnchorId: { type: "string" },
              positionStuds: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              rotationDeg: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              expectedAssetName: { type: "string" },
              notes: { type: "string" },
            },
          },
        },
      },
    },
    handler: async (args) => {
      const activeStyle = (await getLivePlaceInfo()).activeStyleId;
      const result = layoutManager.declareLayout(args as unknown as DeclareLayoutInput, activeStyle);
      if (result.hasErrors) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  rejected: true,
                  reason: "Spatial layout failed R15 clearance / connectivity / overlap / slope validation. Fix every 'error' issue and call declare_world_layout again.",
                  validationIssues: result.layout.validationIssues,
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      return jsonResult({
        ok: true,
        layout: result.layout,
        blenderCoordinates: result.blenderCoordinates,
        nextStep:
          "Call studio_scaffold_world_anchors, studio_generate_terrain (if terrain is declared), studio_build_paths (if multi-zone connections exist), then declare_assets covering all 3 layers (environment, unlimited hero models, and modular/scatter dressing) bound to zoneId/anchorIds.",
      });
    },
  });

  server.registerTool({
    name: "get_world_layout",
    description:
      "Returns the active Spatial Layout Graph (rooms, spawn sightline, anchors in Roblox studs and Blender meters) plus whole-scene critique pass history.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const layout = layoutManager.getLayout();
      if (!layout) {
        return jsonResult({ hasLayout: false });
      }
      return jsonResult({
        hasLayout: true,
        layout,
        blenderCoordinates: {
          spawnMeters: robloxStudsToBlenderMeters(layout.spawnPoint.positionStuds),
          lookAtMeters: robloxStudsToBlenderMeters(layout.spawnPoint.lookAtStuds),
          anchors: layout.anchors.map((a) => ({
            id: a.id,
            positionMeters: robloxStudsToBlenderMeters(a.positionStuds),
            rotationDeg: a.rotationDeg ?? [0, 0, 0],
            expectedAssetName: a.expectedAssetName,
          })),
        },
        sceneCritiquePasses: scenePipeline.listPasses(),
      });
    },
  });

  server.registerTool({
    name: "studio_scaffold_world_anchors",
    description:
      "Creates Workspace.<WorldName>, an oriented SpawnLocation facing lookAtStuds, and non-collidable anchor markers for every declared anchor in Roblox Studio (wrapped in ChangeHistoryService Undo).",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const layout = layoutManager.getLayout();
      if (!layout) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "No world layout declared yet. Call declare_world_layout first.",
            },
          ],
        };
      }
      const res = await studio.sendCommand("scaffold_world_anchors", {
        worldName: layout.worldName,
        spawnPoint: layout.spawnPoint,
        rooms: layout.rooms,
        anchors: layout.anchors,
      });
      return jsonResult({ ok: true, worldName: layout.worldName, result: res });
    },
  });

  server.registerTool({
    name: "studio_generate_terrain",
    description:
      "FULL-MAP WORLD BUILDER: Generates smooth Roblox Studio Terrain (Workspace.Terrain) using a biome preset (flat_grounds, rolling_hills, coastal_island, industrial_valley, canyon_basin, snowy_highlands), optional water plane, natural perimeter cliff walls to hide void edges, and AUTOMATICALLY carves flat grounded building pads under every building/zone declared in declare_world_layout (wrapped in Undo).",
    inputSchema: {
      type: "object",
      properties: {
        biome: {
          type: "string",
          enum: [
            "flat_grounds",
            "rolling_hills",
            "coastal_island",
            "industrial_valley",
            "canyon_basin",
            "snowy_highlands",
          ],
          description: "Defaults to layout.terrain.biome or 'rolling_hills'.",
        },
        sizeStuds: {
          type: "array",
          items: { type: "number" },
          minItems: 2,
          maxItems: 2,
          description: "[widthX, depthZ] studs (e.g. [360, 360]). Defaults to layout.terrain.sizeStuds or auto-sized around layout rooms + 120 stud margin.",
        },
        baseElevationStuds: { type: "number" },
        maxReliefStuds: { type: "number" },
        waterLevelStuds: { type: "number" },
        perimeterWallHeightStuds: { type: "number" },
        seed: { type: "number" },
        clearExisting: { type: "boolean", description: "Defaults to true." },
        removeBaseplate: { type: "boolean", description: "Defaults to true." },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      const bounds = layoutManager.computeMapBoundsStuds(layout);
      const tSpec = layout?.terrain;

      const sizeStuds = Array.isArray(args.sizeStuds)
        ? args.sizeStuds
        : tSpec?.sizeStuds ??
          (bounds
            ? [
                Math.max(160, Math.ceil((bounds.widthStuds + 140) / 16) * 16),
                Math.max(160, Math.ceil((bounds.depthStuds + 140) / 16) * 16),
              ]
            : [320, 320]);

      const pads = (layout?.rooms ?? [])
        .filter((r) => {
          if (r.carveTerrainPad === false) return false;
          if (r.carveTerrainPad === true) return true;
          return r.zoneType !== "outdoor_zone";
        })
        .map((r) => ({
          id: r.id,
          centerStuds: r.centerStuds,
          sizeStuds: r.sizeStuds,
          padMaterial: r.padMaterial ?? (r.zoneType === "courtyard" || r.zoneType === "plaza" ? "Cobblestone" : "Concrete"),
        }));

      const res = await studio.sendCommand(
        "generate_terrain",
        {
          biome: typeof args.biome === "string" ? args.biome : (tSpec?.biome ?? "rolling_hills"),
          sizeStuds,
          centerStuds: bounds?.centerStuds ?? [0, 0, 0],
          baseElevationStuds:
            typeof args.baseElevationStuds === "number"
              ? args.baseElevationStuds
              : (tSpec?.baseElevationStuds ?? 0),
          maxReliefStuds:
            typeof args.maxReliefStuds === "number"
              ? args.maxReliefStuds
              : (tSpec?.maxReliefStuds ?? 22),
          waterLevelStuds:
            typeof args.waterLevelStuds === "number"
              ? args.waterLevelStuds
              : tSpec?.waterLevelStuds,
          perimeterWallHeightStuds:
            typeof args.perimeterWallHeightStuds === "number"
              ? args.perimeterWallHeightStuds
              : (tSpec?.perimeterWallHeightStuds ?? 0),
          seed: typeof args.seed === "number" ? args.seed : (tSpec?.seed ?? 1337),
          clearExisting: args.clearExisting !== false,
          removeBaseplate: args.removeBaseplate !== false,
          pads,
        },
        45_000,
      );
      return jsonResult({ ok: true, padsCarved: pads.length, result: res });
    },
  });

  server.registerTool({
    name: "studio_build_paths",
    description:
      "FULL-MAP WORLD BUILDER: Builds smooth terrain-painted roads/trails (clearing blocking hills) and clean walkable ramps/bridges/stairs connecting every declared zone in declare_world_layout.connections (wrapped in Undo).",
    inputSchema: {
      type: "object",
      properties: {
        useTerrainPaint: {
          type: "boolean",
          description: "Override whether roads/paths paint directly into Roblox Smooth Terrain (default true for roads/paths, false for bridges/ramps/stairs).",
        },
        connections: {
          type: "array",
          description: "Optional explicit connections override; defaults to layout.connections.",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              fromRoomId: { type: "string" },
              toRoomId: { type: "string" },
              kind: { type: "string" },
              widthStuds: { type: "number" },
              surfaceMaterial: { type: "string" },
              waypointsStuds: {
                type: "array",
                items: { type: "array", items: { type: "number" } },
              },
            },
          },
        },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      const rawConns = Array.isArray(args.connections)
        ? (args.connections as Array<Record<string, unknown>>)
        : (layout?.connections ?? []).map((c) => ({ ...c }));

      if (rawConns.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "No connections found. Declare multi-zone `connections` in declare_world_layout or pass explicit `connections`.",
            },
          ],
        };
      }

      const roomById = new Map((layout?.rooms ?? []).map((r) => [r.id, r]));
      const resolved = rawConns.map((c) => {
        const fromRoom = typeof c.fromRoomId === "string" ? roomById.get(c.fromRoomId) : undefined;
        const toRoom = typeof c.toRoomId === "string" ? roomById.get(c.toRoomId) : undefined;
        const waypoints =
          Array.isArray(c.waypointsStuds) && c.waypointsStuds.length >= 2
            ? c.waypointsStuds
            : fromRoom && toRoom
              ? [fromRoom.centerStuds, toRoom.centerStuds]
              : [];
        return {
          id: c.id,
          kind: c.kind ?? "path",
          widthStuds: c.widthStuds ?? 8,
          surfaceMaterial: c.surfaceMaterial,
          useTerrainPaint:
            typeof args.useTerrainPaint === "boolean" ? args.useTerrainPaint : undefined,
          waypointsStuds: waypoints,
        };
      });

      const res = await studio.sendCommand("build_paths", {
        worldName: layout?.worldName ?? "GameWorld",
        connections: resolved,
      });
      return jsonResult({ ok: true, connectionsProcessed: resolved.length, result: res });
    },
  });

  server.registerTool({
    name: "studio_place_asset_instances",
    description:
      "FULL-MAP 1-TO-MANY MODULAR KIT INSTANCER: Stamps 1 Blender asset (wall panel, streetlight, fence, column, tree, crate) N times across the map in Roblox Studio! If the real mesh is imported, clones the real mesh; otherwise places Auto-Swap-ready placeholders so importing ONE .glb replaces ALL N instances at once via studio_autoswap_imported_meshes.",
    inputSchema: {
      type: "object",
      required: ["assetName"],
      properties: {
        assetName: { type: "string", description: "Declared Blender asset name (or library asset name)." },
        parentPath: { type: "string", description: "Defaults to Workspace.<WorldName>.Instances.<assetName>." },
        snapToGround: { type: "boolean", description: "Raycast downward onto Terrain/floors for each instance (default false for exact modular architecture, true for outdoor props)." },
        instances: {
          type: "array",
          description: "Explicit array of placement transforms.",
          items: {
            type: "object",
            required: ["position"],
            properties: {
              name: { type: "string" },
              position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              rotationDeg: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
              scale: { type: "number" },
              zoneId: { type: "string" },
            },
          },
        },
        lineGrid: {
          type: "object",
          description: "Convenience generator: stamps `count` evenly spaced instances along a line from `start` to `end` (great for streetlights, fences, modular walls, bollards!).",
          required: ["start", "end", "count"],
          properties: {
            start: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
            end: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
            count: { type: "number" },
            rotationDeg: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
            scale: { type: "number" },
            zoneId: { type: "string" },
          },
        },
      },
    },
    handler: async (args) => {
      const assetName = String(args.assetName ?? "");
      const tracked = pipeline.getAsset(assetName);
      const layout = layoutManager.getLayout();
      const lastPass = tracked?.passes[tracked.passes.length - 1];
      const sizeStuds = lastPass?.meshDiagnostics.dimensionsStuds ?? tracked?.targetStudSize ?? [4, 4, 4];

      let instances: Array<Record<string, unknown>> = Array.isArray(args.instances)
        ? (args.instances as Array<Record<string, unknown>>)
        : [];

      if (instances.length === 0 && args.lineGrid && typeof args.lineGrid === "object") {
        const lg = args.lineGrid as {
          start: [number, number, number];
          end: [number, number, number];
          count: number;
          rotationDeg?: [number, number, number];
          scale?: number;
          zoneId?: string;
        };
        const n = Math.max(1, Math.min(200, Math.round(lg.count)));
        instances = [];
        for (let i = 0; i < n; i++) {
          const t = n === 1 ? 0 : i / (n - 1);
          instances.push({
            position: [
              lg.start[0] + (lg.end[0] - lg.start[0]) * t,
              lg.start[1] + (lg.end[1] - lg.start[1]) * t,
              lg.start[2] + (lg.end[2] - lg.start[2]) * t,
            ],
            rotationDeg: lg.rotationDeg ?? [0, 0, 0],
            scale: lg.scale ?? 1,
            zoneId: lg.zoneId,
          });
        }
      }

      if (instances.length === 0) {
        return {
          isError: true,
          content: [{ type: "text", text: "Provide either non-empty `instances` or `lineGrid`." }],
        };
      }

      const defaultParent = layout
        ? `Workspace.${layout.worldName}.Instances.${assetName.replace(/[^a-zA-Z0-9_-]/g, "_")}`
        : `Workspace.Instances.${assetName.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

      const res = await studio.sendCommand("place_asset_instances", {
        assetName,
        parentPath: typeof args.parentPath === "string" ? args.parentPath : defaultParent,
        localFilePath: tracked?.exportedFilePath ?? "",
        role: tracked?.role ?? "dressing",
        sizeStuds,
        snapToGround: Boolean(args.snapToGround),
        instances,
      });
      return jsonResult({ ok: true, requested: instances.length, result: res });
    },
  });

  server.registerTool({
    name: "studio_scatter_zone",
    description:
      "FULL-MAP ORGANIC BIOME/PROP SCATTER: Procedurally scatters 1 Blender asset (tree, boulder, bush, crate, rubble, street prop) N times across a declared outdoor/courtyard zone with Poisson minimum spacing, random yaw/scale variation, downward Terrain slope raycasting, and AUTOMATIC exclusion of all enclosed buildings & SpawnLocation! Importing ONE .glb auto-swaps ALL scattered copies.",
    inputSchema: {
      type: "object",
      required: ["assetName", "zoneId", "count"],
      properties: {
        assetName: { type: "string" },
        zoneId: { type: "string", description: "Room/zone ID from declare_world_layout." },
        count: { type: "number", description: "Number of props to scatter (1-150)." },
        minSpacingStuds: { type: "number", description: "Minimum distance between instances (default 6)." },
        randomYaw: { type: "boolean", description: "Default true." },
        minScale: { type: "number", description: "Default 0.85." },
        maxScale: { type: "number", description: "Default 1.2." },
        maxSlopeDeg: { type: "number", description: "Skip steep cliffs above this slope (default 35)." },
        snapToGround: { type: "boolean", description: "Default true." },
        seed: { type: "number" },
        parentPath: { type: "string" },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      if (!layout) {
        return {
          isError: true,
          content: [{ type: "text", text: "Declare a world layout first before calling studio_scatter_zone." }],
        };
      }
      const zoneId = String(args.zoneId ?? "");
      const zone = layoutManager.getRoom(zoneId);
      if (!zone) {
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown zoneId "${zoneId}" in active world layout.` }],
        };
      }

      const assetName = String(args.assetName ?? "");
      const tracked = pipeline.getAsset(assetName);
      const lastPass = tracked?.passes[tracked.passes.length - 1];
      const sizeStuds = lastPass?.meshDiagnostics.dimensionsStuds ?? tracked?.targetStudSize ?? [4, 4, 4];

      // Auto-exclude all other enclosed buildings + a 12-stud clearance zone around SpawnLocation
      const exclusionZones = [
        ...layout.rooms
          .filter(
            (r) =>
              r.id !== zone.id &&
              (r.zoneType === "indoor_room" ||
                r.zoneType === "building" ||
                r.zoneType === "corridor" ||
                !r.zoneType),
          )
          .map((r) => ({ centerStuds: r.centerStuds, sizeStuds: r.sizeStuds, marginStuds: 4 })),
        {
          centerStuds: layout.spawnPoint.positionStuds,
          sizeStuds: [12, 12, 10],
          marginStuds: 2,
        },
      ];

      const defaultParent = `Workspace.${layout.worldName}.Scatter.${zoneId}_${assetName.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      const res = await studio.sendCommand("scatter_zone", {
        assetName,
        zoneId,
        zoneCenterStuds: zone.centerStuds,
        zoneSizeStuds: zone.sizeStuds,
        count: Number(args.count ?? 15),
        minSpacingStuds: typeof args.minSpacingStuds === "number" ? args.minSpacingStuds : 6,
        randomYaw: args.randomYaw !== false,
        minScale: typeof args.minScale === "number" ? args.minScale : 0.85,
        maxScale: typeof args.maxScale === "number" ? args.maxScale : 1.2,
        maxSlopeDeg: typeof args.maxSlopeDeg === "number" ? args.maxSlopeDeg : 35,
        snapToGround: args.snapToGround !== false,
        seed: typeof args.seed === "number" ? args.seed : 4242,
        exclusionZones,
        localFilePath: tracked?.exportedFilePath ?? "",
        role: tracked?.role ?? "dressing",
        sizeStuds,
        parentPath: typeof args.parentPath === "string" ? args.parentPath : defaultParent,
      });
      return jsonResult({ ok: true, result: res });
    },
  });

  server.registerTool({
    name: "studio_audit_map",
    description:
      "FULL-MAP LIVE STUDIO SPATIAL AUDIT: Raycasts every placed model/placeholder in Workspace.<WorldName> to detect floating objects (>0.75 studs above floor/terrain), objects over empty void, ungrounded SpawnLocation, pending placeholders vs swapped meshes, and sparse dead zones across all declared map zones.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const layout = layoutManager.getLayout();
      const res = await studio.sendCommand("audit_map", {
        worldName: layout?.worldName ?? "GameWorld",
        rooms: layout?.rooms ?? [],
      });
      return jsonResult({ ok: true, audit: res });
    },
  });

  server.registerTool({
    name: "studio_verify_game_integrity",
    description:
      "MILESTONE 6 SHIP-READINESS QA: Compiles EVERY Script/LocalScript/ModuleScript in Roblox Studio using Roblox's real Luau compiler (loadstring), cross-checks WaitForChild/RemoteEvent/ModuleScript references to catch infinite yields, flags placeholder rbxassetid://0 IDs & pixel-only UIs, runs studio_audit_map, and returns a 0-100 Ship-Readiness Score + exact fix list.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const layout = layoutManager.getLayout();
      const report = await studio.sendCommand(
        "verify_game_integrity",
        {
          worldName: layout?.worldName ?? "GameWorld",
          rooms: layout?.rooms ?? [],
        },
        30_000,
      );
      return jsonResult({ ok: true, report });
    },
  });

  server.registerTool({
    name: "studio_install_world_systems",
    description:
      "MILESTONE 6 LIVING WORLD SYSTEMS: Installs Envelope's 4 --!strict Luau World Systems into ReplicatedStorage.EnvelopeRuntime (ZoneAtmosphereController for zone entry banners/mood/ambient audio, ObjectiveWayfinder for 3D waypoint chevron+beam HUD, WorldInteractionKit for keycard/auto doors, elevators, pickups, inventory & Studio-safe DataStore, and NpcPatrolController for PathfindingService patrol/chase/dialogue NPCs) AND auto-generates WorldZonesConfig straight from declare_world_layout!",
    inputSchema: {
      type: "object",
      properties: {
        modules: {
          type: "array",
          items: { type: "string", enum: WORLD_SYSTEMS_MODULE_NAMES },
          description: "Optional subset; defaults to installing all 4 Living World Systems modules.",
        },
        syncZonesConfig: {
          type: "boolean",
          description: "If true (default) and a world layout is declared, also generates ReplicatedStorage.EnvelopeRuntime.WorldZonesConfig.",
        },
      },
    },
    handler: async (args) => {
      const selected: WorldSystemModuleName[] =
        Array.isArray(args.modules) && args.modules.length > 0
          ? args.modules
              .map(String)
              .filter((m): m is WorldSystemModuleName =>
                WORLD_SYSTEMS_MODULE_NAMES.includes(m as WorldSystemModuleName),
              )
          : WORLD_SYSTEMS_MODULE_NAMES;

      const installed: Array<{ module: string; path: string; result: unknown }> = [];
      for (const modName of selected) {
        const modPath = `ReplicatedStorage.EnvelopeRuntime.${modName}`;
        const result = await studio.sendCommand("write_script", {
          path: modPath,
          className: "ModuleScript",
          source: WORLD_SYSTEMS_MODULES[modName],
        });
        installed.push({ module: modName, path: modPath, result });
      }

      let zonesConfigPath: string | null = null;
      const layout = layoutManager.getLayout();
      if (args.syncZonesConfig !== false && layout) {
        const cfgPath = "ReplicatedStorage.EnvelopeRuntime.WorldZonesConfig";
        const cfgRes = await studio.sendCommand("write_script", {
          path: cfgPath,
          className: "ModuleScript",
          source: buildWorldZonesConfigLuau(layout),
        });
        zonesConfigPath = cfgPath;
        installed.push({ module: "WorldZonesConfig", path: cfgPath, result: cfgRes });
      }

      return jsonResult({
        ok: true,
        installedCount: installed.length,
        zonesConfigSynced: Boolean(zonesConfigPath),
        installed,
      });
    },
  });

  server.registerTool({
    name: "blender_assemble_zone_scene",
    description:
      "FULL-MAP PER-ZONE SCENE ASSEMBLER: Clears Blender and automatically appends the saved `.blend` snapshots of all built assets belonging to `zoneId` (or the whole map if omitted) at their exact right-handed Blender meter coordinates & rotations, ready for `critique_assembled_scene(zoneId=...)`!",
    inputSchema: {
      type: "object",
      properties: {
        zoneId: {
          type: "string",
          description: "Optional zone/room ID from declare_world_layout; omit to assemble all zones with saved .blend snapshots.",
        },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      if (!layout) {
        return {
          isError: true,
          content: [{ type: "text", text: "Declare a world layout first before calling blender_assemble_zone_scene." }],
        };
      }
      const zoneId =
        typeof args.zoneId === "string" && args.zoneId.trim() ? args.zoneId.trim() : undefined;
      const zone = zoneId ? layoutManager.getRoom(zoneId) : undefined;
      if (zoneId && !zone) {
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown zoneId "${zoneId}" in active layout.` }],
        };
      }

      const assets = pipeline.listAssets();
      const placements: ZoneBlendPlacement[] = [];

      for (const asset of assets) {
        const anchor = asset.anchorId ? layoutManager.getAnchor(asset.anchorId) : undefined;
        const assetZone = asset.zoneId ?? anchor?.roomId;
        if (zoneId && assetZone !== zoneId) continue;

        const blendPath =
          asset.bestBlendPath ?? asset.passes[asset.passes.length - 1]?.blendSnapshotPath;
        if (!blendPath) continue;

        const posStuds = anchor?.positionStuds ?? zone?.centerStuds ?? [0, 0, 0];
        placements.push({
          assetName: asset.name,
          anchorId: anchor?.id ?? asset.id,
          blendPath,
          positionMeters: robloxStudsToBlenderMeters(posStuds),
          rotationDeg: anchor?.rotationDeg ?? [0, 0, 0],
        });
      }

      if (placements.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `No built assets with saved .blend snapshots found for ${zoneId ? `zone "${zoneId}"` : "the active layout"}. Run critique_critical_asset on assets first so per-pass .blend snapshots exist.`,
            },
          ],
        };
      }

      const stdout = await blender.executePython(
        buildAssembleZoneSceneScript({
          zoneName: zone?.name ?? layout.worldName,
          placements,
        }),
      );
      return jsonResult({
        ok: true,
        zoneId: zoneId ?? null,
        ...extractEnvelopeJson<Record<string, unknown>>(stdout),
      });
    },
  });

  server.registerTool({
    name: "critique_assembled_scene",
    description:
      "Runs Envelope's Whole-Scene Blender Render Rig (player_eye at spawn or zone viewpoint, hero_three_quarter, opposite_corner, top_floorplan with auto-hidden ceilings + 5.5-stud cyan R15 scale dummy) and sends all 4 renders + layout graph + active style references to Gemini Level-Design Critic.",
    inputSchema: {
      type: "object",
      properties: {
        zoneId: {
          type: "string",
          description: "Optional zone/room ID when critiquing one district/wing assembled via blender_assemble_zone_scene.",
        },
        ceilingHideNames: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra Blender object name substrings to hide during top_floorplan cutaway.",
        },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      if (!layout) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Cannot critique assembled scene before calling declare_world_layout.",
            },
          ],
        };
      }
      const ceilingHideNames = Array.isArray(args.ceilingHideNames)
        ? args.ceilingHideNames.map(String)
        : undefined;
      const zoneId =
        typeof args.zoneId === "string" && args.zoneId.trim() ? args.zoneId.trim() : undefined;
      const result = await scenePipeline.runSceneCritiquePass({
        layout,
        blender,
        config,
        zoneId,
        ceilingHideNames,
      });
      return jsonResult({
        passNumber: result.pass.passNumber,
        zoneId: zoneId ?? null,
        score: result.pass.score,
        verdict: result.pass.verdict,
        summary: result.pass.summary,
        weakPoints: result.pass.weakPoints,
        sceneStats: result.pass.sceneStats,
        webViewerUrl: `http://${config.bridge.host}:${config.bridge.port}/ui`,
        nextAction: result.nextAction,
      });
    },
  });

  // =========================================================================
  // 3. BLENDER-ONLY 3D MODELING & HARD-ENFORCED GEMINI CRITIQUE LOOP
  // =========================================================================

  server.registerTool({
    name: "declare_assets",
    description:
      "MANDATORY before building 3D models in Blender. Declares all 3D assets across all 3 world layers (environment shell, hero props, dressing props), classifies each as 'critical' (hard-enforced 2-3x Gemini visual critique) or 'standard', and binds each to an anchorId from declare_world_layout.",
    inputSchema: {
      type: "object",
      required: ["assets"],
      properties: {
        assets: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "description", "tier"],
            properties: {
              name: { type: "string" },
              description: { type: "string" },
              tier: { type: "string", enum: ["critical", "standard"] },
              role: {
                type: "string",
                enum: ["environment", "hero", "dressing"],
                description: "World layer: environment (room walls/floor/ceiling), hero (focal interactive), or dressing (lights/pipes/signs/clutter).",
              },
              anchorId: {
                type: "string",
                description: "Anchor ID from declare_world_layout for automatic placement in Studio.",
              },
              zoneId: {
                type: "string",
                description: "Zone/room ID from declare_world_layout for per-zone map tracking & assembly.",
              },
              isModularKit: {
                type: "boolean",
                description: "True if this single model will be instanced/scattered 5-100x across the map via studio_place_asset_instances or studio_scatter_zone.",
              },
              blenderObjects: { type: "array", items: { type: "string" } },
              articulatedSubParts: {
                type: "array",
                description:
                  "Interactive moving sub-meshes (doors, levers, hinged covers, valves, dial needles) kept separate with mechanical pivots.",
                items: {
                  type: "object",
                  required: ["objectName", "motionType", "axis", "minRange", "maxRange"],
                  properties: {
                    objectName: { type: "string" },
                    motionType: {
                      type: "string",
                      enum: ["hinge", "spin", "slide", "press", "dial_needle"],
                    },
                    axis: { type: "string", enum: ["X", "Y", "Z"] },
                    minRange: { type: "number" },
                    maxRange: { type: "number" },
                    defaultValue: { type: "number" },
                    interactionLabel: { type: "string" },
                  },
                },
              },
              targetStudSize: {
                type: "array",
                items: { type: "number" },
                minItems: 3,
                maxItems: 3,
                description: "[widthStuds, depthStuds, heightStuds] (1 stud = 0.28 m)",
              },
              styleId: { type: "string" },
            },
          },
        },
      },
    },
    handler: async (args) => {
      const items = (args.assets as DeclareAssetInput[]) ?? [];
      const activeStyle = (await getLivePlaceInfo()).activeStyleId;
      const created = pipeline.declareAssets(items, activeStyle, config);
      return jsonResult({
        declared: created,
        rule: "Build all assets in Blender via blender_execute_python. Critical assets are BLOCKED from export_asset_to_roblox until 2-3 critique_critical_asset passes complete.",
      });
    },
  });

  server.registerTool({
    name: "list_tracked_assets",
    description: "Lists all declared Blender assets, their critique pass counts, scores, and export lock status.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => jsonResult({ assets: pipeline.listAssets() }),
  });

  server.registerTool({
    name: "blender_get_scene_info",
    description: "Inspects the live Blender instance via Blender MCP (objects, materials, active scene).",
    inputSchema: { type: "object", properties: {} },
    handler: async () => jsonResult(await blender.getSceneInfo()),
  });

  server.registerTool({
    name: "blender_execute_python",
    description:
      "Executes Blender Python (bpy) code inside the live Blender MCP session to construct or refine 3D models, materials, UVs, and topology. Remember: 1 Roblox stud = 0.28 m, front faces -Y, bottom-center origin at (0,0,0), scale (1,1,1).",
    inputSchema: {
      type: "object",
      required: ["code"],
      properties: {
        code: { type: "string", description: "Complete bpy Python script to execute in Blender." },
      },
    },
    handler: async (args) => {
      const output = await blender.executePython(String(args.code ?? ""));
      return textResult(output || "Blender Python executed successfully.");
    },
  });

  server.registerTool({
    name: "blender_reset_workspace",
    description:
      "Clears all objects and purges orphan meshes/materials/images in the live Blender scene between hero models so building 20+ hero models never bloats Blender RAM or causes object/material name collisions. Optionally saves a safety .blend backup first.",
    inputSchema: {
      type: "object",
      properties: {
        saveBackupName: {
          type: "string",
          description: "Optional filename stem to save under .envelope/work/backups/<name>.blend before clearing.",
        },
      },
    },
    handler: async (args) => {
      const stem =
        typeof args.saveBackupName === "string" && args.saveBackupName.trim()
          ? args.saveBackupName.trim().replace(/[^a-zA-Z0-9_-]/g, "_")
          : undefined;
      const saveBeforeClearPath = stem
        ? path.join(STATE_DIR, "work", "backups", `${stem}.blend`)
        : undefined;
      const stdout = await blender.executePython(
        buildResetWorkspaceScript({ saveBeforeClearPath }),
      );
      return jsonResult({ ok: true, ...extractEnvelopeJson<Record<string, unknown>>(stdout) });
    },
  });

  server.registerTool({
    name: "blender_rollback_asset_pass",
    description:
      "Restores a tracked asset's saved per-pass .blend snapshot (defaulting to the highest-scoring 'best' pass) back into the live Blender scene. Use whenever a later modeling/baking pass regresses visually.",
    inputSchema: {
      type: "object",
      required: ["assetId"],
      properties: {
        assetId: { type: "string", description: "Asset ID or name from declare_assets." },
        passNumber: {
          type: "string",
          description: "Specific 1-based pass number (e.g. '1', '2') to restore, or 'best' (default) for the highest-scoring clean pass.",
        },
      },
    },
    handler: async (args) => {
      const assetId = String(args.assetId ?? "");
      const rawPass = args.passNumber;
      const numericPass =
        typeof rawPass === "number"
          ? rawPass
          : typeof rawPass === "string" && /^\d+$/.test(rawPass.trim())
            ? Number(rawPass.trim())
            : undefined;
      const passNumber = numericPass ?? "best";
      const res = await pipeline.rollbackAssetPass({ assetId, passNumber, blender });
      return jsonResult({
        ok: true,
        assetId: res.asset.id,
        assetName: res.asset.name,
        restoredPassNumber: res.restoredPassNumber,
        blendSnapshotPath: res.blendSnapshotPath,
        meshObjects: res.meshObjects,
      });
    },
  });

  // =========================================================================
  // 3.5 MILESTONE 7: PARALLEL HEADLESS BLENDER WORKER POOL
  // =========================================================================

  server.registerTool({
    name: "blender_parallel_build_and_critique",
    description:
      "MILESTONE 7 PARALLEL WORKERS: Builds, renders (6 angles via crash-safe CYCLES_CPU), saves per-pass .blend snapshots, and runs Gemini Visual Critique for a BATCH of 2-6 declared hero/environment assets CONCURRENTLY in isolated `blender --background` processes! Much faster than sequential GUI modeling with zero RAM bloat or GPU deadlocks.",
    inputSchema: {
      type: "object",
      required: ["jobs"],
      properties: {
        jobs: {
          type: "array",
          items: {
            type: "object",
            required: ["assetId", "pythonCode"],
            properties: {
              assetId: { type: "string", description: "Declared asset ID or exact name." },
              pythonCode: { type: "string", description: "Complete bpy Python script constructing this model in a clean scene." },
              blenderObjects: { type: "array", items: { type: "string" } },
            },
          },
        },
        maxConcurrency: {
          type: "number",
          description: "Parallel headless Blender processes (1-6, default auto based on CPU cores, typically 2-3).",
        },
      },
    },
    handler: async (args) => {
      const jobs = (args.jobs as HeadlessBuildJobInput[]) ?? [];
      if (jobs.length === 0) {
        return { isError: true, content: [{ type: "text", text: "Provide at least one job in `jobs`." }] };
      }
      const res = await headlessPool.runParallelBuildAndCritique({
        jobs,
        pipeline,
        config,
        maxConcurrency: typeof args.maxConcurrency === "number" ? args.maxConcurrency : undefined,
      });
      return jsonResult({
        ok: res.failed === 0,
        webViewerUrl: `http://${config.bridge.host}:${config.bridge.port}/ui`,
        ...res,
      });
    },
  });

  server.registerTool({
    name: "blender_parallel_refine_and_critique",
    description:
      "MILESTONE 7 PARALLEL WORKERS: Opens each asset's saved `.blend` snapshot concurrently in isolated `blender --background` workers, applies its `refinePythonCode` (fixing Gemini weak points), renders Pass N+1, saves the new `.blend`, runs Gemini Visual Critique + deterministic regression guard, and returns all pass results in parallel.",
    inputSchema: {
      type: "object",
      required: ["jobs"],
      properties: {
        jobs: {
          type: "array",
          items: {
            type: "object",
            required: ["assetId", "refinePythonCode"],
            properties: {
              assetId: { type: "string" },
              refinePythonCode: { type: "string", description: "bpy Python edits applied directly on top of the saved .blend snapshot." },
              fromPass: {
                type: "string",
                description: "'latest' (default), 'best', or a 1-based pass number string like '1' or '2'.",
              },
              blenderObjects: { type: "array", items: { type: "string" } },
            },
          },
        },
        maxConcurrency: { type: "number" },
      },
    },
    handler: async (args) => {
      const rawJobs = (args.jobs as Array<Record<string, unknown>>) ?? [];
      if (rawJobs.length === 0) {
        return { isError: true, content: [{ type: "text", text: "Provide at least one job in `jobs`." }] };
      }
      const jobs: HeadlessRefineJobInput[] = rawJobs.map((j) => {
        const rawFrom = j.fromPass;
        let fromPass: number | "latest" | "best" | undefined;
        if (typeof rawFrom === "number") fromPass = rawFrom;
        else if (typeof rawFrom === "string") {
          const trimmed = rawFrom.trim().toLowerCase();
          if (trimmed === "best" || trimmed === "latest") fromPass = trimmed;
          else if (/^\d+$/.test(trimmed)) fromPass = Number(trimmed);
        }
        return {
          assetId: String(j.assetId ?? ""),
          refinePythonCode: String(j.refinePythonCode ?? ""),
          fromPass,
          blenderObjects: Array.isArray(j.blenderObjects) ? j.blenderObjects.map(String) : undefined,
        };
      });
      const res = await headlessPool.runParallelRefineAndCritique({
        jobs,
        pipeline,
        config,
        maxConcurrency: typeof args.maxConcurrency === "number" ? args.maxConcurrency : undefined,
      });
      return jsonResult({
        ok: res.failed === 0,
        webViewerUrl: `http://${config.bridge.host}:${config.bridge.port}/ui`,
        ...res,
      });
    },
  });

  server.registerTool({
    name: "blender_parallel_bake_and_export",
    description:
      "MILESTONE 7 PARALLEL WORKERS: Enforces the 2-3x critique gate on every critical asset, opens each asset's best `.blend` snapshot concurrently in headless `blender --background` workers, optionally bakes Cycles PBR maps, exports `.glb`/`.fbx` to staging, archives 80+/100 models to `.envelope/library/`, and places all assets/placeholders into Roblox Studio at their declared anchors!",
    inputSchema: {
      type: "object",
      required: ["jobs"],
      properties: {
        jobs: {
          type: "array",
          items: {
            type: "object",
            required: ["assetId"],
            properties: {
              assetId: { type: "string" },
              bakePbr: { type: "boolean", description: "Bake Cycles PBR maps before exporting (default false)." },
              bakeResolution: { type: "number", enum: [512, 1024] },
              bakeSamples: { type: "number" },
              repackUvs: { type: "boolean" },
              format: { type: "string", enum: ["glb", "fbx"] },
              anchorId: { type: "string" },
            },
          },
        },
        maxConcurrency: { type: "number" },
      },
    },
    handler: async (args) => {
      const jobs = (args.jobs as HeadlessExportJobInput[]) ?? [];
      if (jobs.length === 0) {
        return { isError: true, content: [{ type: "text", text: "Provide at least one job in `jobs`." }] };
      }
      const batch = await headlessPool.runParallelBakeAndExport({
        jobs,
        pipeline,
        config,
        maxConcurrency: typeof args.maxConcurrency === "number" ? args.maxConcurrency : undefined,
      });

      const layout = layoutManager.getLayout();
      const defaultParent = layout ? `Workspace.${layout.worldName}` : "Workspace";
      const studioPlacements: Record<string, unknown> = {};

      if (studio.isStudioConnected()) {
        for (const item of batch.results) {
          if (!item.ok) continue;
          const anchor = item.anchorId ? layoutManager.getAnchor(item.anchorId) : undefined;
          const lastPass = item.asset.passes[item.asset.passes.length - 1];
          const sizeStuds =
            lastPass?.meshDiagnostics.dimensionsStuds ?? item.asset.targetStudSize ?? [4, 4, 4];
          const position = anchor?.positionStuds ?? [0, 0, 0];
          const rotationDeg = anchor?.rotationDeg ?? [0, 0, 0];
          const articulationJson =
            item.asset.articulatedSubParts && item.asset.articulatedSubParts.length > 0
              ? JSON.stringify(item.asset.articulatedSubParts)
              : undefined;

          try {
            if (item.importResult.mode === "open_cloud" && item.importResult.robloxAssetId) {
              studioPlacements[item.asset.id] = await studio.sendCommand("insert_roblox_asset", {
                assetId: item.importResult.robloxAssetId,
                name: item.asset.name,
                parentPath: defaultParent,
                position,
                rotationDeg,
                anchorId: item.anchorId,
                articulationJson,
              });
            } else {
              studioPlacements[item.asset.id] = await studio.sendCommand("place_staging_placeholder", {
                name: item.asset.name,
                role: item.asset.role,
                localFilePath: item.importResult.localFilePath,
                sizeStuds,
                parentPath: defaultParent,
                position,
                rotationDeg,
                anchorId: item.anchorId,
                articulationJson,
              });
            }
          } catch (err) {
            studioPlacements[item.asset.id] = {
              warning: err instanceof Error ? err.message : String(err),
            };
          }
        }
      }

      return jsonResult({
        ok: batch.failed === 0,
        completed: batch.completed,
        failed: batch.failed,
        concurrencyUsed: batch.concurrencyUsed,
        results: batch.results.map((r) =>
          r.ok
            ? {
                ok: true,
                assetId: r.asset.id,
                assetName: r.asset.name,
                bakedPbr: r.bakedPbr,
                exportedFilePath: r.importResult.localFilePath,
                archivedLibraryId: r.libraryEntry?.id ?? null,
                studioPlacement: studioPlacements[r.asset.id] ?? { skipped: true },
                durationMs: r.durationMs,
              }
            : r,
        ),
      });
    },
  });

  server.registerTool({
    name: "search_asset_library",
    description:
      "Searches Envelope's local reusable 3D Asset Library (.envelope/library/<styleId>/) for previously built, approved (>=80/100) models matching the active Visual Style Vault so you can reuse proven props instantly via reuse_library_asset instead of remodeling common assets from scratch.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords (e.g. 'bulkhead door', 'desk', 'crate', 'console')." },
        styleId: {
          type: "string",
          description: "Defaults to the active place style so visual styles NEVER mix.",
        },
        role: { type: "string", enum: ["environment", "hero", "dressing"] },
        minScore: { type: "number", description: "Minimum critique score filter (default 0)." },
        limit: { type: "number", description: "Max results (default 15)." },
      },
    },
    handler: async (args) => {
      const styleId =
        typeof args.styleId === "string" && args.styleId.trim()
          ? args.styleId.trim()
          : (await getLivePlaceInfo()).activeStyleId;
      const matches = pipeline.library.search({
        query: typeof args.query === "string" ? args.query : undefined,
        styleId,
        role:
          args.role === "environment" || args.role === "hero" || args.role === "dressing"
            ? (args.role as AssetRole)
            : undefined,
        minScore: typeof args.minScore === "number" ? args.minScore : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
      return jsonResult({
        styleId,
        count: matches.length,
        assets: matches.map((m) => ({
          id: m.id,
          name: m.name,
          role: m.role,
          tier: m.tier,
          score: m.score,
          dimensionsStuds: m.dimensionsStuds,
          triangleCount: m.triangleCount,
          materialCount: m.materialCount,
          tags: m.tags,
          description: m.description,
          hasBlendSource: Boolean(m.blendFilePath),
          previewImagePath: m.previewImagePath ?? null,
        })),
      });
    },
  });

  server.registerTool({
    name: "reuse_library_asset",
    description:
      "Instantly reuses an approved model from search_asset_library: stages its .glb for the current game, marks it exported in AssetPipeline (skipping redundant Blender modeling/critique), and places/anchors it in Roblox Studio.",
    inputSchema: {
      type: "object",
      required: ["libraryAssetId"],
      properties: {
        libraryAssetId: { type: "string", description: "Library entry ID or exact name from search_asset_library." },
        targetName: {
          type: "string",
          description: "Optional name for this instance in the current game (e.g. 'OfficeDesk_North').",
        },
        anchorId: {
          type: "string",
          description: "Optional anchorId from declare_world_layout for automatic placement in Studio.",
        },
        role: { type: "string", enum: ["environment", "hero", "dressing"] },
        parentPath: { type: "string" },
        position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
        rotationDeg: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
      },
    },
    handler: async (args) => {
      const activeStyle = (await getLivePlaceInfo()).activeStyleId;
      const entry = pipeline.library.getEntry(String(args.libraryAssetId ?? ""), activeStyle);
      if (!entry) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Library asset "${args.libraryAssetId}" not found in style "${activeStyle}". Call search_asset_library first.`,
            },
          ],
        };
      }

      const layout = layoutManager.getLayout();
      const resolvedAnchorId =
        typeof args.anchorId === "string" && args.anchorId.trim() ? args.anchorId.trim() : undefined;
      const anchor = resolvedAnchorId ? layoutManager.getAnchor(resolvedAnchorId) : undefined;

      const { asset, importResult } = await pipeline.reuseFromLibrary({
        entry,
        targetName: typeof args.targetName === "string" ? args.targetName : undefined,
        anchorId: resolvedAnchorId,
        role:
          args.role === "environment" || args.role === "hero" || args.role === "dressing"
            ? (args.role as AssetRole)
            : undefined,
        config,
      });

      const defaultParent = layout ? `Workspace.${layout.worldName}` : "Workspace";
      const parentPath = typeof args.parentPath === "string" ? args.parentPath : defaultParent;
      const position = Array.isArray(args.position)
        ? args.position
        : (anchor?.positionStuds ?? [0, 0, 0]);
      const rotationDeg = Array.isArray(args.rotationDeg)
        ? args.rotationDeg
        : (anchor?.rotationDeg ?? [0, 0, 0]);
      const articulationJson =
        asset.articulatedSubParts && asset.articulatedSubParts.length > 0
          ? JSON.stringify(asset.articulatedSubParts)
          : undefined;

      let studioPlacement: unknown = { skipped: true, reason: "Studio plugin not connected" };
      if (studio.isStudioConnected()) {
        try {
          if (importResult.mode === "open_cloud" && importResult.robloxAssetId) {
            studioPlacement = await studio.sendCommand("insert_roblox_asset", {
              assetId: importResult.robloxAssetId,
              name: asset.name,
              parentPath,
              position,
              rotationDeg,
              anchorId: resolvedAnchorId,
              articulationJson,
            });
          } else {
            studioPlacement = await studio.sendCommand("place_staging_placeholder", {
              name: asset.name,
              role: asset.role,
              localFilePath: importResult.localFilePath,
              sizeStuds: entry.dimensionsStuds,
              parentPath,
              position,
              rotationDeg,
              anchorId: resolvedAnchorId,
              articulationJson,
            });
          }
        } catch (err) {
          studioPlacement = {
            warning: err instanceof Error ? err.message : String(err),
          };
        }
      }

      return jsonResult({
        ok: true,
        reusedFromLibrary: entry.id,
        assetId: asset.id,
        assetName: asset.name,
        anchorUsed: anchor?.id ?? null,
        importResult,
        studioPlacement,
      });
    },
  });

  server.registerTool({
    name: "blender_set_subpart_pivot",
    description:
      "Deterministically moves a Blender MESH object's mechanical origin/pivot (e.g. hinge edge, lever base, wheel center) without moving its visible geometry. Use on every articulated sub-part so doors, covers, levers, and dials rotate cleanly in Roblox.",
    inputSchema: {
      type: "object",
      required: ["objectName", "mode"],
      properties: {
        objectName: { type: "string" },
        mode: {
          type: "string",
          enum: [
            "bottom_center",
            "center",
            "top_center",
            "back_bottom_hinge",
            "back_top_hinge",
            "left_hinge",
            "right_hinge",
            "custom_meters",
          ],
        },
        customMeters: {
          type: "array",
          items: { type: "number" },
          minItems: 3,
          maxItems: 3,
          description: "World [x, y, z] pivot in meters when mode='custom_meters'.",
        },
      },
    },
    handler: async (args) => {
      const script = buildSetSubpartPivotScript({
        objectName: String(args.objectName ?? ""),
        mode: String(args.mode ?? "center") as PivotPresetMode,
        customMeters: Array.isArray(args.customMeters)
          ? (args.customMeters.map(Number) as [number, number, number])
          : undefined,
      });
      const stdout = await blender.executePython(script);
      return jsonResult(extractEnvelopeJson(stdout));
    },
  });

  server.registerTool({
    name: "blender_validate_articulation",
    description:
      "Validates all declared articulated moving sub-parts in Blender (checks each exists as a separate MESH, scale is (1,1,1), and pivot sits on/near its geometry rather than stranded at world origin).",
    inputSchema: {
      type: "object",
      properties: {
        assetId: { type: "string", description: "Asset ID or name whose articulatedSubParts should be audited." },
        subParts: {
          type: "array",
          description: "Optional explicit subParts array if validating before declare_assets.",
          items: {
            type: "object",
            properties: {
              objectName: { type: "string" },
              motionType: { type: "string", enum: ["hinge", "spin", "slide", "press", "dial_needle"] },
              axis: { type: "string", enum: ["X", "Y", "Z"] },
              minRange: { type: "number" },
              maxRange: { type: "number" },
            },
          },
        },
      },
    },
    handler: async (args) => {
      let subParts: ArticulatedSubPartSpec[] = [];
      if (typeof args.assetId === "string" && args.assetId.trim()) {
        const asset = pipeline.getAsset(args.assetId.trim());
        if (!asset) {
          throw new Error(`Unknown asset: ${args.assetId}`);
        }
        subParts = asset.articulatedSubParts ?? [];
      } else if (Array.isArray(args.subParts)) {
        subParts = args.subParts as ArticulatedSubPartSpec[];
      }
      if (subParts.length === 0) {
        return jsonResult({ ok: true, checks: [], note: "No articulatedSubParts declared for this asset." });
      }
      const stdout = await blender.executePython(buildValidateArticulationScript(subParts));
      return jsonResult(extractEnvelopeJson(stdout));
    },
  });

  server.registerTool({
    name: "blender_apply_pbr_preset",
    description:
      "Multi-material-SAFE procedural PBR shader applicator (adds crevice AO, roughness breakup, and micro-bump). NEVER wipes multi-material meshes by default! Use upgradeAllMaterialSlots=true to enhance EVERY existing material slot while keeping all per-face colors/metals intact, OR pass targetMaterialName to upgrade ONE named material slot in-place.",
    inputSchema: {
      type: "object",
      required: ["objectNames", "preset"],
      properties: {
        objectNames: { type: "array", items: { type: "string" } },
        preset: { type: "string", enum: PBR_PRESET_NAMES },
        targetMaterialName: {
          type: "string",
          description: "Upgrade ONLY this existing named material slot in-place (preserves all other materials on multi-material meshes).",
        },
        upgradeAllMaterialSlots: {
          type: "boolean",
          description: "Recommended for multi-material hero props: enhances ALL existing opaque material slots independently with wear/AO/bump while preserving every slot's distinct color and metalness!",
        },
        overwriteMultiMaterial: {
          type: "boolean",
          description: "Must be explicitly true to replace all slots on a multi-material mesh with one single material (normally false).",
        },
        materialName: { type: "string" },
        baseColorHex: { type: "string", description: "Optional override hex e.g. '#7C3236'." },
        wearIntensity: { type: "number", description: "0.0 (clean) to 1.0 (heavily weathered). Default 0.35." },
        noiseScale: { type: "number", description: "Procedural grain frequency (default 12)." },
      },
    },
    handler: async (args) => {
      const script = buildApplyPbrPresetScript({
        objectNames: Array.isArray(args.objectNames) ? args.objectNames.map(String) : [],
        preset: String(args.preset ?? "brushed_steel") as PbrPresetName,
        targetMaterialName:
          typeof args.targetMaterialName === "string" ? args.targetMaterialName : undefined,
        upgradeAllMaterialSlots: Boolean(args.upgradeAllMaterialSlots),
        overwriteMultiMaterial: Boolean(args.overwriteMultiMaterial),
        materialName: typeof args.materialName === "string" ? args.materialName : undefined,
        baseColorHex: typeof args.baseColorHex === "string" ? args.baseColorHex : undefined,
        wearIntensity: typeof args.wearIntensity === "number" ? args.wearIntensity : undefined,
        noiseScale: typeof args.noiseScale === "number" ? args.noiseScale : undefined,
      });
      const stdout = await blender.executePython(script);
      return jsonResult(extractEnvelopeJson(stdout));
    },
  });

  server.registerTool({
    name: "blender_bake_pbr_textures",
    description:
      "Bakes procedural Blender shaders into Roblox-safe 512/1024px PNG PBR maps (BaseColor+AO, Roughness, Metallic, OpenGL Normal) using Cycles Emission-routing (so metals never bake black!), packs them, and rewires an export-ready Principled BSDF material for GLB/SurfaceAppearance export.",
    inputSchema: {
      type: "object",
      required: ["assetId"],
      properties: {
        assetId: { type: "string", description: "Asset ID or name from declare_assets." },
        objectNames: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of Blender mesh objects to bake (defaults to asset.blenderObjects; omit glass/emissive panes if keeping separate).",
        },
        resolution: { type: "number", enum: [512, 1024], description: "Texture size (default 1024)." },
        samples: { type: "number", description: "Cycles bake samples (default 16)." },
        repackUvs: { type: "boolean", description: "Set true to auto-pack Smart UVs across all baked objects into one atlas." },
      },
    },
    handler: async (args) => {
      const assetId = String(args.assetId ?? "");
      const asset = pipeline.getAsset(assetId);
      if (!asset) {
        throw new Error(`Unknown asset "${assetId}". Declare the asset first with declare_assets.`);
      }
      const objectNames =
        Array.isArray(args.objectNames) && args.objectNames.length > 0
          ? args.objectNames.map(String)
          : asset.blenderObjects;
      if (objectNames.length === 0) {
        throw new Error("Provide objectNames (or ensure blenderObjects are set on the asset) before baking.");
      }

      const outputDir = path.join(STATE_DIR, "bakes", asset.id);
      const resolution = Number(args.resolution) === 512 ? 512 : 1024;
      const script = buildBakePbrTexturesScript({
        assetName: asset.name,
        objectNames,
        outputDir,
        resolution,
        samples: typeof args.samples === "number" ? args.samples : 16,
        repackUvs: Boolean(args.repackUvs),
      });

      const stdout = await blender.executePython(script);
      const bakeOut = extractEnvelopeJson<{
        resolution: number;
        outputDir: string;
        objectsBaked: string[];
        bakedMaterial: string;
        maps: { baseColor: string; roughness: string; metallic: string; normal: string };
      }>(stdout);

      pipeline.recordPbrBake(asset.id, {
        bakedAt: new Date().toISOString(),
        resolution: bakeOut.resolution,
        outputDir: bakeOut.outputDir,
        objectsBaked: bakeOut.objectsBaked,
        maps: bakeOut.maps,
      });

      return jsonResult({
        ok: true,
        assetId: asset.id,
        ...bakeOut,
        note: "Baked PBR PNG maps are packed and wired into Principled BSDF. export_asset_to_roblox (.glb) will embed full Roblox SurfaceAppearance textures automatically.",
      });
    },
  });

  server.registerTool({
    name: "studio_install_articulation_runtime",
    description:
      "Installs Envelope's typed --!strict Luau ArticulatedPropController ModuleScript at ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController (wrapped in Undo) so game scripts can smoothly animate hinged covers, levers, doors, valves, and dial needles via TweenService.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const res = await studio.sendCommand("write_script", {
        path: "ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController",
        className: "ModuleScript",
        source: ARTICULATED_PROP_CONTROLLER_LUAU,
      });
      return jsonResult({
        ok: true,
        modulePath: "ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController",
        result: res,
      });
    },
  });

  server.registerTool({
    name: "studio_install_game_feel_runtime",
    description:
      "MILESTONE 4: Installs Envelope's reusable --!strict Game-Feel Luau modules into ReplicatedStorage.EnvelopeRuntime (JuiceController for trauma camera shake/FOV/flash/strobes, VfxEmitterLib for 7 particle+light presets, AudioController for spatial/UI/ambient audio with pitch jitter, and RoundLoopManager for complete Lobby->Countdown->Active->Ended->Reset loops with leaderstats).",
    inputSchema: {
      type: "object",
      properties: {
        modules: {
          type: "array",
          items: { type: "string", enum: GAME_FEEL_MODULE_NAMES },
          description: "Optional subset to install; defaults to installing all 4 modules.",
        },
      },
    },
    handler: async (args) => {
      const selected: GameFeelModuleName[] =
        Array.isArray(args.modules) && args.modules.length > 0
          ? (args.modules
              .map(String)
              .filter((m): m is GameFeelModuleName =>
                GAME_FEEL_MODULE_NAMES.includes(m as GameFeelModuleName),
              ))
          : GAME_FEEL_MODULE_NAMES;

      const installed: Array<{ module: string; path: string; result: unknown }> = [];
      for (const modName of selected) {
        const modPath = `ReplicatedStorage.EnvelopeRuntime.${modName}`;
        const result = await studio.sendCommand("write_script", {
          path: modPath,
          className: "ModuleScript",
          source: GAME_FEEL_MODULES[modName],
        });
        installed.push({ module: modName, path: modPath, result });
      }
      return jsonResult({
        ok: true,
        installedCount: installed.length,
        installed,
      });
    },
  });

  server.registerTool({
    name: "studio_spawn_vfx_preset",
    description:
      "MILESTONE 4: Spawns a ready-to-use Roblox VFX particle/light preset (sparks, steam_vent, smoke_plume, energy_glow, fire_burst, warning_strobe, dust_motes) attached to an existing Studio instance, a declared anchorId, or explicit world coordinates (wrapped in Undo).",
    inputSchema: {
      type: "object",
      required: ["preset"],
      properties: {
        preset: { type: "string", enum: VFX_PRESET_NAMES },
        name: { type: "string", description: "Optional custom attachment/host name." },
        targetPath: {
          type: "string",
          description: "Optional existing Studio instance path (e.g. Workspace.ReactorFacility.ReactorCoreChamber) to attach directly onto.",
        },
        anchorId: {
          type: "string",
          description: "Optional anchorId from declare_world_layout to auto-resolve world position.",
        },
        parentPath: {
          type: "string",
          description: "Parent folder when spawning a standalone VFX host Part (defaults to Workspace.<WorldName>.Vfx or Workspace.Vfx).",
        },
        position: {
          type: "array",
          items: { type: "number" },
          minItems: 3,
          maxItems: 3,
          description: "[x, y, z] world position in studs (auto-filled when anchorId is given).",
        },
        colorRgb: {
          type: "array",
          items: { type: "number" },
          minItems: 3,
          maxItems: 3,
          description: "Optional [r, g, b] 0-255 color override.",
        },
        scale: { type: "number", description: "Scale multiplier (default 1.0)." },
        enabled: { type: "boolean", description: "Whether the emitter/light starts enabled (default true)." },
      },
    },
    handler: async (args) => {
      const layout = layoutManager.getLayout();
      const anchorId = typeof args.anchorId === "string" && args.anchorId.trim() ? args.anchorId.trim() : undefined;
      const anchor = anchorId ? layoutManager.getAnchor(anchorId) : undefined;
      const defaultParent = layout ? `Workspace.${layout.worldName}.Vfx` : "Workspace.Vfx";

      const result = await studio.sendCommand("spawn_vfx_preset", {
        preset: String(args.preset ?? "dust_motes"),
        name: typeof args.name === "string" ? args.name : undefined,
        targetPath: typeof args.targetPath === "string" ? args.targetPath : undefined,
        anchorId,
        parentPath: typeof args.parentPath === "string" ? args.parentPath : defaultParent,
        position: Array.isArray(args.position) ? args.position : (anchor?.positionStuds ?? [0, 4, 0]),
        colorRgb: Array.isArray(args.colorRgb) ? args.colorRgb : undefined,
        scale: typeof args.scale === "number" ? args.scale : 1,
        enabled: typeof args.enabled === "boolean" ? args.enabled : true,
      });
      return jsonResult({ ok: true, preset: args.preset, anchorUsed: anchor?.id ?? null, result });
    },
  });

  server.registerTool({
    name: "critique_critical_asset",
    description:
      "Runs Envelope's deterministic 6-angle Blender render rig (front, back, side_right, three_quarter, top, wireframe) + Roblox mesh hygiene audit, sends all renders + active style reference images to Gemini Visual Critic, and returns every weak point with exact Blender fix instructions. Must be called 2-3 times on critical assets before exporting.",
    inputSchema: {
      type: "object",
      required: ["assetId"],
      properties: {
        assetId: { type: "string", description: "Asset ID or name returned by declare_assets." },
        blenderObjects: {
          type: "array",
          items: { type: "string" },
          description: "Exact Blender MESH object names belonging to this asset.",
        },
      },
    },
    handler: async (args) => {
      const assetId = String(args.assetId ?? "");
      const blenderObjects = Array.isArray(args.blenderObjects)
        ? args.blenderObjects.map(String)
        : undefined;
      const result = await pipeline.runCritiquePass({
        assetId,
        blenderObjects,
        blender,
        config,
      });
      return jsonResult({
        assetId: result.asset.id,
        assetName: result.asset.name,
        status: result.asset.status,
        passNumber: result.pass.passNumber,
        bestPassNumber: result.asset.bestPassNumber ?? result.pass.passNumber,
        minPassesRequired: result.asset.minPassesRequired,
        maxPassesAllowed: result.asset.maxPassesAllowed,
        score: result.pass.score,
        verdict: result.pass.verdict,
        summary: result.pass.summary,
        weakPoints: result.pass.weakPoints,
        meshDiagnostics: result.pass.meshDiagnostics,
        blendSnapshotPath: result.pass.blendSnapshotPath ?? null,
        regressedFromPass: result.pass.regressedFromPass ?? null,
        regressionReason: result.pass.regressionReason ?? null,
        autoRolledBackToPass: result.pass.autoRolledBackToPass ?? null,
        webViewerUrl: `http://${config.bridge.host}:${config.bridge.port}/ui`,
        nextAction: result.nextAction,
      });
    },
  });

  server.registerTool({
    name: "export_asset_to_roblox",
    description:
      "Exports a Blender asset (.glb or .fbx), uploads via Roblox Open Cloud Assets API (or stages locally when unconfigured), and inserts/places it (or a sized placeholder) into Roblox Studio. Supports anchorId from declare_world_layout for exact snapping! HARD-BLOCKED on critical assets until 2-3 Gemini critique passes succeed.",
    inputSchema: {
      type: "object",
      required: ["assetId"],
      properties: {
        assetId: { type: "string" },
        format: { type: "string", enum: ["glb", "fbx"], description: "Defaults to glb." },
        anchorId: {
          type: "string",
          description: "Optional anchor ID from declare_world_layout (auto-resolves position, rotationDeg, and Workspace.<WorldName> parentPath).",
        },
        parentPath: { type: "string", description: "Roblox Studio parent path (defaults to Workspace.<WorldName> if layout exists, else Workspace)." },
        position: {
          type: "array",
          items: { type: "number" },
          minItems: 3,
          maxItems: 3,
          description: "[x, y, z] position in studs in Roblox Studio (auto-filled when anchorId is used).",
        },
        rotationDeg: {
          type: "array",
          items: { type: "number" },
          minItems: 3,
          maxItems: 3,
          description: "[rx, ry, rz] Euler rotation in degrees.",
        },
      },
    },
    handler: async (args) => {
      const assetId = String(args.assetId ?? "");
      const format = args.format === "fbx" ? "fbx" : "glb";
      const { asset, importResult, libraryEntry } = await pipeline.exportToRoblox({
        assetId,
        format,
        blender,
        config,
      });

      const layout = layoutManager.getLayout();
      const resolvedAnchorId =
        typeof args.anchorId === "string" && args.anchorId.trim()
          ? args.anchorId.trim()
          : asset.anchorId;
      const anchor = resolvedAnchorId ? layoutManager.getAnchor(resolvedAnchorId) : undefined;

      const lastPass = asset.passes[asset.passes.length - 1];
      const sizeStuds = lastPass?.meshDiagnostics.dimensionsStuds ?? asset.targetStudSize ?? [4, 4, 4];
      const defaultParent = layout ? `Workspace.${layout.worldName}` : "Workspace";
      const parentPath = typeof args.parentPath === "string" ? args.parentPath : defaultParent;
      const position = Array.isArray(args.position)
        ? args.position
        : (anchor?.positionStuds ?? [0, 0, 0]);
      const rotationDeg = Array.isArray(args.rotationDeg)
        ? args.rotationDeg
        : (anchor?.rotationDeg ?? [0, 0, 0]);

      const articulationJson =
        asset.articulatedSubParts && asset.articulatedSubParts.length > 0
          ? JSON.stringify(asset.articulatedSubParts)
          : undefined;

      let studioPlacement: unknown = { skipped: true, reason: "Studio plugin not connected" };
      if (studio.isStudioConnected()) {
        try {
          if (importResult.mode === "open_cloud" && importResult.robloxAssetId) {
            studioPlacement = await studio.sendCommand("insert_roblox_asset", {
              assetId: importResult.robloxAssetId,
              name: asset.name,
              parentPath,
              position,
              rotationDeg,
              anchorId: resolvedAnchorId,
              articulationJson,
            });
          } else {
            studioPlacement = await studio.sendCommand("place_staging_placeholder", {
              name: asset.name,
              role: asset.role,
              localFilePath: importResult.localFilePath,
              sizeStuds,
              parentPath,
              position,
              rotationDeg,
              anchorId: resolvedAnchorId,
              articulationJson,
            });
          }
        } catch (err) {
          studioPlacement = {
            warning: err instanceof Error ? err.message : String(err),
          };
        }
      }

      return jsonResult({
        ok: true,
        assetId: asset.id,
        assetName: asset.name,
        anchorUsed: anchor?.id ?? null,
        archivedLibraryId: libraryEntry?.id ?? null,
        importResult,
        studioPlacement,
      });
    },
  });

  // =========================================================================
  // 3. ROBLOX STUDIO MCP TOOLS (UNDO-WRAPPED, SCENE + SCRIPTS + LIGHTING)
  // =========================================================================

  server.registerTool({
    name: "studio_get_snapshot",
    description:
      "Requests a fresh Smart Studio Snapshot from the connected Roblox Studio plugin (Selection, bounded DataModel tree, Script index, Lighting, and recent Output logs).",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const data = await studio.sendCommand("get_snapshot", {});
      return jsonResult(data);
    },
  });

  server.registerTool({
    name: "studio_search_instances",
    description: "Searches the live Roblox Studio DataModel by name substring and/or ClassName.",
    inputSchema: {
      type: "object",
      properties: {
        nameContains: { type: "string" },
        className: { type: "string" },
        rootPath: { type: "string", description: "Optional service/path root (default: game)." },
        limit: { type: "number" },
      },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("search_instances", args)),
  });

  server.registerTool({
    name: "studio_create_instance",
    description:
      "Creates a Roblox Studio instance (Folder, Script, LocalScript, ModuleScript, RemoteEvent, ScreenGui, Frame, PointLight, etc.) wrapped in a ChangeHistoryService Undo recording. DO NOT use this to build 3D models out of Parts — use Blender MCP!",
    inputSchema: {
      type: "object",
      required: ["className", "parentPath"],
      properties: {
        className: { type: "string" },
        name: { type: "string" },
        parentPath: { type: "string" },
        properties: { type: "object" },
        attributes: { type: "object" },
      },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("create_instance", args)),
  });

  server.registerTool({
    name: "studio_set_properties",
    description:
      "Updates properties or attributes on an existing Roblox Studio instance (wrapped in ChangeHistoryService Undo).",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: {
        path: { type: "string", description: "Dot-separated path e.g. Workspace.SpawnLocation or StarterGui.ShopGui" },
        properties: { type: "object" },
        attributes: { type: "object" },
      },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("set_properties", args)),
  });

  server.registerTool({
    name: "studio_delete_instance",
    description:
      "Deletes a non-protected Roblox Studio instance (wrapped in ChangeHistoryService Undo so Ctrl+Z restores it).",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: { path: { type: "string" } },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("delete_instance", args)),
  });

  server.registerTool({
    name: "studio_read_script",
    description: "Reads the full Luau source code of a Script, LocalScript, or ModuleScript in Roblox Studio.",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: { path: { type: "string" } },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("read_script", args)),
  });

  server.registerTool({
    name: "studio_write_script",
    description:
      "Writes or creates a Luau Script/LocalScript/ModuleScript in Roblox Studio (wrapped in ChangeHistoryService Undo). Runs a fast pre-write static Luau syntax guard (catches unclosed blocks/brackets/strings, shell 'fi', Python 'elif', C/JS '!=', '&&', '||') BEFORE touching Studio. Always read existing scripts first and use --!strict.",
    inputSchema: {
      type: "object",
      required: ["path", "source"],
      properties: {
        path: { type: "string" },
        className: {
          type: "string",
          enum: ["Script", "LocalScript", "ModuleScript"],
          description: "Used if creating a new script at this path.",
        },
        source: { type: "string" },
        skipSyntaxCheck: {
          type: "boolean",
          description: "Optional escape hatch (normally false) to bypass the static Luau syntax guard.",
        },
      },
    },
    handler: async (args) => {
      const source = String(args.source ?? "");
      if (!args.skipSyntaxCheck) {
        const validation = validateLuauSyntax(source);
        if (!validation.ok) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    rejected: true,
                    reason:
                      "PRE-WRITE LUAU SYNTAX GUARD BLOCKED WRITE: Fix these Luau syntax errors before writing to Roblox Studio.",
                    path: args.path,
                    issues: validation.issues,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
      }
      return jsonResult(
        await studio.sendCommand("write_script", {
          path: args.path,
          className: args.className,
          source,
        }),
      );
    },
  });

  server.registerTool({
    name: "studio_patch_script",
    description:
      "Applies an exact target->replacement edit inside an existing Luau script (wrapped in ChangeHistoryService Undo).",
    inputSchema: {
      type: "object",
      required: ["path", "target", "replacement"],
      properties: {
        path: { type: "string" },
        target: { type: "string" },
        replacement: { type: "string" },
      },
    },
    handler: async (args) => jsonResult(await studio.sendCommand("patch_script", args)),
  });

  server.registerTool({
    name: "studio_apply_style_lighting",
    description:
      "Applies the exact Lighting, Atmosphere, ColorCorrection, and Bloom preset from the active Visual Style Vault to Roblox Studio (wrapped in Undo).",
    inputSchema: {
      type: "object",
      properties: {
        styleId: { type: "string", description: "Defaults to active place style." },
      },
    },
    handler: async (args) => {
      const styleId =
        typeof args.styleId === "string" && args.styleId.trim()
          ? args.styleId.trim()
          : (await getLivePlaceInfo()).activeStyleId;
      const doc = vault.loadActiveStyle(styleId, []);
      const res = await studio.sendCommand("apply_lighting_preset", {
        styleId,
        preset: doc.lightingPreset,
      });
      return jsonResult({ ok: true, styleId, result: res });
    },
  });

  server.registerTool({
    name: "studio_autoswap_imported_meshes",
    description:
      "MILESTONE 5: Matches locally imported .glb/.fbx meshes in Roblox Studio Workspace against all _ImportPlaceholder boxes, snaps each mesh flush to exact placeholder floor CFrame + rotationDeg, anchors all MeshParts, transfers EnvelopeAnchorId + EnvelopeArticulationJson + attached VFX, and deletes the replaced placeholders (wrapped in one Undo step).",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const result = await studio.sendCommand("autoswap_imported_meshes", {});
      return jsonResult({ ok: true, result });
    },
  });

  server.registerTool({
    name: "studio_get_output_logs",
    description: "Returns recent Roblox Studio Output console logs (Errors, Warnings, Info, Print output).",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max log entries to return (default 50)." },
      },
    },
    handler: async (args) => {
      const limit = Number(args.limit ?? 50);
      const data = await studio.sendCommand("get_output_logs", { limit });
      return jsonResult(data);
    },
  });

  server.registerTool({
    name: "studio_run_luau",
    description:
      "OPT-IN ONLY: Executes a Luau snippet inside Roblox Studio Edit mode for inspection/verification. Blocked unless roblox.allowLuauExecution is enabled in Settings.",
    inputSchema: {
      type: "object",
      required: ["code"],
      properties: { code: { type: "string" } },
    },
    handler: async (args) => {
      if (!config.roblox.allowLuauExecution) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "BLOCKED: studio_run_luau is disabled by default. Enable 'Allow Luau Execution' in the Envelope Studio Settings tab (or envelope.config.json) to use it.",
            },
          ],
        };
      }
      return jsonResult(await studio.sendCommand("run_luau", { code: String(args.code ?? "") }));
    },
  });

  server.registerTool({
    name: "studio_run_playtest",
    description:
      "OPT-IN ONLY: Triggers a short Studio playtest check and captures Output errors. Blocked unless roblox.allowPlaytestVerification is enabled in Settings.",
    inputSchema: {
      type: "object",
      properties: {
        durationSeconds: { type: "number", description: "Seconds to run before stopping (default 5)." },
      },
    },
    handler: async (args) => {
      if (!config.roblox.allowPlaytestVerification) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "BLOCKED: studio_run_playtest is disabled by default. Enable 'Allow Playtest Verification' in Envelope Settings to use it.",
            },
          ],
        };
      }
      return jsonResult(
        await studio.sendCommand("run_playtest", {
          durationSeconds: Math.min(20, Math.max(2, Number(args.durationSeconds ?? 5))),
        }),
      );
    },
  });

  // =========================================================================
  // 4. EXTERNAL MCP HOST HANDOFF TOOL (ANTIGRAVITY IDE / CLAUDE DESKTOP)
  // =========================================================================

  server.registerTool({
    name: "get_pending_studio_prompt",
    description:
      "When Envelope's runner profile is set to 'external-mcp', retrieves the next accepted (or original) prompt queued from the Roblox Studio GUI plugin.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      if (studio.popNextExternalPrompt) {
        return jsonResult(await studio.popNextExternalPrompt());
      }
      const next = runners.popNextExternalPrompt();
      if (!next) {
        return jsonResult({ hasPendingPrompt: false });
      }
      return jsonResult({ hasPendingPrompt: true, prompt: next });
    },
  });

  // =========================================================================
  // 5. MCP RESOURCES (Active Style + Atomic Notes)
  // =========================================================================

  server.registerResource({
    uri: "envelope://style/active",
    name: "Active Visual Style Vault",
    description: "Only the currently place-locked Visual Style Vault notes.",
    mimeType: "text/markdown",
    read: async () => vault.formatStyleForPrompt((await getLivePlaceInfo()).activeStyleId),
  });

  for (const note of vault.listAtomicNotes()) {
    server.registerResource({
      uri: `envelope://notes/${note.id}`,
      name: note.title,
      description: note.summary,
      mimeType: "text/markdown",
      read: async () => vault.readAtomicNote(note.id).content,
    });
  }

  // Annotate read-only vs local mutating tools so ChatGPT Developer Mode & MCP clients
  // skip unnecessary confirmation prompts on read-only queries.
  const READ_ONLY_TOOLS = new Set([
    "list_style_vaults",
    "get_active_style_vault",
    "get_style_references",
    "search_atomic_notes",
    "read_atomic_note",
    "get_game_plan_status",
    "get_next_phase_brief",
    "get_world_layout",
    "list_tracked_assets",
    "blender_get_scene_info",
    "blender_validate_articulation",
    "search_asset_library",
    "studio_get_snapshot",
    "studio_search_instances",
    "studio_read_script",
    "studio_get_output_logs",
    "studio_audit_map",
    "studio_verify_game_integrity",
    "get_pending_studio_prompt",
  ]);
  for (const tool of server.getToolDefinitions()) {
    server.setToolAnnotations(tool.name, {
      readOnlyHint: READ_ONLY_TOOLS.has(tool.name),
      destructiveHint: tool.name === "studio_delete_instance" || tool.name === "blender_reset_workspace",
      openWorldHint: false,
    });
  }

  return server;
}
