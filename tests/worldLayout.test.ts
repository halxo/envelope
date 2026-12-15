import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  LayoutManager,
  robloxStudsToBlenderMeters,
  validateLayoutGraph,
} from "../src/world/layoutManager.ts";

test("robloxStudsToBlenderMeters preserves right-handed coordinates matching glTF Y-up", () => {
  // Roblox (10, 5, -20) -> Blender (2.8, +5.6, 1.4)
  assert.deepEqual(robloxStudsToBlenderMeters([10, 5, -20]), [2.8, 5.6, 1.4]);
  assert.deepEqual(robloxStudsToBlenderMeters([0, 0, 0]), [0, 0, 0]);
});

test("validateLayoutGraph catches cramped doors, low ceilings, and out-of-bounds spawn", () => {
  const issues = validateLayoutGraph({
    settingType: "indoor",
    rooms: [
      {
        id: "bunker",
        name: "Control Room",
        centerStuds: [0, 0, 0],
        sizeStuds: [24, 20, 8], // ceiling too low (< 10)
        openings: [
          { wall: "north", widthStuds: 3.0, heightStuds: 6.0, kind: "doorway" }, // too small for R15!
        ],
      },
    ],
    spawnPoint: {
      roomId: "bunker",
      positionStuds: [11.5, 0, 0], // too close to wall (margin < 2)
      lookAtStuds: [11.5, 0, -1], // sightline too short (< 3)
    },
    anchors: [
      { id: "bad_anchor", roomId: "nonexistent", surface: "floor", positionStuds: [0, 0, 0] },
    ],
  });

  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes("CEILING_TOO_LOW"));
  assert.ok(codes.includes("DOORWAY_TOO_NARROW"));
  assert.ok(codes.includes("DOORWAY_TOO_SHORT"));
  assert.ok(codes.includes("SPAWN_OUT_OF_BOUNDS"));
  assert.ok(codes.includes("SPAWN_SIGHTLINE_TOO_SHORT"));
  assert.ok(codes.includes("ANCHOR_ROOM_MISSING"));
});

test("LayoutManager persists valid SpatialLayoutGraph and resolves anchors", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-layout-"));
  try {
    const storePath = path.join(tmp, "layout.json");
    const mgr = new LayoutManager(storePath);

    const res = mgr.declareLayout(
      {
        worldName: "ReactorFacility",
        settingType: "indoor",
        rooms: [
          {
            id: "control_room",
            name: "Reactor Control Room",
            centerStuds: [0, 0, 0],
            sizeStuds: [28, 24, 14],
            wallThicknessStuds: 1.0,
            environmentAssets: ["ControlRoom_Shell"],
            openings: [
              { wall: "north", widthStuds: 12, heightStuds: 6, sillHeightStuds: 3.5, kind: "window" },
              { wall: "south", widthStuds: 6, heightStuds: 8.5, kind: "doorway" },
            ],
          },
        ],
        spawnPoint: {
          roomId: "control_room",
          positionStuds: [0, 0, 8],
          lookAtStuds: [0, 4, -8],
        },
        anchors: [
          {
            id: "console_floor",
            roomId: "control_room",
            surface: "floor",
            positionStuds: [0, 0, -4],
            rotationDeg: [0, 0, 0],
            expectedAssetName: "ReactorConsole",
          },
          {
            id: "scram_mount",
            roomId: "control_room",
            surface: "prop_mount",
            parentAnchorId: "console_floor",
            positionStuds: [0, 3.5, -4],
            expectedAssetName: "EmergencyScramButton",
          },
        ],
      },
      "medium-realism",
    );

    assert.equal(res.hasErrors, false);
    assert.ok(fs.existsSync(storePath));

    // Reload from a fresh manager instance (cross-process parity)
    const mgr2 = new LayoutManager(storePath);
    const loaded = mgr2.getLayout();
    assert.ok(loaded);
    assert.equal(loaded.worldName, "ReactorFacility");
    assert.equal(mgr2.getAnchor("console_floor")?.expectedAssetName, "ReactorConsole");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
