---
title: Roblox Studio Undo Checkpoints and Plugin Safety
tags: [studio, changehistory, undo, plugin, safety]
summary: How Envelope Studio commands wrap mutations in ChangeHistoryService recordings and protect destructive operations.
---

# Studio Undo & Safety Protocol

## ChangeHistoryService Recording Standard
- Every Studio mutation executed through Envelope's MCP wraps edits in modern `ChangeHistoryService:TryBeginRecording(name, displayName)` and finishes with `ChangeHistoryService:FinishRecording(recordingId, Enum.FinishRecordingOperation.Commit)` (or `Cancel` on error).
- NEVER use the deprecated `ChangeHistoryService:SetWaypoint()` when `TryBeginRecording` is available; fall back gracefully only if unavailable.
- Group multi-property edits on one feature into a single atomic Undo step so `Ctrl+Z` cleanly reverts the whole AI turn.

## Destructive & Execution Guardrails
- Never delete `Workspace.Terrain`, `Workspace.Camera`, `Lighting`, `ReplicatedStorage`, or top-level Roblox services.
- Arbitrary Luau execution (`run_luau`) and automated playtest verification (`run_playtest`) are **disabled by default** and require the developer to explicitly enable them in the Envelope Settings tab.
- Always read existing script contents (`read_script`) BEFORE writing or patching so existing game logic is never clobbered blindly.
