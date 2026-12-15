---
title: Whole-Scene Assembly and Critique Protocol (Milestone 1)
tags: [mcp, world-design, scene-critique, layout, blender, workflow]
summary: Mandatory step-by-step protocol from declaring the spatial layout graph to building 3 asset layers, running whole-scene Gemini critique, and placing into Studio via anchorIds.
---

# Whole-Scene Assembly & Critique Protocol

Follow this exact sequence on every game/environment prompt:

1. **Declare Spatial Layout First**: Call `declare_world_layout` with rooms, R15-safe doorways (`>= 4.5 × 7.5 studs`), ceiling heights (`>= 10 studs`), `spawnPoint` + `lookAtStuds`, and named `anchors` for every environment, hero, and dressing asset. Fix any validation errors immediately.
2. **Scaffold Studio Anchors**: Call `studio_scaffold_world_anchors` to create `Workspace.<WorldName>`, the oriented `SpawnLocation`, and anchor marker folders in Roblox Studio.
3. **Declare All 3 Asset Layers**: Call `declare_assets` assigning `role`:
   - `environment` (`tier: "critical"`): Rooms, walls, floors, ceilings, windows, walkways.
   - `hero` (`tier: "critical"`): Focal interactive gameplay objects.
   - `dressing` (`tier: "standard"`): Ceiling lights, conduits, signs, furniture, clutter.
4. **Build & Critique Critical Assets**: Build each critical asset in Blender and complete 2–3 passes of `critique_critical_asset` until approved.
5. **Assemble Whole Scene in Blender & Run `critique_assembled_scene`**: Position the room shell, hero assets, and dressing props at the exact `blenderCoordinates` returned by `declare_world_layout` and call `critique_assembled_scene`. Envelope renders `player_eye`, `hero_three_quarter`, `opposite_corner`, and `top_floorplan` (with a 5.5-stud cyan R15 scale dummy!) and sends them to Gemini. Fix any enclosure, scale, sightline, grounding, or dead-space flaws and re-run until `verdict == "approved"`.
6. **Export Using `anchorId`**: Call `export_asset_to_roblox(assetId, anchorId=...)` so Envelope snaps each exported mesh/placeholder into Studio at its exact validated world position and rotation!
