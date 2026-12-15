---
title: Modular Blender Level Architecture for Roblox Studio
tags: [world-design, architecture, rooms, modular, collision, blender, level]
summary: Rules for modeling enterable rooms, bunkers, corridors, walls, windows, and ceilings in Blender without blocking player movement or exceeding 10k tris.
---

# Modular Blender Level Architecture

## 1. Never Leave a Game on a Bare Baseplate
Every indoor or hybrid Roblox game MUST have a physically modeled Blender **Environment Shell** (`role: "environment"`, `tier: "critical"`):
- **Floor**: Distinct textured slab/tiles with raised curbs, grates, or trim strips (never a blank default Studio Baseplate).
- **Walls**: Real physical thickness `0.75–1.5 studs` (`0.21–0.42 m`), recessed paneling, structural support pillars/ribs every `8–12 studs`, baseboards at floor level, and crown trim at ceiling level.
- **Openings**:
  - Doorways: `width >= 5.0 studs` (`1.40 m`), `height >= 8.0 studs` (`2.24 m`) — framed with protruding jambs & lintels.
  - Observation Windows: Physically cut through the wall with beveled frame mullions and a separate translucent glass pane object (`Transparency = 0.72` in Studio).
- **Ceiling / Roof**: Height `12–16 studs` (`3.36–4.48 m`) minimum so Roblox's 3rd-person camera never clips! Name the ceiling mesh clearly (e.g. `ControlRoom_Ceiling`) so Envelope's top-down floorplan cutaway auto-hides it cleanly during scene critique.

## 2. Sub-Mesh Splitting for Enterable Collision & 10k Tri Cap
NEVER export an entire enclosed room as a single welded mesh! Roblox's default convex hull collision will seal the room shut so players cannot walk inside.
- Split rooms cleanly into named Blender sub-meshes (each `<= 9,500 tris`):
  - `<Room>_Floor` (`CollisionFidelity = Box` or `PreciseConvexDecomposition`)
  - `<Room>_WallNorth`, `<Room>_WallSouth`, `<Room>_WallEast`, `<Room>_WallWest` (walls with doorways/windows use `PreciseConvexDecomposition`; solid walls use `Box`)
  - `<Room>_Ceiling` (`Box`)
  - `<Room>_TrimAndPillars` (`CanCollide = false` for decorative beams/conduits)
- Snap room lengths and widths to **4-stud (`1.12 m`) modular increments** so adjacent rooms align seamlessly with zero gaps or z-fighting.
