---
title: Critical Asset 2-3x Gemini Refinement Protocol
tags: [mcp, 3d, blender, critical-asset, critique, gemini, workflow]
summary: Mandatory step-by-step protocol for labeling critical assets, building in Blender, completing 2-3 Gemini critique passes, and exporting to Roblox.
---

# Critical Asset Refinement Protocol

## Non-Negotiable Rules
1. **NO 3D Modeling in Roblox Studio**: Never build 3D meshes, props, weapons, vehicles, or buildings out of Roblox `Part`s in Studio. ALL 3D assets MUST be authored in Blender via Blender MCP.
2. **Explicit Asset Classification**: At the start of any task involving 3D assets, call `declare_assets` and classify every asset:
   - `tier: "critical"` — Hero props, focal buildings, primary weapons/tools, vehicles, NPCs/creatures, centerpieces, or any asset the player views up close.
   - `tier: "standard"` — Minor background filler (simple stepping stone, basic fence post, distant crate).
3. **Hard-Enforced 2–3× Refinement Loop**:
   - Step A: Load the active Visual Style Vault (`get_active_style_vault`) and view its reference images (`get_style_references`).
   - Step B: Build the initial complete 360° mesh + materials in Blender using `blender_execute_python` (matching exact meter dimensions = `studs * 0.28`, bottom-center pivot, `-Y` front).
   - Step C: Call `critique_critical_asset(assetId)`. Envelope automatically runs the 6-angle Blender render rig (`front`, `back`, `side_right`, `three_quarter`, `top`, `wireframe`) + mesh hygiene audit, sends all 6 images + active style reference images + critique rubric to Gemini, and returns a harsh, structured weak-point checklist with exact Blender fixes.
   - Step D: Fix **EVERY** `critical` and `major` weak point returned by Gemini in Blender, then call `critique_critical_asset(assetId)` again.
   - Repeat for **at least 2 passes (up to 3 max)** until Gemini approves and Envelope marks the asset export-eligible.
4. **Export & Place**: Only after Envelope unlocks the asset, call `export_asset_to_roblox(assetId)` to export `.glb`/`.fbx`, upload via Open Cloud (or stage locally), and place cleanly in Roblox Studio.
