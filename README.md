# Envelope — Reimagined Roblox Studio AI Workflow

Envelope fixes the three biggest weak points of AI coding in Roblox Studio instead of rebuilding coding tools from scratch:

1. **Gemini Prompt Refinement Gate**: Pressing **Enter** inside Roblox Studio sends your prompt + a live **Smart Studio Snapshot** + your active **Visual Style Vault** to **Gemini (`gemini-3.5-flash-lite` configurable, free API key)**. You inspect or edit the huge detailed blueprint, then **Accept**, **Request New Prompt** (with an optional tweak note), or **Send Original Unmodified**.
2. **Blender-Only 3D Modeling + Hard-Enforced 2–3× Gemini Visual Critique**: Claude never builds 3D models out of parts in Roblox Studio. Instead, Claude classifies assets (`critical` vs `standard`), builds in live **Blender MCP** (`ahujasid/blender-mcp`), and Envelope **hard-blocks Roblox export** on critical assets until **2–3 autonomous Gemini multimodal critique passes** (6-angle renders + wireframe + mesh hygiene + active style reference images) pass!
3. **Place-Locked Visual Style Vaults + Lazy Atomic Notes**: Only ONE Visual Style Vault loads into context (`low-poly`, `cartoony`, `medium-realism`, `realistic-pbr`, `retro-classic-roblox`), paired with curated online reference images (auto-cached locally + user drop-ins) and lazy-loaded Roblox/Blender engineering notes.

---

## Quick Start

### 1. Prerequisites
- **Node.js ≥ 22.18** (runs Envelope's TypeScript natively with zero runtime npm dependencies!)
- **Free Google AI Studio API Key** (`GEMINI_API_KEY`) for Gemini Prompt Refinement & 3D Visual Critique
- **Blender** with [`ahujasid/blender-mcp`](https://github.com/ahujasid/blender-mcp) enabled on port `9876` (for 3D modeling)
- **Roblox Studio** with **Allow HTTP Requests** enabled in Game Settings → Security (for local `127.0.0.1:44812` bridge)

### 2. Setup Plugin, MCP Links & Reference Images
```bash
# Build dist/Envelope.rbxmx, link Claude/Antigravity MCP configs, and cache style references:
node src/cli.ts setup

# Or build only the drop-in Roblox Studio plugin without modifying global MCP configs:
node src/cli.ts build-plugin
node src/cli.ts sync-refs
```
Drop `dist/Envelope.rbxmx` into your Roblox Studio **Plugins** folder (in Studio: **Plugins → Plugins Folder**), or sync `plugin/default.project.json` with Rojo.

### 3. Configure API Keys
Copy `envelope.config.example.json` to `envelope.config.json` (or edit directly inside the **Settings** tab in Roblox Studio):
```bash
export GEMINI_API_KEY="your-free-google-ai-studio-key"
# Optional: for automated Blender -> Roblox Open Cloud asset uploads
export ROBLOX_OPEN_CLOUD_API_KEY="your-open-cloud-key"
```

### 4. Run the Envelope Local Daemon
```bash
node src/cli.ts daemon
```
- **Roblox Studio Plugin** connects automatically to `http://127.0.0.1:44812`
- **3D Critique & Style Reference Web Viewer** opens at `http://127.0.0.1:44812/ui`
- **MCP Stdio Server** (auto-launched by Claude Code / Claude Desktop / Antigravity): `node src/cli.ts mcp`

---

## Visual Style Vaults & Custom Drop-In References
All 5 built-in vaults live in `vault/styles/`:
- `low-poly`
- `cartoony`
- `medium-realism`
- `realistic-pbr`
- `retro-classic-roblox`

To add your own visual references to any style, drop `.png`, `.jpg`, or `.webp` images into:
```
vault/styles/<style-id>/references/custom/
```
User drop-in references are automatically prioritized in Gemini's 3D critique loop and MCP `get_style_references` calls.

---

## Testing
```bash
node --test tests/*.test.ts
```
