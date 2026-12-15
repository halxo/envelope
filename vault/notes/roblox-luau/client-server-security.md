---
title: Roblox Client-Server Architecture and Remote Security
tags: [luau, security, remotes, server, client, exploit-prevention]
summary: Strict server authority rules, RemoteEvent/RemoteFunction validation, rate-limiting, and folder layout standards.
---

# Client-Server Architecture & Remote Security

## Folder Placement (Zero Ambiguity)
- `ReplicatedStorage/Shared/` — Shared `ModuleScript`s (constants, item configs, pure math/types).
- `ReplicatedStorage/Remotes/` — All `RemoteEvent` / `RemoteFunction` / `UnreliableRemoteEvent` instances.
- `ServerScriptService/Server/` — Server `Script`s and server-only `ModuleScript`s (currency, combat validation, persistence, spawning).
- `StarterPlayer/StarterPlayerScripts/Client/` — Client `LocalScript`s (input, camera, VFX, UI controllers).
- `StarterGui/` — `ScreenGui` interfaces (`ResetOnSpawn = false` for persistent HUD/menus).

## Zero-Trust Remote Rules
1. **NEVER trust client-sent prices, damage values, item stats, or target ownership.** The client sends an *intent* (`itemId: string`), and the server looks up authoritative price/stats in `ReplicatedStorage/Shared`.
2. **Validate EVERY argument type and range on the server**:
   ```luau
   if typeof(itemId) ~= "string" or #itemId > 64 then return end
   ```
3. **Add per-player cooldown / rate limiting** on every `OnServerEvent` handler (e.g., `0.2s–1.0s` debounce table cleaned on `PlayerRemoving`).
4. **NEVER invoke `RemoteFunction:InvokeClient()`** from the server (a malicious client can yield forever and hang server threads). Use `RemoteEvent:FireClient()` instead.
5. Keep `DataStoreService` calls wrapped in `pcall` with retry backoff and session locking or safe save-on-`PlayerRemoving` + `game:BindToClose`.
