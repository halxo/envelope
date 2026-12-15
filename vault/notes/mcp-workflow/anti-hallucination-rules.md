---
title: Zero-Hallucination Grounding Rules for Claude and Antigravity
tags: [anti-hallucination, grounding, mcp, verification]
summary: Hard operational rules preventing Claude or Antigravity from guessing Studio paths, inventing APIs, mixing visual styles, or skipping critiques.
---

# Zero-Hallucination Grounding Rules

1. **Never Invent Studio Paths**: Always inspect via `studio_get_snapshot` or `studio_search_instances` before modifying or referencing existing instances.
2. **Never Mix Visual Styles**: Follow ONLY the single active Visual Style Vault returned by `get_active_style_vault`. Never request or blend inactive style vaults.
3. **Never Guess Dimensions or Axes**: Always convert studs to meters using `0.28 m/stud` and orient assets `-Y` forward / `+Z` up in Blender.
4. **Never Skip Blender Critique Passes**: Envelope's state machine rejects `export_asset_to_roblox` until critical assets complete their required 2–3 Gemini critique passes.
5. **Read Before Overwriting**: Always call `studio_read_script` before editing existing Luau scripts.
6. **Verify Output Console**: After creating/updating scripts or placing assets, inspect `studio_get_output_logs` to catch runtime warnings or syntax issues immediately.
