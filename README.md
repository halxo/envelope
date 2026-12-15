# Envelope — Reimagined Roblox Studio AI Workflow & Full-Map MCP

Envelope fixes the biggest weak points of AI game development in Roblox Studio instead of rebuilding coding tools from scratch, and works across **Claude Code / Claude Desktop**, **Antigravity**, **ChatGPT (Developer Mode / Connectors)**, and **OpenAI Codex CLI**.

## Core Capabilities
1. **Gemini Prompt Refinement Gate**: Pressing **Enter** inside Roblox Studio sends your prompt + a live **Smart Studio Snapshot** + your active **Visual Style Vault** to **Gemini (`gemini-3.5-flash-lite`, free API key)**. Inspect or edit the detailed blueprint, then **Accept**, **Request New Prompt** (with optional steering note), or **Send Original Unmodified**.
2. **Full-Map World Builder (Multi-Zone + Terrain + 1-to-Many Instancing)**:
   - Multi-zone **Spatial Layout Graph** (`declare_world_layout`) with BFS reachability, 3D building overlap checks, walkable ramp/stair slope validation (`<= 42°`), and horizon perimeter framing.
   - Native Roblox Smooth Terrain (`studio_generate_terrain`) with automatic flat building pads & terrain-painted roads/bridges (`studio_build_paths`).
   - **1-to-Many Modular Kit Instancing & Scatter** (`studio_place_asset_instances`, `studio_scatter_zone`) — model 1 streetlamp/tree/wall in Blender, stamp 20–150× across the map, and swap all copies in 1 click via `studio_autoswap_imported_meshes`.
3. **Unlimited Hero Models + Parallel Headless Blender Workers + Hard-Enforced 2–3× Critique**:
   - Playable-First **7-Phase Game Director** (`layout` → `playable_slice` → `environment` → `hero_assets` [unlimited hero models sliced into focused batches] → `dressing` → `scene_review` → `gameplay_and_qa`).
   - **Parallel Headless `blender --background` Workers** (`blender_parallel_build_and_critique`, `blender_parallel_refine_and_critique`, `blender_parallel_bake_and_export`) running crash-safe `CYCLES_CPU` renders in parallel.
   - **Per-Pass `.blend` Snapshots + Auto-Rollback** (automatically reverts Blender if a pass wipes multi-materials or drops in score) + **Reusable Local Asset Library** (`.envelope/library/<styleId>/`).
4. **Living World Systems, Game-Feel & Real Studio QA**:
   - `--!strict` runtime libraries: `ArticulatedPropController`, `JuiceController`, `VfxEmitterLib`, `AudioController`, `RoundLoopManager`, `ZoneAtmosphereController`, `ObjectiveWayfinder`, `WorldInteractionKit` (doors/elevators/pickups/Studio-safe DataStore), and `NpcPatrolController`.
   - Pre-write static Luau syntax guard on `studio_write_script` + live Studio Luau compiler (`loadstring`) & cross-script integrity audit (`studio_verify_game_integrity` & `studio_audit_map`).
5. **Place-Locked Visual Style Vaults + Lazy Atomic Notes**: Only ONE Visual Style Vault loads into context (`medium-realism` default, `low-poly`, `cartoony`, `realistic-pbr`, `retro-classic-roblox`) with cached high-res online references + drop-in custom images.

---

## Quick Start

### 1. Prerequisites
- **Node.js ≥ 22.18** (runs Envelope's TypeScript natively with zero runtime npm dependencies!)
- **Free Google AI Studio API Key** (`GEMINI_API_KEY`) for Gemini Prompt Refinement & 3D Visual Critique
- **Blender** (for headless parallel workers and/or live [`ahujasid/blender-mcp`](https://github.com/ahujasid/blender-mcp) on port `9876`)
- **Roblox Studio** with **Allow HTTP Requests** enabled in Game Settings → Security

### 2. Setup Plugin, MCP Configs & Reference Images
```bash
node src/cli.ts setup
```
This builds `dist/Envelope.rbxmx`, installs it into detected Roblox Studio `Plugins` folders, links Claude / Antigravity / Codex MCP configs, and caches style references.

### 3. Run the Envelope Local Daemon
```bash
node src/cli.ts daemon
```
- **Roblox Studio Plugin** connects to `http://127.0.0.1:44812`
- **Web Control Center** opens at `http://127.0.0.1:44812/ui` (configure Gemini/Open Cloud/MCP Bearer Token keys, browse the Asset Library, run Auto-Swap / Audit Map / Verify Integrity)
- **Streamable HTTP MCP Endpoint (ChatGPT / Codex / Remote MCP)**: `http://127.0.0.1:44812/mcp`
- **Stdio MCP Server (Claude Code / Claude Desktop / Antigravity / Codex CLI)**: `node src/cli.ts mcp`

---

## Connecting ChatGPT & OpenAI Codex

Envelope implements **MCP Streamable HTTP** (`POST /mcp`, `GET /mcp`, `DELETE /mcp`) with OpenAI-strict tool JSON Schemas and `readOnlyHint` tool annotations so ChatGPT works natively.

### Option A: ChatGPT Web / Desktop (Developer Mode / MCP Connectors)
1. Start the Envelope daemon (`node src/cli.ts daemon`) and set runner profile to **`external-mcp`** in `/ui`.
2. *(Recommended security before tunneling)* Set an **MCP HTTP Bearer Token** in `/ui` Settings (or `export ENVELOPE_MCP_TOKEN="your-secret-token"`).
3. Expose port `44812` over HTTPS using Cloudflare Tunnel or ngrok:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:44812
   ```
4. In **ChatGPT → Settings → Connectors / Apps → Developer Mode → Create Connector**:
   - **MCP Server URL**: `https://<your-tunnel-domain>/mcp`
   - **Authentication**: `None` (if no token set) or `Bearer` / `API Key` header matching your `ENVELOPE_MCP_TOKEN`.
5. In chat, enable the **Envelope** connector and tell ChatGPT:
   > *"Call `get_pending_studio_prompt` from Envelope and execute the active phase."*

### Option B: OpenAI Codex CLI (`codex`)
Add to `~/.codex/config.toml` (or run `node src/cli.ts setup` if `~/.codex` exists):
```toml
[mcp_servers.envelope]
command = "node"
args = ["/path/to/envelope/src/cli.ts", "mcp"]
```
Or point Codex at the live Streamable HTTP server:
```toml
[mcp_servers.envelope]
url = "http://127.0.0.1:44812/mcp"
```

---

## Testing
```bash
node --test tests/*.test.ts
```
