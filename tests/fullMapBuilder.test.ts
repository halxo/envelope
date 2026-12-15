import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetLibrary } from "../src/blender/assetLibrary.ts";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "../src/blender/renderRigScript.ts";
import { buildAssembleZoneSceneScript } from "../src/blender/sceneRigScript.ts";
import { PROJECT_ROOT, createDefaultConfig } from "../src/core/config.ts";
import { SessionStore } from "../src/core/sessions.ts";
import type { AssetCritic } from "../src/gemini/assetCritic.ts";
import { createEnvelopeMcpServer } from "../src/mcp/server.ts";
import type { StudioCommandDispatcher } from "../src/roblox/studioBridge.ts";
import { RunnerManager } from "../src/runners/runnerManager.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";
import { GameDirector } from "../src/world/gameDirector.ts";
import { LayoutManager, validateLayoutGraph } from "../src/world/layoutManager.ts";

test("Multi-zone layout validation enforces BFS reachability, non-overlapping buildings, and R15 walkable slopes", () => {
  // 1. Disconnected zone MUST fail BFS reachability
  const disconnected = validateLayoutGraph({
    settingType: "hybrid",
    rooms: [
      { id: "hub", name: "Courtyard", zoneType: "courtyard", centerStuds: [0, 0, 0], sizeStuds: [60, 60, 20] },
      { id: "bldg_a", name: "Main Hall", zoneType: "building", centerStuds: [0, 0, -55], sizeStuds: [40, 30, 16] },
      { id: "island_b", name: "Isolated Bunker", zoneType: "building", centerStuds: [90, 0, 0], sizeStuds: [30, 30, 14] },
    ],
    connections: [
      { id: "c1", fromRoomId: "hub", toRoomId: "bldg_a", kind: "road", widthStuds: 10 },
    ],
    spawnPoint: { roomId: "hub", positionStuds: [0, 0, 15], lookAtStuds: [0, 4, -40] },
    anchors: [],
  });
  assert.ok(disconnected.some((i) => i.severity === "error" && i.code === "UNREACHABLE_ZONE" && i.target === "island_b"));

  // 2. Overlapping enclosed buildings MUST fail overlap check
  const overlapped = validateLayoutGraph({
    settingType: "indoor",
    rooms: [
      { id: "r1", name: "Wing A", zoneType: "building", centerStuds: [0, 0, 0], sizeStuds: [30, 30, 14] },
      { id: "r2", name: "Wing B", zoneType: "building", centerStuds: [10, 0, 0], sizeStuds: [30, 30, 14] },
    ],
    connections: [{ id: "d1", fromRoomId: "r1", toRoomId: "r2", kind: "doorway", widthStuds: 6 }],
    spawnPoint: { roomId: "r1", positionStuds: [-5, 0, 0], lookAtStuds: [5, 3, 0] },
    anchors: [],
  });
  assert.ok(overlapped.some((i) => i.severity === "error" && i.code === "ZONES_OVERLAP"));

  // 3. Steep ramp (>42 deg) MUST fail slope check
  const steep = validateLayoutGraph({
    settingType: "hybrid",
    rooms: [
      { id: "low", name: "Lower Yard", zoneType: "courtyard", centerStuds: [0, 0, 0], sizeStuds: [40, 40, 20] },
      { id: "high", name: "Lookout Tower", zoneType: "rooftop", centerStuds: [0, 20, -30], sizeStuds: [20, 20, 12] },
    ],
    connections: [
      {
        id: "steep_ramp",
        fromRoomId: "low",
        toRoomId: "high",
        kind: "ramp",
        widthStuds: 6,
        waypointsStuds: [
          [0, 0, -15],
          [0, 20, -20], // 20 studs rise over 5 studs run (~76 deg!)
        ],
      },
    ],
    spawnPoint: { roomId: "low", positionStuds: [0, 0, 10], lookAtStuds: [0, 4, -15] },
    anchors: [],
  });
  assert.ok(steep.some((i) => i.severity === "error" && i.code === "STEEP_ELEVATION_SLOPE"));
});

test("Full-Map MCP tools orchestrate multi-zone terrain, paths, 1-to-many instancing, scatter, zone assembly, and audit", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-fullmap-"));
  try {
    const config = createDefaultConfig();
    const vault = new VaultManager(path.join(PROJECT_ROOT, "vault"));
    const layoutManager = new LayoutManager(path.join(tmp, "layout.json"));
    const gameDirector = new GameDirector(path.join(tmp, "game-plan.json"));
    const pipeline = new AssetPipeline({} as AssetCritic, {
      storePath: path.join(tmp, "assets.json"),
      rendersRoot: path.join(tmp, "renders"),
      workRoot: path.join(tmp, "work"),
      library: new AssetLibrary(path.join(tmp, "library")),
    });

    const recordedStudioCommands: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const studio: StudioCommandDispatcher = {
      isStudioConnected: () => true,
      getActivePlaceInfo: () => ({
        placeId: "777",
        placeName: "IndustrialCompound",
        activeStyleId: "medium-realism",
      }),
      setActiveStyle: () => {},
      sendCommand: async (type, payload) => {
        recordedStudioCommands.push({ type, payload });
        return { ok: true, command: type };
      },
    };

    const blenderScripts: string[] = [];
    const blender: BlenderExecutor = {
      ping: async () => true,
      getSceneInfo: async () => ({ objects: [] }),
      executePython: async (code: string) => {
        blenderScripts.push(code);
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({ zoneName: "Reactor Hall", assembledCount: 1, skippedCount: 0, assembled: [], skipped: [] })}\n${ENVELOPE_JSON_END}`;
      },
    };

    const server = createEnvelopeMcpServer({
      config,
      vault,
      pipeline,
      layoutManager,
      gameDirector,
      blender,
      studio,
      runners: new RunnerManager(new SessionStore(path.join(tmp, "sessions.json"))),
    });

    const call = async (name: string, args: Record<string, unknown>) => {
      const resp = await server.handleRequest({
        jsonrpc: "2.0",
        id: Math.floor(Math.random() * 10000),
        method: "tools/call",
        params: { name, arguments: args },
      });
      return resp?.result as { isError?: boolean; content: Array<{ type: string; text: string }> };
    };

    // 1. Declare a rich 3-zone hybrid map (Courtyard + Reactor Building + Forest Outskirts)
    const layoutRes = await call("declare_world_layout", {
      worldName: "ReactorCompound",
      settingType: "hybrid",
      terrain: {
        biome: "industrial_valley",
        sizeStuds: [360, 360],
        maxReliefStuds: 24,
        perimeterWallHeightStuds: 36,
      },
      perimeter: {
        kind: "natural_cliffs",
        boundsStuds: [360, 360],
      },
      rooms: [
        {
          id: "courtyard",
          name: "Entry Courtyard",
          zoneType: "courtyard",
          centerStuds: [0, 0, 40],
          sizeStuds: [70, 50, 24],
          padMaterial: "Asphalt",
        },
        {
          id: "reactor_hall",
          name: "Reactor Hall",
          zoneType: "building",
          centerStuds: [0, 0, -25],
          sizeStuds: [50, 46, 18],
          environmentAssets: ["ReactorHallShell"],
          openings: [{ wall: "south", kind: "doorway", widthStuds: 8, heightStuds: 10 }],
        },
        {
          id: "pine_outskirts",
          name: "Pine Outskirts",
          zoneType: "outdoor_zone",
          centerStuds: [90, 0, 10],
          sizeStuds: [90, 100, 30],
          carveTerrainPad: false,
        },
      ],
      connections: [
        { id: "main_road", fromRoomId: "courtyard", toRoomId: "reactor_hall", kind: "road", widthStuds: 12 },
        { id: "dirt_trail", fromRoomId: "courtyard", toRoomId: "pine_outskirts", kind: "path", widthStuds: 8 },
      ],
      spawnPoint: { roomId: "courtyard", positionStuds: [0, 0, 55], lookAtStuds: [0, 6, -25] },
      anchors: [
        { id: "anchor_console", roomId: "reactor_hall", surface: "floor", positionStuds: [0, 0, -25] },
      ],
    });
    assert.notEqual(layoutRes.isError, true, layoutRes.content[0]?.text);
    const layoutObj = layoutManager.getLayout()!;
    assert.equal(layoutObj.mapScale, "full_map");
    assert.equal(layoutObj.rooms.length, 3);
    assert.equal(layoutObj.connections?.length, 2);

    // 2. studio_generate_terrain auto-carves pads for Courtyard & Reactor Hall (and skips pine_outskirts!)
    const terrainRes = await call("studio_generate_terrain", {});
    assert.notEqual(terrainRes.isError, true);
    const terrainCmd = recordedStudioCommands.find((c) => c.type === "generate_terrain")!;
    assert.equal(terrainCmd.payload.biome, "industrial_valley");
    assert.equal((terrainCmd.payload.pads as unknown[]).length, 2);

    // 3. studio_build_paths auto-populates waypoints from layout connections
    const pathsRes = await call("studio_build_paths", {});
    assert.notEqual(pathsRes.isError, true);
    const pathsCmd = recordedStudioCommands.find((c) => c.type === "build_paths")!;
    const conns = pathsCmd.payload.connections as Array<{ waypointsStuds: unknown[] }>;
    assert.equal(conns.length, 2);
    assert.equal(conns[0]!.waypointsStuds.length, 2);

    // 4. studio_place_asset_instances lineGrid expands 1 call into 8 evenly-spaced StreetLamps
    const instRes = await call("studio_place_asset_instances", {
      assetName: "StreetLamp",
      snapToGround: true,
      lineGrid: { start: [-24, 0, 60], end: [-24, 0, 4], count: 8, rotationDeg: [0, 90, 0] },
    });
    assert.notEqual(instRes.isError, true);
    const instCmd = recordedStudioCommands.find((c) => c.type === "place_asset_instances")!;
    assert.equal((instCmd.payload.instances as unknown[]).length, 8);

    // 5. studio_scatter_zone auto-excludes Reactor Hall + Spawn safety bubble
    const scatterRes = await call("studio_scatter_zone", {
      assetName: "PineTree",
      zoneId: "pine_outskirts",
      count: 35,
      minSpacingStuds: 9,
    });
    assert.notEqual(scatterRes.isError, true);
    const scatterCmd = recordedStudioCommands.find((c) => c.type === "scatter_zone")!;
    assert.equal(scatterCmd.payload.count, 35);
    assert.ok((scatterCmd.payload.exclusionZones as unknown[]).length >= 2);

    // 6. studio_audit_map dispatches live Studio raycast audit with all 3 zones
    const auditRes = await call("studio_audit_map", {});
    assert.notEqual(auditRes.isError, true);
    const auditCmd = recordedStudioCommands.find((c) => c.type === "audit_map")!;
    assert.equal((auditCmd.payload.rooms as unknown[]).length, 3);

    // 7. blender_assemble_zone_scene loads saved .blend snapshots for ONLY reactor_hall
    const fakeBlend = path.join(tmp, "console.blend");
    fs.writeFileSync(fakeBlend, "BLENDER-FAKE");
    const [consoleAsset] = pipeline.declareAssets(
      [
        {
          name: "HeroConsole",
          description: "Main control console",
          tier: "critical",
          role: "hero",
          zoneId: "reactor_hall",
          anchorId: "anchor_console",
        },
      ],
      "medium-realism",
      config,
    );
    // Simulate saved bestBlendPath
    const rawStore = JSON.parse(fs.readFileSync(path.join(tmp, "assets.json"), "utf8")) as Record<
      string,
      Record<string, unknown>
    >;
    rawStore[consoleAsset!.id]!.bestBlendPath = fakeBlend;
    fs.writeFileSync(path.join(tmp, "assets.json"), JSON.stringify(rawStore, null, 2));

    const assembleRes = await call("blender_assemble_zone_scene", { zoneId: "reactor_hall" });
    assert.notEqual(assembleRes.isError, true, assembleRes.content[0]?.text);
    assert.equal(blenderScripts.length, 1);
    assert.match(blenderScripts[0]!, /libraries\.load/);
    const assembleScript = buildAssembleZoneSceneScript({
      zoneName: "Reactor Hall",
      placements: [
        {
          assetName: "HeroConsole",
          anchorId: "anchor_console",
          blendPath: fakeBlend,
          positionMeters: [0, 7, 0],
          rotationDeg: [0, 0, 0],
        },
      ],
    });
    assert.match(assembleScript, /"assetName":"HeroConsole"/);
    assert.match(assembleScript, /"anchorId":"anchor_console"/);
    assert.match(assembleScript, /ZoneAnchor_/);

    // 8. Zone-aware GameDirector reports per-zone progress & supports zoneId filtering
    gameDirector.initPlan(
      { title: "Reactor Compound", originalPrompt: "build full compound" },
      "medium-realism",
      "777",
    );
    const progress = gameDirector.computeProgress({
      layout: layoutObj,
      assets: pipeline.listAssets(),
      scenePasses: [],
    })!;
    assert.equal(progress.mapScale, "full_map");
    assert.equal(progress.zoneCount, 3);
    assert.equal(progress.zones.find((z) => z.zoneId === "reactor_hall")?.totalAssets, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
