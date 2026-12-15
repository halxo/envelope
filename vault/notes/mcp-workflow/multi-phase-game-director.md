---
title: Multi-Phase Autonomous Game Director Protocol (Milestone 3)
tags: [mcp, director, phases, resumable, workflow, full-game, context]
summary: How to build large 10-20 asset games cleanly across 6 crash-resumable phases using init_game_plan, complete_game_phase, and get_next_phase_brief.
---

# Multi-Phase Autonomous Game Director Protocol

Large Roblox games (rooms + 5–15 Blender assets + whole-scene critique + full server/client gameplay) should NEVER be rushed in one chaotic unstructured pass. Envelope's **Game Director** persists progress across 6 gated phases in `.envelope/game-plan.json`:

1. **`layout`**: Call `declare_world_layout`, `studio_scaffold_world_anchors`, `studio_install_articulation_runtime`, and `declare_assets` (automatically deduplicates asset names across retries!). Call `complete_game_phase("layout")`.
2. **`environment`**: Build, 2–3× critique, multi-material-safely enhance/bake, and export all `role: "environment"` room/shell meshes. Call `complete_game_phase("environment")`.
3. **`hero_assets`**: Build, pivot-snap (`blender_set_subpart_pivot` + `blender_validate_articulation`), 2–3× critique, PBR-bake safely, and export all `role: "hero"` critical assets. Call `complete_game_phase("hero_assets")`.
4. **`dressing`**: Build & export `role: "dressing"` lights, conduits, signs, furniture, and clutter. Call `complete_game_phase("dressing")`.
5. **`scene_review`**: Position all layers at layout coordinates in Blender and run `critique_assembled_scene` until enclosure, scale vs R15 dummy, and sightlines look cohesive. Call `complete_game_phase("scene_review")`.
6. **`gameplay_and_qa`**: Apply style lighting, author `--!strict` Server/Client/Shared Luau + `ArticulatedPropController` bindings + UI, verify clean `studio_get_output_logs`, and call `complete_game_phase("gameplay_and_qa")`.

## Crash & Turn-Limit Resumability
- If a chat session hits its turn limit or restarts, NEVER redo already-exported assets!
- Call `get_next_phase_brief` (or click **Queue Next Phase** in the Envelope UI) to receive a compact brief containing ONLY the remaining work for the active phase.
