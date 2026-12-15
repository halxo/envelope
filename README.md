<div align="center">

<img src="docs/assets/banner.svg" alt="Envelope — Roblox Studio AI Workflow & Full-Map MCP" width="100%" />

<br />

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.18%20Native%20TS-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Runtime%20Deps-0%20npm%20packages-6366f1?style=flat-square)](#quick-start)
[![MCP Tools](https://img.shields.io/badge/MCP%20Tools-56%20Tools-0284c7?style=flat-square)](#mcp-tool-catalog)
[![Clients](https://img.shields.io/badge/Works%20With-Claude%20%C2%B7%20ChatGPT%20%C2%B7%20Antigravity%20%C2%B7%20Codex-10b981?style=flat-square)](#ai-client-compatibility)
[![Blender](https://img.shields.io/badge/Blender-4.x%20%2F%205.x%20Headless%20%2B%20MCP-ea7600?style=flat-square&logo=blender&logoColor=white)](https://www.blender.org)
[![Tests](https://img.shields.io/badge/Tests-31%2F31%20Passing-22c55e?style=flat-square)](#testing)

**Envelope doesn't rebuild AI coding tools from scratch — it fixes the exact weak points that stop AI from building real Roblox games.**

[Why Envelope](#why-envelope) · [How Much It Improves AI Output](#how-much-envelope-improves-ai-output) · [Architecture](#how-it-works) · [Core Capabilities](#core-capabilities) · [Client Setup](#ai-client-compatibility) · [Quick Start](#quick-start) · [56 MCP Tools](#mcp-tool-catalog)

</div>

---

## Why Envelope

Modern coding agents like **Claude**, **ChatGPT**, **Codex**, and **Antigravity** are already strong Luau programmers—yet when asked to build a Roblox game, they consistently fail in the same four places:

1. **Blocky, amateur 3D models** built out of Roblox `Part` primitives or single-pass meshes with flat shading, broken pivots, and >10k triangle errors.
2. **Vague user prompts** that force the AI to hallucinate dimensions, DataModel paths, lighting moods, and missing game mechanics.
3. **Tiny single-room prototypes**—three props sitting on a flat gray baseplate instead of a connected, walkable, multi-zone world.
4. **Context bloat & silent breakage**—mixing incompatible visual styles, forgetting moving sub-parts, shipping silent sandboxes with no game loop, or crashing on typos and infinite `WaitForChild` hangs.

**Envelope** sits directly between **Roblox Studio**, **Blender**, and your AI coding agent via **56 specialized MCP tools** (over both **Stdio** and **Streamable HTTP `/mcp`**), a native **Roblox Studio GUI Plugin**, a **free-tier Gemini Refinement & Visual Critique Gate**, and a **local Web Control Center**.

---

## How Much Envelope Improves AI Output

<div align="center">
<img src="docs/assets/quality-lift.svg" alt="Envelope 3-Pass Blender Visual Critique & Full-Map Multiplier" width="100%" />
</div>

In real builds, raw first-pass AI models typically land around **~60/100** (flat silhouettes, unapplied scales, single-material blobs, floating origins). By hard-blocking Roblox export until **2–3 autonomous 6-angle Blender critique passes** complete against cached visual style references—with automatic `.blend` regression rollback—Envelope consistently lifts critical hero models to **90–94/100** under Roblox's 10,000-triangle limit while scaling from single-room demos to entire multi-zone maps.

| Capability | Raw AI Coding Agent | With Envelope |
| :--- | :--- | :--- |
| **3D Model Quality** | Blocky Studio `Part` assemblies or unverified single-pass meshes (~55–65/100) | **Blender-only** multi-material PBR models hard-gated by **2–3× multimodal 6-angle visual critiques** (**90+/100**, <10k tris, clean UVs & pivots) |
| **Regression Protection** | Later "polish" edits frequently wipe materials or collapse geometry | **Per-pass `.blend` snapshots + deterministic auto-rollback** automatically restore the best pass if a later pass wipes materials or drops score |
| **Hero Model Scale** | Context rot or rushed models after 3–4 props | **Unlimited hero models** sliced into focused 2–3 model batches + **Parallel Headless `blender --background` Workers** running concurrently on CPU Cycles |
| **Map & World Scale** | One small room or props floating on an empty baseplate | **Multi-zone interconnected maps** (BFS reachability, overlap & ≤42° slope checks), **Roblox Smooth Terrain** with auto-carved building pads, painted roads, and **1-to-150× modular instancing & scatter** |
| **Prompt Clarity** | Short prompts force the AI to guess layout, style, and paths | **Gemini Prompt Refinement Gate** expands short prompts using a live **Smart Studio Snapshot** + **Active Visual Style Vault** into an editable, zero-ambiguity blueprint |
| **Visual Consistency** | Mixes low-poly, neon, and realistic assets across turns | **Place-locked Visual Style Vaults** load **only 1 style** (`medium-realism`, `low-poly`, `cartoony`, `realistic-pbr`, `retro-classic-roblox`) with cached reference renders + custom drop-ins |
| **Playability & Game-Feel** | Silent walking prototypes with static props | **Playable-first 7-phase loop** + **9 `--!strict` Luau runtimes** (articulated levers/doors, camera trauma/VFX/audio, round loops, zone banners, 3D wayfinder, NPC pathfinding, Studio-safe DataStore) |
| **Script & Map Reliability** | Syntax typos (`fi`, `!=`), broken `WaitForChild`, floating props | **Pre-write static Luau guard** + live **Studio `loadstring` compiler**, cross-script reference check, and full-map raycast audit returning a **0–100 Ship-Readiness Score** |

---

## How It Works

```mermaid
flowchart LR
    A["Roblox Studio Plugin<br/>Prompt + Smart Snapshot"] --> B["Gemini 3.5-Flash-Lite<br/>Refinement Gate"]
    B --> C{"Developer Review<br/>Accept / Regenerate / Raw"}
    C --> D["Playable-First 7-Phase<br/>Game Director"]
    D --> E["Multi-Zone Layout +<br/>Terrain + Paths + Core Loop"]
    D --> F["Parallel Headless<br/>Blender Workers"]
    F --> G["6-Angle Cycles CPU Render<br/>+ 2-3x Gemini Visual Critic"]
    G -->|"Needs Fixes"| F
    G -->|"Regression"| H["Auto-Rollback to Best<br/>.blend Snapshot"]
    G -->|"Approved >= 80/100"| I["Stage .glb + Archive to<br/>Reusable Asset Library"]
    I --> J["1-Click Multi-Instance<br/>Studio Auto-Swapper"]
    J --> K["Living World Systems +<br/>Live Studio Integrity QA"]
```

---

## Core Capabilities

### 1. Gemini Prompt Refinement Gate *(Zero Guesswork)*
Pressing **Enter** inside Roblox Studio never dumps a vague one-liner straight onto your coding AI. Instead, Envelope captures a bounded **Smart Studio Snapshot** (selection, hierarchy, script index, lighting, recent Output errors) plus your **single active Visual Style Vault**, and sends it to **Gemini (`gemini-3.5-flash-lite`)** over a free Google AI Studio key.
- Review and edit the full structured blueprint before a single file changes.
- Click **Accept**, **Request New Prompt** (with an optional steering tweak), or **Send Original Unmodified**.

### 2. Unlimited Hero Models, 2–3× Visual Critique & Parallel Headless Workers
Real games need dozens of hero props, stations, machines, weapons, and doors—not three props in an empty box.
- **Hard-Enforced Critique Gate**: Critical assets are blocked from Roblox export until 2–3 multimodal passes evaluate `front`, `back`, `side_right`, `three_quarter`, `top`, and `wireframe` renders + bmesh diagnostics against cached style references.
- **Parallel Headless `blender --background` Pool**: Build, refine, PBR-bake, and export batches of 2–6 hero models simultaneously in isolated CPU-Cycles processes (`blender_parallel_build_and_critique`, `blender_parallel_refine_and_critique`, `blender_parallel_bake_and_export`)—zero GUI freezes, zero GPU driver deadlocks, and zero cross-asset naming collisions.
- **Per-Pass `.blend` Snapshots & Auto-Rollback**: Every pass archives a packed `.blend` file. If a later pass wipes multi-materials, collapses geometry, or drops ≥10 points, Envelope automatically restores the highest-scoring pass.
- **Articulation & Multi-Material PBR Baking**: Deterministic sub-part pivot snapping (`blender_set_subpart_pivot`), multi-slot PBR wear enhancement (`blender_apply_pbr_preset`), and Cycles Emission-routed texture baking (`blender_bake_pbr_textures`) so metals never bake black.
- **Reusable Local Asset Library**: Approved models (`≥80/100`) automatically archive to `.envelope/library/<styleId>/` so future rooms and games reuse proven assets instantly via `search_asset_library` and `reuse_library_asset`.

### 3. Full-Map World Builder *(Multi-Zone + Terrain + 1-to-Many Instancing)*
Envelope upgrades AI from single-room dioramas to complete, connected Roblox worlds:
- **Multi-Zone Spatial Layout Graph (`declare_world_layout`)**: Validates BFS reachability from Spawn across every building/courtyard/street/rooftop, prevents overlapping enclosed structures, enforces R15 doorway/ceiling clearances, and checks ramp/stair walkability (`≤42°`).
- **Native Smooth Terrain & Auto-Carved Pads (`studio_generate_terrain`, `studio_build_paths`)**: Generates chunked biomes (`flat_grounds`, `rolling_hills`, `coastal_island`, `industrial_valley`, `canyon_basin`, `snowy_highlands`) with natural perimeter cliffs and smoothly blended flat pads under every building, connected by terrain-painted roads or grounded bridges/ramps.
- **1 Model → 150× Map Instances (`studio_place_asset_instances`, `studio_scatter_zone`)**: Model one streetlamp, modular wall, tree, boulder, or crate in Blender, stamp it along lines or organically scatter across outdoor zones (with automatic building & spawn exclusion), then import **one** `.glb` and let **`studio_autoswap_imported_meshes`** clone-swap every single copy across the entire map in one undoable click.

### 4. Playable-First Game Director & Living World Systems
Instead of waiting on 25 models before you can press Play, Envelope builds a **playable vertical slice in Phase 2** and upgrades real 3D meshes progressively across **7 crash-resumable phases** (`layout` → `playable_slice` → `environment` → `hero_assets` → `dressing` → `scene_review` → `gameplay_and_qa`).

Nine plug-and-play `--!strict` Luau runtime modules install directly into `ReplicatedStorage.EnvelopeRuntime`:
- **Articulation**: `ArticulatedPropController` (smooth levers, hinged covers, doors, valves, dial needles)
- **Game-Feel**: `JuiceController` (trauma camera shake/FOV/flash/strobes), `VfxEmitterLib` (7 presets), `AudioController`, `RoundLoopManager` (Lobby → Countdown → Active → Ended → Reset + `leaderstats`)
- **Living World Systems**: `ZoneAtmosphereController` (zone entry banners, lighting/audio mood transitions), `ObjectiveWayfinder` (HUD card + glowing 3D waypoint chevron & guide beam), `WorldInteractionKit` (keycard/auto doors, elevators, pickups, inventory, Studio-safe `DataStoreService`), `NpcPatrolController` (`PathfindingService` patrol/chase/LOS + dialogue bubbles), plus auto-generated `WorldZonesConfig`.

### 5. Place-Locked Visual Style Vaults & Ship-Readiness QA
- **5 Curated Style Vaults** (`medium-realism`, `low-poly`, `cartoony`, `realistic-pbr`, `retro-classic-roblox`) with auto-cached high-resolution online reference images + custom drop-ins (`vault/styles/<style-id>/references/custom/`). Only the active place's single vault loads into context, paired with **23 lazy-loaded atomic engineering notes**.
- **Two-Layer Code & Map QA**: A zero-false-positive static Luau syntax guard intercepts broken writes before they touch Studio, and **`studio_verify_game_integrity`** compiles every script using Roblox Studio's real Luau compiler (`loadstring`), audits `WaitForChild`/Remote references, checks for floating or over-void props (`studio_audit_map`), and reports a **0–100 Ship-Readiness Score**.

---

## AI Client Compatibility

Envelope exposes **both Stdio MCP** and **Streamable HTTP MCP (`/mcp`)** with OpenAI-strict tool schemas and `readOnlyHint` annotations—so every major AI coding client connects natively.

| AI Client | Transport | Connection Setup |
| :--- | :--- | :--- |
| **Claude Code** | Stdio MCP | Auto-configured via `.mcp.json` (`node src/cli.ts setup`) |
| **Claude Desktop** | Stdio MCP | Auto-configured in `claude_desktop_config.json` (`node src/cli.ts setup`) |
| **Antigravity IDE / CLI** | Stdio MCP | Auto-configured in `~/.gemini/config/mcp_config.json` (`node src/cli.ts setup`) |
| **OpenAI Codex CLI** | Stdio or Streamable HTTP | Auto-configured in `~/.codex/config.toml` or `url = "http://127.0.0.1:44812/mcp"` |
| **ChatGPT Web / Desktop** *(Developer Mode)* | Streamable HTTP (`/mcp`) | Tunnel port `44812` over HTTPS (`cloudflared` / `ngrok`), set optional Bearer Token in `/ui`, connect `https://<tunnel>/mcp` |

<details>
<summary><strong>ChatGPT Developer Mode &amp; OpenAI Codex Setup Steps</strong></summary>

#### ChatGPT Web / Desktop (Connectors / Developer Mode)
1. Run `node src/cli.ts daemon` and set Runner Profile to **`external-mcp`** in `http://127.0.0.1:44812/ui`.
2. *(Recommended before exposing a tunnel)* Set an **MCP HTTP Bearer Token** in `/ui` Settings (or `export ENVELOPE_MCP_TOKEN="your-secret-token"`).
3. Expose port `44812` over HTTPS:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:44812
   ```
4. In **ChatGPT → Settings → Connectors / Apps → Developer Mode → Create Connector**:
   - **MCP Server URL**: `https://<your-tunnel-domain>/mcp`
   - **Authentication**: Bearer token matching your `ENVELOPE_MCP_TOKEN` (or `None` on localhost).
5. Enable the **Envelope** connector in chat and prompt:
   > *"Call `get_pending_studio_prompt` from Envelope and execute the active phase."*

#### OpenAI Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.envelope]
command = "node"
args = ["/absolute/path/to/envelope/src/cli.ts", "mcp"]
```
Or via Streamable HTTP while `node src/cli.ts daemon` is running:
```toml
[mcp_servers.envelope]
url = "http://127.0.0.1:44812/mcp"
```

</details>

---

## Quick Start

### 1. Prerequisites
- **Node.js ≥ 22.18** — runs TypeScript natively with **zero runtime npm dependencies**
- **Free Google AI Studio API Key** (`GEMINI_API_KEY`) for Gemini Prompt Refinement & Visual Critique
- **Blender 4.x / 5.x** (for parallel headless workers and/or live [`ahujasid/blender-mcp`](https://github.com/ahujasid/blender-mcp) on port `9876`)
- **Roblox Studio** with **Allow HTTP Requests** enabled (*Game Settings → Security*)

### 2. One-Command Setup
```bash
git clone https://github.com/halxo/envelope.git
cd envelope
node src/cli.ts setup
```
This builds the drop-in Roblox Studio plugin (`dist/Envelope.rbxmx`, 11 ModuleScripts), copies it into detected Roblox Studio `Plugins` directories (Windows, macOS, and Linux Vinegar/Flatpak), links your local AI MCP configs, and caches online style reference images.

### 3. Configure Keys & Launch the Daemon
```bash
node src/cli.ts daemon
```
Open **`http://127.0.0.1:44812/ui`** in your browser to:
- Paste your **Gemini Free API Key** (and optional Roblox Open Cloud / MCP Bearer Token)
- Switch the place-locked **Visual Style Vault** or add custom online reference URLs
- Monitor **Multi-Zone Map Progress**, **Unlimited Hero Batches**, **Parallel Headless Blender Workers**, and your **Reusable Asset Library**
- Run 1-click **Auto-Swap Imported Meshes**, **Audit Map**, and **Verify Game Integrity**

Check system health anytime with:
```bash
node src/cli.ts status
```

---

## MCP Tool Catalog

<details>
<summary><strong>View all 56 Envelope MCP Tools</strong></summary>

| Domain | MCP Tools |
| :--- | :--- |
| **Style Vaults & Atomic Notes (6)** | `list_style_vaults`, `get_active_style_vault`, `get_style_references`, `set_active_style_vault`, `search_atomic_notes`, `read_atomic_note` |
| **Playable-First Game Director (4)** | `init_game_plan`, `get_game_plan_status`, `get_next_phase_brief`, `complete_game_phase` |
| **Full-Map World Builder & Scene QA (12)** | `declare_world_layout`, `get_world_layout`, `studio_scaffold_world_anchors`, `studio_generate_terrain`, `studio_build_paths`, `studio_place_asset_instances`, `studio_scatter_zone`, `studio_audit_map`, `studio_verify_game_integrity`, `studio_install_world_systems`, `blender_assemble_zone_scene`, `critique_assembled_scene` |
| **3D Modeling, Critique & Asset Library (14)** | `declare_assets`, `list_tracked_assets`, `blender_get_scene_info`, `blender_execute_python`, `blender_reset_workspace`, `blender_rollback_asset_pass`, `search_asset_library`, `reuse_library_asset`, `blender_set_subpart_pivot`, `blender_validate_articulation`, `blender_apply_pbr_preset`, `blender_bake_pbr_textures`, `critique_critical_asset`, `export_asset_to_roblox` |
| **Parallel Headless Blender Workers (3)** | `blender_parallel_build_and_critique`, `blender_parallel_refine_and_critique`, `blender_parallel_bake_and_export` |
| **Game-Feel & Articulation Runtimes (3)** | `studio_install_articulation_runtime`, `studio_install_game_feel_runtime`, `studio_spawn_vfx_preset` |
| **Roblox Studio Bridge & Handoff (14)** | `studio_get_snapshot`, `studio_search_instances`, `studio_create_instance`, `studio_set_properties`, `studio_delete_instance`, `studio_read_script`, `studio_write_script`, `studio_patch_script`, `studio_apply_style_lighting`, `studio_autoswap_imported_meshes`, `studio_get_output_logs`, `studio_run_luau`, `studio_run_playtest`, `get_pending_studio_prompt` |

</details>

---

## Testing

```bash
node --test tests/*.test.ts
```

Runs all **31 automated tests** covering Visual Style Vault isolation, multi-zone BFS/overlap/slope validation, unlimited hero batching, per-pass `.blend` auto-rollback, reusable asset library, pre-write Luau syntax validation (verified with 0 false positives across all plugin & runtime `.luau` files), Living World Systems, parallel headless Blender worker concurrency, and ChatGPT/OpenAI Streamable HTTP MCP compatibility.

---

<div align="center">
<sub>Built for developers who want AI coding agents to ship complete, cohesive Roblox games—not gray boxes on a baseplate.</sub>
</div>
