import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type {
  LayoutValidationIssue,
  PerimeterSpec,
  RoomSpec,
  SpatialLayoutGraph,
  SpawnPointSpec,
  TerrainSpec,
  WorldAnchorSpec,
  ZoneConnectionSpec,
  ZoneType,
} from "../core/types.ts";

export const STUD_TO_METER = 0.28;
export const MIN_DOORWAY_WIDTH_STUDS = 4.5;
export const MIN_DOORWAY_HEIGHT_STUDS = 7.5;
export const MIN_ROOM_HEIGHT_STUDS = 10.0;
export const MIN_SPAWN_WALL_MARGIN_STUDS = 2.0;
export const MAX_WALKABLE_SLOPE_DEG = 42.0;

const ENCLOSED_ZONE_TYPES = new Set<ZoneType>(["indoor_room", "building", "corridor", "tunnel"]);

export interface DeclareLayoutInput {
  worldName: string;
  settingType?: "indoor" | "outdoor" | "hybrid";
  styleId?: string;
  rooms: RoomSpec[];
  connections?: ZoneConnectionSpec[];
  terrain?: TerrainSpec;
  perimeter?: PerimeterSpec;
  spawnPoint: SpawnPointSpec;
  anchors: WorldAnchorSpec[];
}

export interface MapBoundsStuds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  widthStuds: number;
  depthStuds: number;
  centerStuds: [number, number, number];
}

/**
 * Exact right-handed conversion from Roblox studs (X right, Y up, Z depth)
 * to Blender meters matching glTF export_yup=True (X right, -Y depth, Z up).
 */
export function robloxStudsToBlenderMeters(posStuds: [number, number, number]): [number, number, number] {
  return [
    round3(posStuds[0] * STUD_TO_METER),
    round3(-posStuds[2] * STUD_TO_METER),
    round3(posStuds[1] * STUD_TO_METER),
  ];
}

export function robloxSizeStudsToBlenderMeters(sizeStuds: [number, number, number]): [number, number, number] {
  return [
    round3(sizeStuds[0] * STUD_TO_METER),
    round3(sizeStuds[1] * STUD_TO_METER),
    round3(sizeStuds[2] * STUD_TO_METER),
  ];
}

function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function isZoneEnclosed(room: RoomSpec, settingType: "indoor" | "outdoor" | "hybrid"): boolean {
  if (room.zoneType) {
    return ENCLOSED_ZONE_TYPES.has(room.zoneType);
  }
  return settingType !== "outdoor";
}

function inferMapScale(
  rooms: RoomSpec[],
  settingType: "indoor" | "outdoor" | "hybrid",
  terrain?: TerrainSpec,
): "single_room" | "multi_room" | "full_map" {
  if (rooms.length >= 3 || terrain !== undefined || settingType === "hybrid") {
    return "full_map";
  }
  if (rooms.length === 2) {
    return "multi_room";
  }
  return "single_room";
}

/**
 * Deterministically validates R15 clearances, room ceiling heights, doorway widths,
 * spawn point containment, sightlines, prop anchor validity, multi-zone connectivity (BFS),
 * building overlap prevention, and walkable ramp/stair slopes.
 */
export function validateLayoutGraph(input: {
  settingType: "indoor" | "outdoor" | "hybrid";
  rooms: RoomSpec[];
  connections?: ZoneConnectionSpec[];
  terrain?: TerrainSpec;
  perimeter?: PerimeterSpec;
  spawnPoint: SpawnPointSpec;
  anchors: WorldAnchorSpec[];
}): LayoutValidationIssue[] {
  const issues: LayoutValidationIssue[] = [];
  const roomMap = new Map<string, RoomSpec>();

  if (input.rooms.length === 0) {
    issues.push({
      severity: "error",
      code: "NO_ROOMS_DEFINED",
      target: "rooms",
      message:
        "Layout must define at least one Room or playable Zone (with floor, perimeter/walls, and dimensions in studs).",
    });
    return issues;
  }

  for (const room of input.rooms) {
    if (roomMap.has(room.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_ROOM_ID",
        target: room.id,
        message: `Duplicate room id "${room.id}".`,
      });
    }
    roomMap.set(room.id, room);

    const enclosed = isZoneEnclosed(room, input.settingType);
    const [w, d, h] = room.sizeStuds;
    if (w < 8 || d < 8) {
      issues.push({
        severity: "error",
        code: "ROOM_TOO_SMALL",
        target: room.id,
        message: `Zone "${room.name}" footprint (${w}×${d} studs) is too cramped for Roblox R15 gameplay (minimum 8×8 studs).`,
      });
    }
    if (enclosed && h < MIN_ROOM_HEIGHT_STUDS) {
      issues.push({
        severity: "error",
        code: "CEILING_TOO_LOW",
        target: room.id,
        message: `Enclosed zone "${room.name}" height (${h} studs) is below minimum ${MIN_ROOM_HEIGHT_STUDS} studs — 3rd-person Roblox camera will clip into the ceiling.`,
      });
    }

    const wallThick = room.wallThicknessStuds ?? 1.0;
    if (enclosed && wallThick < 0.5) {
      issues.push({
        severity: "warning",
        code: "THIN_WALLS",
        target: room.id,
        message: `Zone "${room.name}" wallThicknessStuds (${wallThick}) is thinner than 0.5 studs; walls may flicker or leak light in Roblox Studio.`,
      });
    }

    if (enclosed && (!room.environmentAssets || room.environmentAssets.length === 0)) {
      issues.push({
        severity: "warning",
        code: "MISSING_ENVIRONMENT_ASSET_LIST",
        target: room.id,
        message: `Zone "${room.name}" does not list its Blender environmentAssets (walls/floor/ceiling shell). Declare at least one role="environment" asset so the structure is actually built in Blender.`,
      });
    }

    for (const opening of room.openings ?? []) {
      if (opening.kind === "doorway") {
        if (opening.widthStuds < MIN_DOORWAY_WIDTH_STUDS) {
          issues.push({
            severity: "error",
            code: "DOORWAY_TOO_NARROW",
            target: `${room.id}:${opening.wall}`,
            message: `Doorway on ${room.name} (${opening.wall}) width ${opening.widthStuds} studs < minimum ${MIN_DOORWAY_WIDTH_STUDS} studs for R15 avatars.`,
          });
        }
        if (opening.heightStuds < MIN_DOORWAY_HEIGHT_STUDS) {
          issues.push({
            severity: "error",
            code: "DOORWAY_TOO_SHORT",
            target: `${room.id}:${opening.wall}`,
            message: `Doorway on ${room.name} (${opening.wall}) height ${opening.heightStuds} studs < minimum ${MIN_DOORWAY_HEIGHT_STUDS} studs for R15 avatars.`,
          });
        }
      }
    }
  }

  // Validate Enclosed Room/Building 3D Overlap (allow shared wall seam <= 1.5 studs)
  const enclosedRooms = input.rooms.filter((r) => isZoneEnclosed(r, input.settingType));
  for (let i = 0; i < enclosedRooms.length; i++) {
    for (let j = i + 1; j < enclosedRooms.length; j++) {
      const a = enclosedRooms[i]!;
      const b = enclosedRooms[j]!;
      const overlapX =
        Math.min(a.centerStuds[0] + a.sizeStuds[0] * 0.5, b.centerStuds[0] + b.sizeStuds[0] * 0.5) -
        Math.max(a.centerStuds[0] - a.sizeStuds[0] * 0.5, b.centerStuds[0] - b.sizeStuds[0] * 0.5);
      const overlapZ =
        Math.min(a.centerStuds[2] + a.sizeStuds[1] * 0.5, b.centerStuds[2] + b.sizeStuds[1] * 0.5) -
        Math.max(a.centerStuds[2] - a.sizeStuds[1] * 0.5, b.centerStuds[2] - b.sizeStuds[1] * 0.5);
      const overlapY =
        Math.min(a.centerStuds[1] + a.sizeStuds[2], b.centerStuds[1] + b.sizeStuds[2]) -
        Math.max(a.centerStuds[1], b.centerStuds[1]);

      if (overlapX > 1.5 && overlapZ > 1.5 && overlapY > 0.5) {
        issues.push({
          severity: "error",
          code: "ZONES_OVERLAP",
          target: `${a.id}:${b.id}`,
          message: `Enclosed zones "${a.name}" and "${b.name}" intersect by ${overlapX.toFixed(1)}×${overlapZ.toFixed(1)} studs! Separate their centerStuds or align their shared wall edge.`,
        });
      }
    }
  }

  // Validate Spawn Point containment & sightline
  const spawnRoom = roomMap.get(input.spawnPoint.roomId);
  if (!spawnRoom) {
    issues.push({
      severity: "error",
      code: "SPAWN_ROOM_MISSING",
      target: input.spawnPoint.roomId,
      message: `SpawnPoint references unknown roomId "${input.spawnPoint.roomId}".`,
    });
  } else {
    const [cx, cy, cz] = spawnRoom.centerStuds;
    const [rw, rd, rh] = spawnRoom.sizeStuds;
    const [sx, sy, sz] = input.spawnPoint.positionStuds;

    const minX = cx - rw * 0.5 + MIN_SPAWN_WALL_MARGIN_STUDS;
    const maxX = cx + rw * 0.5 - MIN_SPAWN_WALL_MARGIN_STUDS;
    const minZ = cz - rd * 0.5 + MIN_SPAWN_WALL_MARGIN_STUDS;
    const maxZ = cz + rd * 0.5 - MIN_SPAWN_WALL_MARGIN_STUDS;

    if (sx < minX || sx > maxX || sz < minZ || sz > maxZ) {
      issues.push({
        severity: "error",
        code: "SPAWN_OUT_OF_BOUNDS",
        target: "spawnPoint",
        message: `SpawnPoint [${sx}, ${sy}, ${sz}] is outside or too close (<${MIN_SPAWN_WALL_MARGIN_STUDS} studs) to walls of zone "${spawnRoom.name}" (safe X: ${minX.toFixed(1)}..${maxX.toFixed(1)}, Z: ${minZ.toFixed(1)}..${maxZ.toFixed(1)}).`,
      });
    }
    if (sy < cy - 1 || sy > cy + rh - 6) {
      issues.push({
        severity: "warning",
        code: "SPAWN_HEIGHT_UNUSUAL",
        target: "spawnPoint",
        message: `SpawnPoint Y (${sy}) should rest near zone floor Y (${cy}).`,
      });
    }

    const dx = input.spawnPoint.lookAtStuds[0] - sx;
    const dy = input.spawnPoint.lookAtStuds[1] - sy;
    const dz = input.spawnPoint.lookAtStuds[2] - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 3) {
      issues.push({
        severity: "error",
        code: "SPAWN_SIGHTLINE_TOO_SHORT",
        target: "spawnPoint.lookAtStuds",
        message: `Spawn sightline target is only ${dist.toFixed(1)} studs from spawn — point lookAtStuds toward a focal hero object or landmark at least 3 studs away.`,
      });
    }
  }

  // Validate Multi-Zone Connections, Walkable Slopes, and BFS Reachability from Spawn
  const connections = input.connections ?? [];
  const adj = new Map<string, Set<string>>();
  for (const r of input.rooms) adj.set(r.id, new Set());

  const connIds = new Set<string>();
  for (const conn of connections) {
    if (connIds.has(conn.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_CONNECTION_ID",
        target: conn.id,
        message: `Duplicate connection id "${conn.id}".`,
      });
    }
    connIds.add(conn.id);

    const fromRoom = roomMap.get(conn.fromRoomId);
    const toRoom = roomMap.get(conn.toRoomId);
    if (!fromRoom) {
      issues.push({
        severity: "error",
        code: "CONNECTION_ROOM_MISSING",
        target: conn.id,
        message: `Connection "${conn.id}" references unknown fromRoomId "${conn.fromRoomId}".`,
      });
    }
    if (!toRoom) {
      issues.push({
        severity: "error",
        code: "CONNECTION_ROOM_MISSING",
        target: conn.id,
        message: `Connection "${conn.id}" references unknown toRoomId "${conn.toRoomId}".`,
      });
    }

    if (
      conn.widthStuds !== undefined &&
      conn.kind !== "portal" &&
      conn.widthStuds < MIN_DOORWAY_WIDTH_STUDS
    ) {
      issues.push({
        severity: "error",
        code: "CONNECTION_TOO_NARROW",
        target: conn.id,
        message: `Connection "${conn.id}" (${conn.kind}) width ${conn.widthStuds} studs < minimum ${MIN_DOORWAY_WIDTH_STUDS} studs for R15 traversal.`,
      });
    }

    if (fromRoom && toRoom) {
      adj.get(fromRoom.id)!.add(toRoom.id);
      adj.get(toRoom.id)!.add(fromRoom.id);

      // Walkable slope check for elevation changes (stairs/ramps/paths/bridges)
      if (conn.kind !== "portal") {
        const pts: [number, number, number][] =
          conn.waypointsStuds && conn.waypointsStuds.length >= 2
            ? conn.waypointsStuds
            : [fromRoom.centerStuds, toRoom.centerStuds];
        let horizRun = 0;
        for (let k = 0; k < pts.length - 1; k++) {
          horizRun += Math.hypot(pts[k + 1]![0] - pts[k]![0], pts[k + 1]![2] - pts[k]![2]);
        }
        const vertRise = Math.abs(pts[pts.length - 1]![1] - pts[0]![1]);
        if (vertRise > 1.5) {
          const slopeDeg = horizRun > 0.01 ? (Math.atan2(vertRise, horizRun) * 180) / Math.PI : 90;
          if (slopeDeg > MAX_WALKABLE_SLOPE_DEG) {
            issues.push({
              severity: "error",
              code: "STEEP_ELEVATION_SLOPE",
              target: conn.id,
              message: `Connection "${conn.id}" (${conn.kind}) rises ${vertRise.toFixed(1)} studs over only ${horizRun.toFixed(1)} studs (${slopeDeg.toFixed(1)}° > max R15 walkable ${MAX_WALKABLE_SLOPE_DEG}°). Extend waypoints or switchbacks.`,
            });
          }
        }
      }
    }
  }

  if (input.rooms.length > 1) {
    if (connections.length === 0) {
      issues.push({
        severity: "warning",
        code: "MISSING_ZONE_CONNECTIONS",
        target: "connections",
        message: `Map defines ${input.rooms.length} zones but no explicit connections (doorways, corridors, roads, paths, stairs). Add connections so studio_build_paths and reachability validation can link every zone cleanly.`,
      });
    } else if (spawnRoom) {
      // BFS reachability from spawnRoom
      const visited = new Set<string>([spawnRoom.id]);
      const queue = [spawnRoom.id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
      for (const r of input.rooms) {
        if (!visited.has(r.id)) {
          issues.push({
            severity: "error",
            code: "UNREACHABLE_ZONE",
            target: r.id,
            message: `Zone "${r.name}" (${r.id}) is disconnected/unreachable from Spawn zone "${spawnRoom.name}"! Add a doorway, corridor, road, path, bridge, or stairs connection.`,
          });
        }
      }
    }
  }

  // Horizon framing warning on outdoor/hybrid maps with no terrain or perimeter
  if (input.settingType !== "indoor" && !input.terrain && !input.perimeter) {
    issues.push({
      severity: "warning",
      code: "NO_HORIZON_FRAMING",
      target: "perimeter",
      message:
        "Outdoor/hybrid map has no `terrain` or `perimeter` spec — add terrain cliffs, coastline, fence_line, or city_skyline so players never see an empty void edge.",
    });
  }

  // Validate Anchors
  const anchorIds = new Set<string>();
  for (const anchor of input.anchors) {
    if (anchorIds.has(anchor.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_ANCHOR_ID",
        target: anchor.id,
        message: `Duplicate anchor id "${anchor.id}".`,
      });
    }
    anchorIds.add(anchor.id);

    if (!roomMap.has(anchor.roomId)) {
      issues.push({
        severity: "error",
        code: "ANCHOR_ROOM_MISSING",
        target: anchor.id,
        message: `Anchor "${anchor.id}" references unknown roomId "${anchor.roomId}".`,
      });
    }
  }

  for (const anchor of input.anchors) {
    if (anchor.parentAnchorId && !anchorIds.has(anchor.parentAnchorId)) {
      issues.push({
        severity: "error",
        code: "PARENT_ANCHOR_MISSING",
        target: anchor.id,
        message: `Anchor "${anchor.id}" references missing parentAnchorId "${anchor.parentAnchorId}".`,
      });
    }
  }

  return issues;
}

export class LayoutManager {
  private readonly filePath: string;
  private currentLayout: SpatialLayoutGraph | null = null;

  constructor(filePath: string = path.join(STATE_DIR, "layout.json")) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) {
      this.currentLayout = null;
      return;
    }
    try {
      this.currentLayout = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as SpatialLayoutGraph;
    } catch {
      this.currentLayout = null;
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.currentLayout, null, 2)}\n`, "utf8");
  }

  getLayout(): SpatialLayoutGraph | null {
    this.load();
    return this.currentLayout;
  }

  clearLayout(): void {
    this.currentLayout = null;
    if (fs.existsSync(this.filePath)) {
      fs.rmSync(this.filePath, { force: true });
    }
  }

  getRoom(roomId: string): RoomSpec | undefined {
    const layout = this.getLayout();
    if (!layout) return undefined;
    return layout.rooms.find((r) => r.id === roomId);
  }

  getAnchor(anchorId: string): WorldAnchorSpec | undefined {
    const layout = this.getLayout();
    if (!layout) return undefined;
    return layout.anchors.find((a) => a.id === anchorId);
  }

  getAnchorsForRoom(roomId: string): WorldAnchorSpec[] {
    const layout = this.getLayout();
    if (!layout) return [];
    return layout.anchors.filter((a) => a.roomId === roomId);
  }

  computeMapBoundsStuds(layoutOverride?: SpatialLayoutGraph | null): MapBoundsStuds | null {
    const layout = layoutOverride ?? this.getLayout();
    if (!layout || layout.rooms.length === 0) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const r of layout.rooms) {
      minX = Math.min(minX, r.centerStuds[0] - r.sizeStuds[0] * 0.5);
      maxX = Math.max(maxX, r.centerStuds[0] + r.sizeStuds[0] * 0.5);
      minY = Math.min(minY, r.centerStuds[1]);
      maxY = Math.max(maxY, r.centerStuds[1] + r.sizeStuds[2]);
      minZ = Math.min(minZ, r.centerStuds[2] - r.sizeStuds[1] * 0.5);
      maxZ = Math.max(maxZ, r.centerStuds[2] + r.sizeStuds[1] * 0.5);
    }

    return {
      minX: round3(minX),
      maxX: round3(maxX),
      minY: round3(minY),
      maxY: round3(maxY),
      minZ: round3(minZ),
      maxZ: round3(maxZ),
      widthStuds: round3(maxX - minX),
      depthStuds: round3(maxZ - minZ),
      centerStuds: [round3((minX + maxX) * 0.5), round3(minY), round3((minZ + maxZ) * 0.5)],
    };
  }

  declareLayout(
    input: DeclareLayoutInput,
    defaultStyleId: string,
  ): { layout: SpatialLayoutGraph; hasErrors: boolean; blenderCoordinates: Record<string, unknown> } {
    const settingType = input.settingType ?? "indoor";
    const styleId = input.styleId || defaultStyleId;
    const issues = validateLayoutGraph({
      settingType,
      rooms: input.rooms,
      connections: input.connections,
      terrain: input.terrain,
      perimeter: input.perimeter,
      spawnPoint: input.spawnPoint,
      anchors: input.anchors,
    });

    const hasErrors = issues.some((i) => i.severity === "error");
    const now = new Date().toISOString();
    const layout: SpatialLayoutGraph = {
      id: `layout-${crypto.randomBytes(3).toString("hex")}`,
      worldName: input.worldName.trim() || "GameWorld",
      settingType,
      mapScale: inferMapScale(input.rooms, settingType, input.terrain),
      styleId,
      rooms: input.rooms,
      connections: input.connections ?? [],
      terrain: input.terrain,
      perimeter: input.perimeter,
      spawnPoint: input.spawnPoint,
      anchors: input.anchors,
      validationIssues: issues,
      createdAt: now,
      updatedAt: now,
    };

    if (!hasErrors) {
      this.currentLayout = layout;
      this.persist();
    }

    const bounds = this.computeMapBoundsStuds(layout);
    const blenderCoordinates = {
      mapScale: layout.mapScale,
      mapBoundsStuds: bounds,
      spawnMeters: robloxStudsToBlenderMeters(layout.spawnPoint.positionStuds),
      lookAtMeters: robloxStudsToBlenderMeters(layout.spawnPoint.lookAtStuds),
      rooms: layout.rooms.map((r) => ({
        id: r.id,
        zoneType: r.zoneType ?? (settingType === "outdoor" ? "outdoor_zone" : "indoor_room"),
        centerMeters: robloxStudsToBlenderMeters(r.centerStuds),
        sizeMeters: robloxSizeStudsToBlenderMeters(r.sizeStuds),
      })),
      connections: (layout.connections ?? []).map((c) => ({
        id: c.id,
        fromRoomId: c.fromRoomId,
        toRoomId: c.toRoomId,
        kind: c.kind,
        widthStuds: c.widthStuds ?? 8,
      })),
      anchors: layout.anchors.map((a) => ({
        id: a.id,
        roomId: a.roomId,
        surface: a.surface,
        positionMeters: robloxStudsToBlenderMeters(a.positionStuds),
        rotationDeg: a.rotationDeg ?? [0, 0, 0],
        expectedAssetName: a.expectedAssetName,
      })),
    };

    return { layout, hasErrors, blenderCoordinates };
  }
}
