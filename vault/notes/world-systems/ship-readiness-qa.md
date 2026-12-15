---
id: world-systems/ship-readiness-qa
title: Automated Studio Ship-Readiness QA & Cross-Script Integrity
category: world-systems
tags: [qa, verify, loadstring, compiler, integrity, remotes, audit, playtest]
summary: Always run studio_verify_game_integrity and studio_audit_map before finishing gameplay_and_qa to catch compile errors, broken require/RemoteEvent references, floating props, and placeholder IDs.
---

# Ship-Readiness QA Checklist

Before marking `gameplay_and_qa` complete:

1. **Run `studio_verify_game_integrity`**:
   - Compiles EVERY `Script`, `LocalScript`, and `ModuleScript` inside Studio using Roblox's real Luau compiler (`loadstring`) — catches any syntax/compile issue authoritatively.
   - Verifies every `WaitForChild("...")` / `FindFirstChild("...")` target against real DataModel names so no script hangs forever on a misspelled `RemoteEvent`, `ModuleScript`, or `Workspace` prop.
   - Flags placeholder `"rbxassetid://0"` / `"rbxassetid://123456"` asset IDs and non-responsive pure-pixel `ScreenGui` frames.
   - Combines with `studio_audit_map` (spawn ground check, floating props, empty void objects, sparse dead zones) into a **0–100 Ship-Readiness Score**.

2. **Self-Heal Immediately**:
   - Fix every item under `errors` (and major `warnings`), then re-run `studio_verify_game_integrity` until `errors.length === 0` and `shipReadinessScore >= 85`.
