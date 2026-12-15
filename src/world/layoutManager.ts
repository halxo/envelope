import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type {
  LayoutValidationIssue,
  RoomSpec,
  SpatialLayoutGraph,
  SpawnPointSpec,
  WorldAnchorSpec,
} from "../core/types.ts";

export const STUD_TO_METER = 0.28;
export const MIN_DOORWAY_WIDTH_STUDS = 4.5;
export const MIN_DOORWAY_HEIGHT_STUDS = 7.5;
export const MIN_ROOM_HEIGHT_STUDS = 10.0;
export const MIN_SPAWN_WALL_MARGIN_STUDS = 2.0;

export interface DeclareLayoutInput {
  worldName: string;
  settingType?: "indoor" | "outdoor" | "hybrid";
  styleId?: string;
  rooms: RoomSpec[];
  spawnPoint: SpawnPointSpec;
  anchors: WorldAnchorSpec[];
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

/**
 * Deterministically validates R15 clearances, room ceiling heights, doorway widths,
 * spawn point containment, sightlines, and prop anchor validity.
 */
export function validateLayoutGraph(input: {
  settingType: "indoor" | "outdoor" | "hybrid";
  rooms: RoomSpec[];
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

    const [w, d, h] = room.sizeStuds;
    if (w < 8 || d < 8) {
      issues.push({
        severity: "error",
        code: "ROOM_TOO_SMALL",
        target: room.id,
        message: `Room "${room.name}" footprint (${w}×${d} studs) is too cramped for Roblox R15 gameplay (minimum 8×8 studs).`,
      });
    }
    if (input.settingType !== "outdoor" && h < MIN_ROOM_HEIGHT_STUDS) {
      issues.push({
        severity: "error",
        code: "CEILING_TOO_LOW",
        target: room.id,
        message: `Room "${room.name}" height (${h} studs) is below minimum ${MIN_ROOM_HEIGHT_STUDS} studs — 3rd-person Roblox camera will clip into the ceiling.`,
      });
    }

    const wallThick = room.wallThicknessStuds ?? 1.0;
    if (input.settingType !== "outdoor" && wallThick < 0.5) {
      issues.push({
        severity: "warning",
        code: "THIN_WALLS",
        target: room.id,
        message: `Room "${room.name}" wallThicknessStuds (${wallThick}) is thinner than 0.5 studs; walls may flicker or leak light in Roblox Studio.`,
      });
    }

    if (input.settingType !== "outdoor" && (!room.environmentAssets || room.environmentAssets.length === 0)) {
      issues.push({
        severity: "warning",
        code: "MISSING_ENVIRONMENT_ASSET_LIST",
        target: room.id,
        message: `Room "${room.name}" does not list its Blender environmentAssets (walls/floor/ceiling shell). Declare at least one role="environment" asset so the room is actually built in Blender.`,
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
        message: `SpawnPoint [${sx}, ${sy}, ${sz}] is outside or too close (<${MIN_SPAWN_WALL_MARGIN_STUDS} studs) to walls of room "${spawnRoom.name}" (safe X: ${minX.toFixed(1)}..${maxX.toFixed(1)}, Z: ${minZ.toFixed(1)}..${maxZ.toFixed(1)}).`,
      });
    }
    if (sy < cy - 1 || sy > cy + rh - 6) {
      issues.push({
        severity: "warning",
        code: "SPAWN_HEIGHT_UNUSUAL",
        target: "spawnPoint",
        message: `SpawnPoint Y (${sy}) should rest near room floor Y (${cy}).`,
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
        message: `Spawn sightline target is only ${dist.toFixed(1)} studs from spawn — point lookAtStuds toward a focal hero object at least 3 studs away.`,
      });
    }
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

  getAnchor(anchorId: string): WorldAnchorSpec | undefined {
    const layout = this.getLayout();
    if (!layout) return undefined;
    return layout.anchors.find((a) => a.id === anchorId);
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
      spawnPoint: input.spawnPoint,
      anchors: input.anchors,
    });

    const hasErrors = issues.some((i) => i.severity === "error");
    const now = new Date().toISOString();
    const layout: SpatialLayoutGraph = {
      id: `layout-${crypto.randomBytes(3).toString("hex")}`,
      worldName: input.worldName.trim() || "GameWorld",
      settingType,
      styleId,
      rooms: input.rooms,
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

    const blenderCoordinates = {
      spawnMeters: robloxStudsToBlenderMeters(layout.spawnPoint.positionStuds),
      lookAtMeters: robloxStudsToBlenderMeters(layout.spawnPoint.lookAtStuds),
      rooms: layout.rooms.map((r) => ({
        id: r.id,
        centerMeters: robloxStudsToBlenderMeters(r.centerStuds),
        sizeMeters: robloxSizeStudsToBlenderMeters(r.sizeStuds),
      })),
      anchors: layout.anchors.map((a) => ({
        id: a.id,
        surface: a.surface,
        positionMeters: robloxStudsToBlenderMeters(a.positionStuds),
        rotationDeg: a.rotationDeg ?? [0, 0, 0],
        expectedAssetName: a.expectedAssetName,
      })),
    };

    return { layout, hasErrors, blenderCoordinates };
  }
}
