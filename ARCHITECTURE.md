# Envelope — Architecture Specification

Envelope reimagines the Roblox Studio AI workflow by fixing the three biggest weak points of AI game development instead of rebuilding coding tools from scratch:

1. **Weak User Prompts** → **Gemini Prompt Refinement Gate**
2. **Poor AI 3D Modeling** → **Blender-Only + Hard-Enforced 2–3× Gemini Visual Critique Loop**
3. **Context Bloat & Style Hallucination** → **Place-Locked Visual Style Vaults + Lazy Atomic Notes + Cached Online Reference Images**

---

## System Topology

```
┌──────────────────────────────────────────────────────────────────────┐
│ Roblox Studio (Unified Envelope Luau Plugin: DockWidgetPluginGui)    │
│  • Prompt Tab (Enter -> Gemini Refine -> Accept / Re-roll / Orig)    │
│  • Critique Tab (Live 2-3x Blender pass status + checklist)          │
│  • Vault Tab (Place-locked Visual Style selector + Apply Lighting)   │
│  • Settings Tab (Runner profile, Gemini models, safety toggles)      │
│  • ChangeHistoryService Undo-wrapped CRUD, Scripts, LogService       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP (127.0.0.1:44812)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Envelope Local Daemon & Unified MCP Server (TypeScript / Node.js)    │
│                                                                      │
│  ┌──────────────────────┐    ┌────────────────────────────────────┐  │
│  │ Gemini Prompt Refiner│    │ Pluggable Execution Runners        │  │
│  │ (Flash-Lite slot +   │───▶│ • Claude Code CLI (--resume)       │  │
│  │  Smart Studio Snap)  │    │ • Anthropic API (tool-use loop)    │  │
│  └──────────────────────┘    │ • Antigravity CLI (agy)            │  │
│                              │ • External MCP Host Queue          │  │
│  ┌──────────────────────┐    └──────────────────┬─────────────────┘  │
│  │ Atomic Notes &       │                       │ MCP (JSON-RPC 2.0) │
│  │ Active Style Vault   │◀──────────────────────┤                    │
│  │ (ONLY 1 style loaded │                       │                    │
│  │  + cached web refs)  │    ┌──────────────────▼─────────────────┐  │
│  └──────────┬───────────┘    │ Critical-Asset 3D State Machine    │  │
│             │                │ • Blocks export on critical assets │  │
│             ▼                │   until 2–3 Gemini passes finish   │  │
│  ┌──────────────────────┐    │ • Deterministic 6-angle render rig │  │
│  │ Gemini 3D Critic     │◀──▶│ • Roblox mesh checks + FBX/GLB     │  │
│  │ (Vision Flash slot)  │    └──────────────────┬─────────────────┘  │
│  └──────────────────────┘                       │                    │
│  ┌──────────────────────┐                       │ TCP/MCP            │
│  │ Local Web Viewer     │                       ▼                    │
│  │ localhost:44812/ui   │    ┌────────────────────────────────────┐  │
│  └──────────────────────┘    │ Live Blender + ahujasid/blender-mcp│  │
│                              └──────────────────┬─────────────────┘  │
│                                                 │ Export .fbx/.glb   │
│                                                 ▼                    │
│                              ┌────────────────────────────────────┐  │
│                              │ Hybrid Roblox Import               │  │
│                              │ • Open Cloud Assets API (auto)     │  │
│                              │ • Local staging + Studio fallback  │  │
│                              └────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
```

## Key Invariants

- **Blender-Only 3D Modeling**: Claude never builds 3D models out of Roblox `Part`s. Every 3D asset is authored in Blender via Blender MCP, inspected visually, validated for Roblox limits (`1 stud = 0.28m`, tri limits, normals, UVs, pivot), and exported as `.fbx`/`.glb`.
- **Hard-Enforced Critical Refinement**: Claude registers assets via `declare_assets`. Any asset marked `tier: "critical"` is state-locked inside Envelope: `export_asset_to_roblox` returns an enforcement error until at least `criticalMinPasses` (default `2`, max `3`) Gemini multimodal critique passes have executed with fresh multi-angle renders from Blender.
- **Zero Context Flooding**: Only ONE Visual Style Vault (locked to the current Roblox place unless explicitly overridden) is loaded into context. Shared engineering notes (Blender-to-Roblox export specs, Luau standards, Studio API gotchas) are indexed by compact frontmatter and loaded individually on demand via MCP.
- **Zero-Ambiguity Vaults**: Every Visual Style Vault defines strict quantitative specifications (poly budgets, stud-to-meter ratios, bevel/shading rules, exact hex/Color3 palettes, Roblox `Lighting`/`Atmosphere`/`SurfaceAppearance` presets, Gemini critique rubric, explicit anti-patterns, and curated online reference images cached locally).
- **Undo-Safe Studio Mutations**: Every Studio mutation tool wraps edits in `ChangeHistoryService:TryBeginRecording()` / `FinishRecording()` so Ctrl+Z in Roblox Studio cleanly reverts AI changes. Luau execution and automated playtest triggers are disabled by default and opt-in via Settings.
