---
title: Prompt Refinement Blueprint Contract
tags: [gemini, prompt-refiner, planning, snapshot, blueprint]
summary: Contract between Gemini Flash-Lite Prompt Refiner and Claude/Antigravity ensuring every accepted prompt is immediately actionable with zero guesswork.
---

# Prompt Refinement Blueprint Contract

Every prompt refined by Gemini Flash-Lite MUST include:
1. **Assumed Defaults**: Explicit bullet list at the top of any underspecified decisions filled in automatically so the developer can edit or steer before clicking Accept.
2. **Active Visual Style Binding**: Exact style vault ID (`low-poly`, `cartoony`, `medium-realism`, `realistic-pbr`, `retro-classic-roblox`) and whether it matches the place default or was explicitly overridden.
3. **Exact Studio Scene Targets**: Concrete DataModel paths grounded in the live Smart Studio Snapshot (existing `Workspace` landmarks, `ReplicatedStorage/Remotes`, `ServerScriptService`, `StarterGui`, coordinates/CFrames relative to selected/existing instances).
4. **3D Asset Manifest (Blender Only)**: Named list of every 3D asset with `critical` vs `standard` tier, exact target dimensions in studs AND meters (`studs * 0.28`), functional features required on all 360° sides, and placement coordinates in Roblox Studio.
5. **Luau Scripts & Architecture Plan**: Exact script paths, server/client responsibilities, RemoteEvent contracts, data validation rules, and UI hierarchy.
6. **Acceptance Criteria & Verification**: Concrete checks Claude must verify (Blender critique passes completed, Output logs clean, Undo checkpoints clean, style lighting applied if requested).
