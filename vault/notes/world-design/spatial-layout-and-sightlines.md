---
title: Spatial Layout Graph, Sightlines, and Anchor Mounting
tags: [world-design, layout, anchors, sightlines, coordinates, spawn, r15]
summary: Exact right-handed Roblox-to-Blender world coordinate mapping, player spawn sightline framing, and anchor socket rules.
---

# Spatial Layout, Sightlines & Anchor Mounting

## 1. Exact Right-Handed Roblox ↔ Blender World Transform
Envelope's `declare_world_layout` automatically computes exact Blender meter coordinates from Roblox stud coordinates (`1 stud = 0.28 m`), matching glTF `export_yup=True` with zero left/right mirroring:
- `blender_x = roblox_x * 0.28`
- `blender_y = -roblox_z * 0.28`
- `blender_z = roblox_y * 0.28`

## 2. First-Impression Sightline Rule
When a player spawns at `SpawnLocation`:
- Place `spawnPoint` at least `2.5 studs` inside the room away from any wall, with a clear unobstructed walkway (`>= 5 studs` wide) toward the focal gameplay object.
- Aim `lookAtStuds` straight at the primary hero focal point (e.g. the main control console + observation window showing the glowing reactor core behind it!).
- Frame the composition using **Foreground / Midground / Background**:
  - Foreground: Floor trim, doorway/railing framing near spawn.
  - Midground (`8–16 studs` away): Primary interactive Hero Asset (`role: "hero"`).
  - Background (`18–40 studs` away): Dramatic environmental landmark (reactor chamber, skyline, boss gate) visible through a window or archway.

## 3. Anchor Mounting Discipline (Zero Floating Props)
Every asset placed in the world binds to a named `anchorId` in `declare_world_layout`:
- `floor`: Bottom-center origin sits directly on floor Y (`y = roomFloorY`).
- `wall_north` / `wall_south` / `wall_east` / `wall_west`: Back face flush against the interior wall plane (zero air gap!).
- `ceiling`: Top-center mounted flush to ceiling soffit (`y = roomFloorY + roomHeight`).
- `prop_mount`: Mounted onto a parent prop anchor (`parentAnchorId`, e.g., `EmergencyScramButton` mounted to `ReactorConsole`'s sloped deck!).

## 4. Anti-Dead-Space Room Dressing (60 / 30 / 10)
Never leave giant bare monotone walls or empty corners:
- Add `role: "dressing"` props: overhead industrial/warm light fixtures, wall pipes/conduits, warning placards/monitors, corner crates/lockers, floor cable trays, and guardrails around drops.
