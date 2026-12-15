---
title: Modern Typed Luau Standards and Deprecated API Avoidances
tags: [luau, roblox, scripting, strict-mode, task-library, deprecated]
summary: Non-negotiable modern Luau standards (--!strict, task library, attributes, typed remotes) so Claude never emits legacy 2018 Roblox idioms.
---

# Modern Typed Luau Standards

## Mandatory Conventions
- Start every `.luau` / `Script` / `LocalScript` / `ModuleScript` with `--!strict`.
- Use the **`task` library** exclusively:
  - `task.wait(n)` — NEVER `wait(n)`
  - `task.spawn(fn)` — NEVER `spawn(fn)`
  - `task.delay(n, fn)` — NEVER `delay(n, fn)`
- Use `workspace` (lowercase global) or `game:GetService("Workspace")`. Always fetch services via `game:GetService("ServiceName")` (NEVER `game.ReplicatedStorage` direct dot indexing before WaitForChild/GetService).
- Use `CFrame` + `PivotTo()` / `GetPivot()` for moving `Model`s — NEVER deprecated `SetPrimaryPartCFrame()` or `MoveTo()` (which vertically shifts models onto collisions).
- Use **Constraints** (`LinearVelocity`, `AlignPosition`, `AlignOrientation`, `VectorForce`, `WeldConstraint`) — NEVER deprecated `BodyVelocity`, `BodyPosition`, `BodyGyro`, or `Weld`.
- Use **Attributes** (`instance:SetAttribute` / `GetAttribute`) or `CollectionService` tags instead of littering `StringValue`/`IntValue` child objects unless explicitly required for legacy UI binding.
- Use `TweenService` for smooth UI/world animations and `RunService.Heartbeat` / `PreRender` (NEVER deprecated `RenderStepped` unless strictly necessary on client camera).
- Always disconnect `RBXScriptConnection`s or clean up via a Janitor/Trove pattern when instances are destroyed to prevent memory leaks.
