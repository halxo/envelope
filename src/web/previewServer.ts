import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { STATE_DIR } from "../core/config.ts";
import type { VaultManager } from "../vault/vaultManager.ts";

/**
 * Serves the lightweight local Web Critique & Vault Viewer (`http://127.0.0.1:44812/ui`)
 * plus static render images (`/renders/...`) and cached style references (`/vault-refs/...`).
 */
export function tryHandlePreviewRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  vault: VaultManager,
): boolean {
  if (req.method === "GET" && (pathname === "/" || pathname === "/ui")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PREVIEW_HTML);
    return true;
  }

  if (req.method === "GET" && pathname.startsWith("/renders/")) {
    const rel = decodeURIComponent(pathname.slice("/renders/".length));
    const rendersRoot = path.resolve(STATE_DIR, "renders");
    const target = path.resolve(rendersRoot, rel);
    if (!target.startsWith(rendersRoot + path.sep) || !fs.existsSync(target)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Render not found");
      return true;
    }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache" });
    fs.createReadStream(target).pipe(res);
    return true;
  }

  if (req.method === "GET" && pathname.startsWith("/scene-renders/")) {
    const rel = decodeURIComponent(pathname.slice("/scene-renders/".length));
    const rendersRoot = path.resolve(STATE_DIR, "scene-renders");
    const target = path.resolve(rendersRoot, rel);
    if (!target.startsWith(rendersRoot + path.sep) || !fs.existsSync(target)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Scene render not found");
      return true;
    }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache" });
    fs.createReadStream(target).pipe(res);
    return true;
  }

  if (req.method === "GET" && pathname.startsWith("/vault-refs/")) {
    const parts = pathname.slice("/vault-refs/".length).split("/");
    const styleId = decodeURIComponent(parts[0] ?? "");
    const refId = decodeURIComponent(parts[1] ?? "");
    const manifest = vault.referenceCache.readManifest(styleId);
    const match = manifest.find((r) => r.id === refId);
    if (!match || !match.localPath || !fs.existsSync(match.localPath)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Style reference not cached locally");
      return true;
    }
    const ext = path.extname(match.localPath).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    res.writeHead(200, { "Content-Type": mime, "Cache-Control": "max-age=3600" });
    fs.createReadStream(match.localPath).pipe(res);
    return true;
  }

  return false;
}

const PREVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Envelope — 3D Critique & Visual Style Viewer</title>
<style>
  :root {
    --bg: #0f1218;
    --panel: #171c26;
    --panel2: #1f2634;
    --border: #2c3547;
    --text: #e8edf7;
    --muted: #93a0b8;
    --accent: #6366f1;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Inter, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
  header { display: flex; justify-content: space-between; align-items: center; padding: 14px 22px; background: var(--panel); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 10; }
  header h1 { font-size: 16px; margin: 0; letter-spacing: 0.4px; }
  .pill { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: var(--panel2); border: 1px solid var(--border); color: var(--muted); }
  .pill.ok { border-color: var(--ok); color: var(--ok); }
  main { max-width: 1320px; margin: 0 auto; padding: 20px; display: grid; gap: 20px; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
  .card h2 { margin: 0 0 12px; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
  .grid-angles { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
  .angle-tile { background: var(--panel2); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .angle-tile img { width: 100%; height: 175px; object-fit: cover; display: block; background: #0a0c10; }
  .angle-tile .label { padding: 6px 8px; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; }
  .pass-block { border-top: 1px solid var(--border); margin-top: 14px; padding-top: 14px; }
  .badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 6px; text-transform: uppercase; }
  .badge.critical { background: rgba(239,68,68,.18); color: #fca5a5; }
  .badge.major { background: rgba(245,158,11,.18); color: #fcd34d; }
  .badge.minor { background: rgba(99,102,241,.2); color: #c7d2fe; }
  .badge.approved { background: rgba(34,197,94,.2); color: #86efac; }
  .badge.needs_revision { background: rgba(245,158,11,.2); color: #fde68a; }
  .weak-list { list-style: none; padding: 0; margin: 10px 0 0; display: grid; gap: 8px; }
  .weak-list li { background: var(--panel2); padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); font-size: 13px; line-height: 1.45; }
  .fix { color: #a5b4fc; margin-top: 4px; font-size: 12px; }
  button { background: var(--accent); color: white; border: none; border-radius: 6px; padding: 7px 12px; font-weight: 600; cursor: pointer; font-size: 12px; }
  button:hover { filter: brightness(1.1); }
  .muted { color: var(--muted); font-size: 13px; }
  .settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
  .field { display: flex; flex-direction: column; gap: 4px; }
  .field label { font-size: 12px; color: var(--muted); }
  .field input, .field select { background: var(--panel2); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-size: 13px; }
  .row-actions { display: flex; gap: 10px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
</style>
</head>
<body>
<header>
  <h1>ENVELOPE — 3D Critique & Style Reference Viewer</h1>
  <div style="display:flex;gap:10px;align-items:center;">
    <span id="studioStatus" class="pill">Studio: Checking...</span>
    <select id="headerStylePicker" onchange="switchStyle(this.value)" style="background:var(--panel2);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:5px 10px;font-size:12px;">
      <option value="medium-realism">Style: medium-realism</option>
    </select>
    <button onclick="refreshAll()">Refresh</button>
  </div>
</header>
<main>
  <section class="card">
    <h2>Settings &amp; API Keys <span id="settingsHint" class="muted">Native browser clipboard-friendly config</span></h2>
    <div class="settings-grid">
      <div class="field">
        <label>Active Runner Profile</label>
        <select id="cfgRunner">
          <option value="claude-code">claude-code (Claude Code CLI)</option>
          <option value="antigravity">antigravity (agy CLI)</option>
          <option value="anthropic-api">anthropic-api (Direct API)</option>
          <option value="external-mcp">external-mcp (Antigravity IDE / Claude Desktop)</option>
        </select>
      </div>
      <div class="field">
        <label id="lblGeminiKey">Gemini Free API Key</label>
        <input id="cfgGeminiKey" type="password" placeholder="Paste AIza... (leave blank to keep saved)" />
      </div>
      <div class="field">
        <label>Gemini Prompt Refiner Model</label>
        <input id="cfgRefinerModel" type="text" placeholder="gemini-3.5-flash-lite" />
      </div>
      <div class="field">
        <label>Gemini 3D Visual Critic Model</label>
        <input id="cfgCriticModel" type="text" placeholder="gemini-3.5-flash-lite" />
      </div>
      <div class="field">
        <label id="lblOpenCloudKey">Roblox Open Cloud API Key</label>
        <input id="cfgOpenCloudKey" type="password" placeholder="Paste Open Cloud key (leave blank to keep saved)" />
      </div>
      <div class="field">
        <label>Roblox Creator Type &amp; ID</label>
        <div style="display:flex;gap:6px;">
          <select id="cfgCreatorType" style="width:95px;">
            <option value="user">user</option>
            <option value="group">group</option>
          </select>
          <input id="cfgCreatorId" type="text" placeholder="User ID or Group ID" style="flex:1;" />
        </div>
      </div>
      <div class="field">
        <label>Blender MCP Addon Port</label>
        <input id="cfgBlenderPort" type="number" placeholder="9876" />
      </div>
      <div class="field">
        <label id="lblAnthropicKey">Anthropic API Key (optional, for anthropic-api runner)</label>
        <input id="cfgAnthropicKey" type="password" placeholder="Paste sk-ant-... (leave blank to keep saved)" />
      </div>
      <div class="field">
        <label id="lblMcpToken">MCP HTTP Bearer Token (optional, for ChatGPT / tunnel)</label>
        <input id="cfgMcpToken" type="password" placeholder="Secret token for /mcp (blank = localhost no-auth)" />
      </div>
    </div>
    <div id="mcpEndpointHint" class="muted" style="margin-top:8px;">ChatGPT / Codex Streamable HTTP MCP: <code>http://127.0.0.1:44812/mcp</code></div>
    <div class="row-actions">
      <button onclick="saveSettings()">Save Settings</button>
      <button onclick="testGemini()" style="background:var(--panel2);border:1px solid var(--border);">Test Gemini Key &amp; Model</button>
      <button onclick="testOpenCloud()" style="background:var(--panel2);border:1px solid var(--border);">Test Open Cloud Assets</button>
      <span id="saveMsg" class="muted"></span>
    </div>
  </section>
  <section class="card">
    <h2>Active Visual Style References <span id="activeStyleTitle" class="muted"></span></h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
      <input id="addRefUrl" type="url" placeholder="Paste any online image URL (https://...) to add to this style vault..." style="flex:2;min-width:240px;background:var(--panel2);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:7px 10px;font-size:12px;" />
      <input id="addRefTitle" type="text" placeholder="Short label (e.g. Medieval Tavern Reference)" style="flex:1;min-width:160px;background:var(--panel2);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:7px 10px;font-size:12px;" />
      <button onclick="addOnlineRef()">+ Add Online Ref</button>
    </div>
    <div id="styleRefs" class="grid-angles"><span class="muted">Loading style references...</span></div>
  </section>
  <section class="card">
    <h2>
      <span>Local .glb Staging, Auto-Swapper &amp; Live Studio QA <span id="stagingMeta" class="muted"></span></span>
      <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button onclick="copyStagingPath()" style="background:var(--panel2);border:1px solid var(--border);">Copy Staging Folder</button>
        <button onclick="runAutoSwap()" style="background:var(--ok);color:#06210f;">⇄ Auto-Swap Imported Meshes</button>
        <button onclick="runMapAudit()" style="background:var(--panel2);border:1px solid var(--accent);color:#c7d2fe;">🗺 Audit Map</button>
        <button onclick="runIntegrityCheck()" style="background:var(--accent);color:white;">✓ Verify Game Integrity</button>
      </span>
    </h2>
    <div id="swapMsg" class="muted" style="margin-bottom:8px;">Import staged <code>.glb</code> files via Roblox Studio's <strong>Import 3D</strong> button, then click Auto-Swap (1 imported .glb swaps all instanced/scattered copies!). Run <strong>Verify Game Integrity</strong> to compile every Luau script and audit the whole map.</div>
    <div id="qaReportRoot" style="margin-bottom:10px;"></div>
    <div id="stagingRoot"><span class="muted">No staged .glb files yet.</span></div>
  </section>
  <section class="card">
    <h2>
      <span>Game Director — Playable-First Multi-Zone Pipeline <span id="directorMeta" class="muted"></span></span>
      <span style="display:flex;gap:8px;align-items:center;">
        <button onclick="queueNextPhase()">▶ Queue Next Phase / Batch</button>
        <button onclick="clearDirector()" style="background:var(--panel2);border:1px solid var(--border);color:var(--muted);">Clear Plan</button>
      </span>
    </h2>
    <div id="directorMsg" class="muted" style="margin-bottom:8px;"></div>
    <div id="directorRoot"><span class="muted">No active multi-phase game plan yet. Accept a refined prompt in Studio to start a playable-first build automatically.</span></div>
  </section>
  <section class="card">
    <h2>
      <span>Parallel Headless Blender Workers <span id="parallelMeta" class="muted"></span></span>
    </h2>
    <div id="parallelRoot"><span class="muted">No headless parallel Blender worker jobs yet. Use <code>blender_parallel_build_and_critique</code> / <code>blender_parallel_refine_and_critique</code> to model hero batches concurrently.</span></div>
  </section>
  <section class="card">
    <h2>
      <span>Reusable Local 3D Asset Library <span id="libraryMeta" class="muted"></span></span>
    </h2>
    <div id="libraryRoot" class="grid-angles"><span class="muted">Approved (&gt;=80/100) exported models automatically archive here for instant reuse across rooms &amp; games.</span></div>
  </section>
  <section class="card">
    <h2>
      <span>World Layout &amp; Whole-Scene Visual Critique <span id="worldMeta" class="muted"></span></span>
      <button onclick="clearWorld()" style="background:var(--panel2);border:1px solid var(--border);color:var(--muted);">Clear Layout &amp; Scenes</button>
    </h2>
    <div id="worldRoot"><span class="muted">No spatial world layout declared yet. Run a game prompt to generate rooms, anchors, and whole-scene renders.</span></div>
  </section>
  <section class="card">
    <h2>
      <span>Tracked Blender Assets &amp; Gemini Critique Passes (1 → 2 → 3)</span>
      <button onclick="clearAllAssets()" style="background:rgba(239,68,68,.18);border:1px solid var(--bad);color:#fca5a5;">Clear All Models</button>
    </h2>
    <div id="assetsRoot"><span class="muted">No 3D assets tracked yet. Run a prompt in Roblox Studio to begin.</span></div>
  </section>
</main>
<script>
async function approveAsset(id) {
  await fetch('/api/assets/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
  await refreshAll();
}

async function removeAsset(id, name) {
  if (!confirm('Remove "' + name + '" and its rendered previews from the UI?')) return;
  await fetch('/api/assets/' + encodeURIComponent(id), { method: 'DELETE' });
  await refreshAll();
}

async function clearAllAssets() {
  if (!confirm('Clear ALL previous game model previews from the UI? (Staged .glb files are kept.)')) return;
  await fetch('/api/assets/clear', { method: 'POST' });
  await refreshAll();
}

let currentStagingDir = '';

async function copyStagingPath() {
  if (!currentStagingDir) return;
  try {
    await navigator.clipboard.writeText(currentStagingDir);
    document.getElementById('swapMsg').textContent = 'Copied staging path: ' + currentStagingDir;
  } catch {
    document.getElementById('swapMsg').textContent = 'Staging path: ' + currentStagingDir;
  }
}

async function runAutoSwap() {
  const msg = document.getElementById('swapMsg');
  msg.textContent = 'Swapping imported meshes into Studio anchors...';
  const res = await fetch('/api/studio/autoswap', { method: 'POST' });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    msg.textContent = 'Auto-Swap error: ' + (data.error || 'Ensure Roblox Studio plugin is connected');
    return;
  }
  const r = data.result || {};
  const pendingNames = (r.pendingPlaceholders || []).map(p => p.assetName).join(', ');
  msg.textContent = 'Auto-Swapped ' + (r.swappedCount || 0) + ' model(s) cleanly!' +
    (pendingNames ? ' Still awaiting Import 3D: ' + pendingNames : ' Zero placeholders remaining.');
}

async function runMapAudit() {
  const qa = document.getElementById('qaReportRoot');
  qa.innerHTML = '<span class="muted">Running live Studio raycast Map Audit...</span>';
  const res = await fetch('/api/studio/audit-map', { method: 'POST' });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    qa.innerHTML = '<span class="badge critical">Audit Error</span> ' + (data.error || 'Studio plugin not connected');
    return;
  }
  const a = data.result || {};
  qa.innerHTML = '<div class="card" style="background:var(--panel2);padding:12px;">' +
    '<strong>Map Audit (' + (a.worldName || 'Workspace') + ')</strong> · Real Meshes: ' + (a.realMeshCount || 0) +
    ' · Pending Placeholders: ' + (a.placeholderCount || 0) +
    ' · Spawn Ground: <span class="badge ' + (a.spawnGroundOk ? 'approved' : 'critical') + '">' + (a.spawnGroundOk ? 'OK' : 'MISSING') + '</span>' +
    ' · Floating: ' + (a.floatingCount || 0) + ' · Over Void: ' + (a.noFloorCount || 0) +
    ' · Sparse Zones: ' + ((a.sparseZones || []).length) + '</div>';
}

async function runIntegrityCheck() {
  const qa = document.getElementById('qaReportRoot');
  qa.innerHTML = '<span class="muted">Compiling all Luau scripts &amp; verifying cross-script references in Studio...</span>';
  const res = await fetch('/api/studio/verify-integrity', { method: 'POST' });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    qa.innerHTML = '<span class="badge critical">Verify Error</span> ' + (data.error || 'Studio plugin not connected');
    return;
  }
  const r = data.result || {};
  const badgeCls = r.verdict === 'ship_ready' ? 'approved' : (r.errorCount > 0 ? 'critical' : 'needs_revision');
  const errItems = (r.errors || []).map(e => '<li><span class="badge critical">' + e.code + '</span> <strong>' + e.target + '</strong>: ' + e.message + '</li>').join('');
  const warnItems = (r.warnings || []).slice(0, 8).map(w => '<li><span class="badge major">' + w.code + '</span> <strong>' + w.target + '</strong>: ' + w.message + '</li>').join('');
  qa.innerHTML = '<div class="card" style="background:var(--panel2);padding:12px;">' +
    '<div><strong>Ship-Readiness Score: ' + (r.shipReadinessScore ?? 0) + '/100</strong> · <span class="badge ' + badgeCls + '">' + (r.verdict || 'checked') + '</span> · Scripts Compiled: ' + (r.compiledOk || 0) + '/' + (r.scriptsChecked || 0) + ' · Remotes: ' + (r.remoteCount || 0) + ' · UIs: ' + (r.screenGuiCount || 0) + '</div>' +
    (errItems || warnItems ? '<ul class="weak-list">' + errItems + warnItems + '</ul>' : '<div class="muted" style="margin-top:6px;">Zero compile errors, zero missing references, and clean map grounding!</div>') +
    '</div>';
}

async function queueNextPhase() {
  const msg = document.getElementById('directorMsg');
  msg.textContent = 'Queueing compact continuation brief for the active phase...';
  const res = await fetch('/api/director/queue-next-phase', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) {
    msg.textContent = 'Error: ' + (data.error || 'No active plan');
    return;
  }
  if (data.done) {
    msg.textContent = data.message || 'All 6 phases complete!';
  } else {
    msg.textContent = 'Queued phase "' + data.phaseId + '" to runner (' + data.dispatch.runnerProfile + ')! Tell Claude to call get_pending_studio_prompt.';
  }
  await refreshAll();
}

async function clearDirector() {
  if (!confirm('Clear the active 6-phase Game Plan?')) return;
  await fetch('/api/director/clear', { method: 'POST' });
  document.getElementById('directorMsg').textContent = '';
  await refreshAll();
}

async function clearWorld() {
  if (!confirm('Clear the current world layout and whole-scene critique renders?')) return;
  await fetch('/api/world/clear', { method: 'POST' });
  await refreshAll();
}

let settingsLoaded = false;

async function loadSettings() {
  const cfg = await fetch('/api/config').then(r => r.json());
  if (cfg.runner) {
    document.getElementById('cfgRunner').value = cfg.runner.activeProfile || 'claude-code';
    document.getElementById('lblAnthropicKey').textContent =
      'Anthropic API Key ' + (cfg.runner.hasAnthropicApiKey ? '[Configured]' : '[Not Set]');
  }
  if (cfg.gemini) {
    document.getElementById('lblGeminiKey').textContent =
      'Gemini Free API Key ' + (cfg.gemini.hasApiKey ? '[Configured]' : '[Not Set]');
    document.getElementById('cfgRefinerModel').value = cfg.gemini.promptRefinerModel || 'gemini-3.5-flash-lite';
    document.getElementById('cfgCriticModel').value = cfg.gemini.visualCriticModel || 'gemini-3.5-flash-lite';
  }
  if (cfg.roblox) {
    document.getElementById('lblOpenCloudKey').textContent =
      'Roblox Open Cloud API Key ' + (cfg.roblox.hasOpenCloudApiKey ? '[Configured]' : '[Not Set]');
    document.getElementById('cfgCreatorType').value = cfg.roblox.creatorType || 'user';
    document.getElementById('cfgCreatorId').value = cfg.roblox.creatorId || '';
  }
  if (cfg.blender) {
    document.getElementById('cfgBlenderPort').value = cfg.blender.port || 9876;
  }
  if (cfg.bridge) {
    document.getElementById('lblMcpToken').textContent =
      'MCP HTTP Bearer Token ' + (cfg.bridge.hasMcpAuthToken ? '[Configured]' : '[Open Localhost]');
    const endpoint = 'http://' + (cfg.bridge.host || '127.0.0.1') + ':' + (cfg.bridge.port || 44812) + '/mcp';
    document.getElementById('mcpEndpointHint').innerHTML =
      'ChatGPT / Codex Streamable HTTP MCP: <code>' + endpoint + '</code> · For ChatGPT Web, tunnel with <code>cloudflared tunnel --url http://127.0.0.1:' + (cfg.bridge.port || 44812) + '</code> and connect <code>https://&lt;tunnel&gt;/mcp</code>';
  }
  settingsLoaded = true;
}

async function saveSettings() {
  const msg = document.getElementById('saveMsg');
  msg.textContent = 'Saving...';
  const patch = {
    runner: { activeProfile: document.getElementById('cfgRunner').value },
    gemini: {
      promptRefinerModel: document.getElementById('cfgRefinerModel').value.trim(),
      visualCriticModel: document.getElementById('cfgCriticModel').value.trim(),
    },
    roblox: {
      creatorType: document.getElementById('cfgCreatorType').value,
      creatorId: document.getElementById('cfgCreatorId').value.trim(),
    },
    blender: {
      port: Number(document.getElementById('cfgBlenderPort').value) || 9876,
    },
  };
  const gKey = document.getElementById('cfgGeminiKey').value.trim();
  if (gKey) patch.gemini.apiKey = gKey;
  const ocKey = document.getElementById('cfgOpenCloudKey').value.trim();
  if (ocKey) patch.roblox.openCloudApiKey = ocKey;
  const aKey = document.getElementById('cfgAnthropicKey').value.trim();
  if (aKey) patch.runner.anthropicApiKey = aKey;
  const mcpTok = document.getElementById('cfgMcpToken').value.trim();
  if (mcpTok) patch.bridge = { mcpAuthToken: mcpTok };

  const res = await fetch('/api/config', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (res.ok) {
    document.getElementById('cfgGeminiKey').value = '';
    document.getElementById('cfgOpenCloudKey').value = '';
    document.getElementById('cfgAnthropicKey').value = '';
    document.getElementById('cfgMcpToken').value = '';
    msg.textContent = 'Saved to envelope.config.json!';
    await loadSettings();
  } else {
    msg.textContent = 'Save failed.';
  }
}

async function testOpenCloud() {
  const msg = document.getElementById('saveMsg');
  msg.textContent = 'Testing Roblox Open Cloud Assets permission...';
  const res = await fetch('/api/roblox/test-open-cloud', { method: 'POST' });
  const data = await res.json();
  if (data.ok) {
    msg.textContent = 'Open Cloud OK: ' + data.message;
  } else {
    msg.textContent = 'Open Cloud Error (' + (data.status || res.status) + '): ' + (data.error || 'Unknown');
  }
}

async function testGemini() {
  const msg = document.getElementById('saveMsg');
  msg.textContent = 'Testing Gemini API...';
  const res = await fetch('/api/gemini/test', { method: 'POST' });
  const data = await res.json();
  if (res.ok && data.ok) {
    msg.textContent = 'Gemini OK (' + data.model + '): ' + data.reply;
  } else {
    msg.textContent = 'Gemini Error: ' + (data.error || 'Unknown error');
  }
}

async function switchStyle(styleId) {
  await fetch('/api/vault/active-style', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ styleId }),
  });
  await refreshAll();
}

async function addOnlineRef() {
  const picker = document.getElementById('headerStylePicker');
  const styleId = picker.value || 'medium-realism';
  const url = document.getElementById('addRefUrl').value.trim();
  const title = document.getElementById('addRefTitle').value.trim() || 'Online Visual Reference';
  if (!url) return;
  const res = await fetch('/api/vault/style/' + encodeURIComponent(styleId) + '/add-reference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, title, focus: title, caption: title }),
  });
  if (res.ok) {
    document.getElementById('addRefUrl').value = '';
    document.getElementById('addRefTitle').value = '';
    await refreshAll();
  }
}

async function refreshAll() {
  const [healthRes, stylesRes, assetsRes, worldRes, directorRes, stagingRes, libraryRes, parallelRes] = await Promise.all([
    fetch('/api/health').then(r => r.json()),
    fetch('/api/vault/styles').then(r => r.json()),
    fetch('/api/assets').then(r => r.json()),
    fetch('/api/world/layout').then(r => r.json()),
    fetch('/api/director/plan').then(r => r.json()),
    fetch('/api/studio/staging').then(r => r.json()),
    fetch('/api/library').then(r => r.json()).catch(() => ({ entries: [] })),
    fetch('/api/parallel/jobs').then(r => r.json()).catch(() => ({ jobs: [] }))
  ]);
  const st = document.getElementById('studioStatus');
  st.textContent = healthRes.studioConnected ? 'Studio: Connected' : 'Studio: Waiting for Plugin';
  st.className = 'pill ' + (healthRes.studioConnected ? 'ok' : '');

  const activeId = healthRes.activeStyleId || 'medium-realism';
  const picker = document.getElementById('headerStylePicker');
  if (stylesRes.styles && stylesRes.styles.length > 0) {
    picker.innerHTML = stylesRes.styles.map(s =>
      '<option value="' + s.id + '"' + (s.id === activeId ? ' selected' : '') + '>Style: ' + s.name + '</option>'
    ).join('');
  }

  const styleData = await fetch('/api/vault/style/' + encodeURIComponent(activeId)).then(r => r.json());
  document.getElementById('activeStyleTitle').textContent = styleData.name + ' (' + styleData.id + ')';
  const refsRoot = document.getElementById('styleRefs');
  if (styleData.references && styleData.references.length > 0) {
    refsRoot.innerHTML = styleData.references.map(ref => {
      const src = ref.localPath ? '/vault-refs/' + encodeURIComponent(styleData.id) + '/' + encodeURIComponent(ref.id) : ref.url;
      return '<div class="angle-tile">' +
        '<img src="' + src + '" alt="' + ref.title + '" />' +
        '<div class="label"><strong>' + ref.title + '</strong><br/>' + ref.focus + '</div>' +
      '</div>';
    }).join('');
  } else {
    refsRoot.innerHTML = '<span class="muted">No references cached yet. Run <code>node src/cli.ts sync-refs</code>.</span>';
  }

  if (stagingRes && stagingRes.stagingDir) {
    currentStagingDir = stagingRes.stagingDir;
    const files = stagingRes.files || [];
    document.getElementById('stagingMeta').textContent = files.length + ' file(s) in ' + stagingRes.stagingDir;
    const stagingRoot = document.getElementById('stagingRoot');
    if (files.length === 0) {
      stagingRoot.innerHTML = '<span class="muted">No staged .glb files yet.</span>';
    } else {
      stagingRoot.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
        files.map(f => '<span class="pill">' + f.name + ' (' + Math.max(1, Math.round(f.bytes / 1024)) + ' KB)</span>').join('') +
        '</div>';
    }
  }

  const directorRoot = document.getElementById('directorRoot');
  const directorMeta = document.getElementById('directorMeta');
  if (directorRes && directorRes.plan && directorRes.progress) {
    const p = directorRes.plan;
    const pr = directorRes.progress;
    directorMeta.textContent = p.title + ' · ' + pr.completedPhases + '/' + pr.totalPhases + ' phases done · Active: ' + pr.currentPhaseId;
    const pills = p.phases.map(ph => {
      const icon = ph.status === 'completed' ? '✓' : ph.status === 'skipped' ? '↷' : ph.status === 'in_progress' ? '●' : '○';
      const cls = ph.status === 'completed' ? 'pill ok' : ph.status === 'in_progress' ? 'badge minor' : 'pill';
      return '<span class="' + cls + '">' + icon + ' ' + ph.title + '</span>';
    }).join(' ');
    const b = pr.assetsByRole;
    const hb = pr.heroBatching || { total: b.hero.total, completed: b.hero.exported, batchSize: 3, currentBatch: 1, totalBatches: 1 };
    const zoneChips = (pr.zones && pr.zones.length > 0)
      ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">' +
        pr.zones.map(z => '<span class="pill">🗺 ' + z.name + ' (' + z.exportedAssets + '/' + z.totalAssets + ')</span>').join('') +
        '</div>'
      : '';
    const stats = '<div class="muted" style="margin-top:8px;">Build: <strong>' + (pr.buildOrder || 'playable-first') +
      '</strong> · Map: ' + (pr.mapScale || 'single_room') + ' (' + (pr.zoneCount || 0) + ' zone(s)) · Hero Batch <strong>' + hb.currentBatch + '/' + hb.totalBatches +
      '</strong> (' + b.hero.exported + '/' + b.hero.total + ' exported, unlimited cap) · Env: ' + b.environment.exported + '/' + b.environment.total +
      ' · Dressing: ' + b.dressing.exported + '/' + b.dressing.total +
      ' · Scene Passes: ' + pr.sceneCritiqueCount + '</div>';
    directorRoot.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;">' + pills + '</div>' + stats + zoneChips;
  } else {
    directorMeta.textContent = '';
    directorRoot.innerHTML = '<span class="muted">No active multi-phase game plan yet. Accept a refined prompt in Studio to start a playable-first build automatically.</span>';
  }

  const parallelRoot = document.getElementById('parallelRoot');
  const parallelMeta = document.getElementById('parallelMeta');
  const pJobs = (parallelRes && parallelRes.jobs) ? parallelRes.jobs : [];
  parallelMeta.textContent = pJobs.length > 0 ? pJobs.length + ' recent headless job(s) · ' + (parallelRes.blenderBin || 'blender') : (parallelRes.blenderBin || 'blender');
  if (pJobs.length === 0) {
    parallelRoot.innerHTML = '<span class="muted">No headless parallel Blender worker jobs yet.</span>';
  } else {
    parallelRoot.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      pJobs.slice(0, 12).map(j => {
        const cls = j.status === 'completed' ? 'badge approved' : j.status === 'failed' ? 'badge critical' : 'badge minor';
        const sec = j.durationMs ? ' (' + (j.durationMs / 1000).toFixed(1) + 's)' : '';
        const sc = j.score !== undefined ? ' · ' + j.score + '/100' : '';
        return '<span class="' + cls + '">' + j.assetName + ' [' + j.kind.replace(/_/g, ' ') + ']' + sc + sec + '</span>';
      }).join('') + '</div>';
  }

  const libraryRoot = document.getElementById('libraryRoot');
  const libraryMeta = document.getElementById('libraryMeta');
  const libEntries = (libraryRes && libraryRes.entries) ? libraryRes.entries : [];
  libraryMeta.textContent = libEntries.length + ' reusable model(s) archived';
  if (libEntries.length === 0) {
    libraryRoot.innerHTML = '<span class="muted">No reusable library models archived yet. Exported models scoring &gt;=80/100 save here automatically.</span>';
  } else {
    libraryRoot.innerHTML = libEntries.slice(0, 24).map(e => {
      const img = e.previewImagePath
        ? '<img src="/api/library/' + encodeURIComponent(e.id) + '/preview" alt="' + e.name + '" />'
        : '<div style="height:175px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:12px;">No Preview</div>';
      return '<div class="angle-tile">' + img +
        '<div class="label"><strong>' + e.name + '</strong> · ' + e.score + '/100<br/>' +
        e.styleId + ' · ' + e.role + ' · ' + (e.dimensionsStuds || []).join('×') + ' studs</div></div>';
    }).join('');
  }

  const worldRoot = document.getElementById('worldRoot');
  const worldMeta = document.getElementById('worldMeta');
  if (worldRes && worldRes.layout) {
    const l = worldRes.layout;
    worldMeta.textContent = l.worldName + ' (' + l.settingType + ') · ' + l.rooms.length + ' room(s) · ' + l.anchors.length + ' anchor(s)';
    const roomsHtml = l.rooms.map(r =>
      '<span class="pill">' + r.name + ' (' + r.sizeStuds.join('×') + ' studs)</span>'
    ).join(' ');
    const scenePasses = worldRes.scenePasses || [];
    const sceneHtml = scenePasses.length === 0
      ? '<p class="muted" style="margin-top:8px;">Layout declared — waiting for whole-scene Blender assembly &amp; critique pass.</p>'
      : scenePasses.map(p => {
          const imgs = (p.renders || []).map(r =>
            '<div class="angle-tile"><img src="' + r.relativeUrl + '" alt="' + r.angle + '"/><div class="label">' + r.angle.replace(/_/g, ' ') + '</div></div>'
          ).join('');
          const flaws = (p.weakPoints || []).map(w =>
            '<li><span class="badge ' + w.severity + '">' + w.severity + '</span> <strong>[' + w.category + ' · ' + w.location + ']</strong> ' + w.problem +
            '<div class="fix">Scene Fix: ' + w.exactFix + '</div></li>'
          ).join('');
          return '<div class="pass-block">' +
            '<div><strong>Whole-Scene Pass #' + p.passNumber + '</strong> · Score: <strong>' + p.score + '/100</strong> · <span class="badge ' + p.verdict + '">' + p.verdict + '</span> · Meshes: ' + p.sceneStats.meshObjectCount + ' · Total Tris: ' + p.sceneStats.totalTriangles + '</div>' +
            '<p class="muted">' + p.summary + '</p>' +
            '<div class="grid-angles">' + imgs + '</div>' +
            '<ul class="weak-list">' + (flaws || '<li>No scene flaws reported.</li>') + '</ul>' +
          '</div>';
        }).join('');
    worldRoot.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' + roomsHtml + '</div>' + sceneHtml;
  } else {
    worldMeta.textContent = '';
    worldRoot.innerHTML = '<span class="muted">No spatial world layout declared yet.</span>';
  }

  const assetsRoot = document.getElementById('assetsRoot');
  const assets = assetsRes.assets || [];
  if (assets.length === 0) {
    assetsRoot.innerHTML = '<span class="muted">No Blender assets declared yet.</span>';
    return;
  }

  assetsRoot.innerHTML = assets.map(a => {
    const approveBtn = a.status === 'ready_for_approval'
      ? '<button onclick="approveAsset(\\'' + a.id + '\\')">Approve for Roblox Export</button> '
      : '';
    const removeBtn = '<button onclick="removeAsset(\\'' + a.id + '\\', \\'' + String(a.name).replace(/'/g, '') + '\\')" style="background:rgba(239,68,68,.16);border:1px solid var(--bad);color:#fca5a5;">✕ Remove</button>';
    const actionsHtml = '<span style="display:flex;gap:6px;align-items:center;">' + approveBtn + removeBtn + '</span>';
    const passesHtml = (a.passes || []).map(p => {
      const imgs = (p.renders || []).map(r =>
        '<div class="angle-tile"><img src="' + r.relativeUrl + '" alt="' + r.angle + '"/><div class="label">' + r.angle + '</div></div>'
      ).join('');
      const flaws = (p.weakPoints || []).map(w =>
        '<li><span class="badge ' + w.severity + '">' + w.severity + '</span> <strong>[' + w.category + ' · ' + w.location + ']</strong> ' + w.problem +
        '<div class="fix">Blender Fix: ' + w.exactBlenderFix + '</div></li>'
      ).join('');
      return '<div class="pass-block">' +
        '<div><strong>Pass #' + p.passNumber + '</strong> · Score: <strong>' + p.score + '/100</strong> · <span class="badge ' + p.verdict + '">' + p.verdict + '</span> · Tris: ' + p.meshDiagnostics.triangleCount + ' · Studs: ' + p.meshDiagnostics.dimensionsStuds.join('×') + '</div>' +
        '<p class="muted">' + p.summary + '</p>' +
        '<div class="grid-angles">' + imgs + '</div>' +
        '<ul class="weak-list">' + (flaws || '<li>No weak points reported.</li>') + '</ul>' +
      '</div>';
    }).join('');

    const roleBadge = a.role ? ' <span class="pill">' + a.role + '</span>' : '';
    const pbrBadge = a.pbrBake ? ' <span class="badge approved">Baked ' + a.pbrBake.resolution + 'px PBR</span>' : '';
    const rigHtml = (a.articulatedSubParts && a.articulatedSubParts.length > 0)
      ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">' +
        a.articulatedSubParts.map(sp =>
          '<span class="pill">⚙ ' + sp.objectName + ' (' + sp.motionType + ' ' + sp.axis + ' ' + sp.minRange + '..' + sp.maxRange + ')</span>'
        ).join('') + '</div>'
      : '';

    return '<div class="card" style="margin-top:12px;background:var(--panel2)">' +
      '<h2><span>' + a.name + ' <span class="badge ' + a.tier + '">' + a.tier + '</span> <span class="badge ' + a.status + '">' + a.status + '</span>' + roleBadge + pbrBadge + '</span>' + actionsHtml + '</h2>' +
      '<div class="muted">' + a.description + ' · Passes: ' + a.passes.length + '/' + a.minPassesRequired + ' min (' + a.maxPassesAllowed + ' max) · Style: ' + a.styleId + (a.anchorId ? ' · Anchor: ' + a.anchorId : '') + (a.robloxAssetId ? ' · rbxassetid://' + a.robloxAssetId : '') + '</div>' +
      rigHtml +
      passesHtml +
    '</div>';
  }).join('');
}

loadSettings();
refreshAll();
setInterval(refreshAll, 5000);
</script>
</body>
</html>`;
