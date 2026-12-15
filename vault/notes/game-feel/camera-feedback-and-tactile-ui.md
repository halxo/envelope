---
title: Tactile Camera Feedback and Responsive HUD Polish
tags: [game-feel, camera, shake, fov, hud, ui, feedback, juice]
summary: Calibrating trauma-based camera shake, FOV kicks, danger flashes, and crisp tactile HUD animations via JuiceController.
---

# Tactile Camera Feedback & HUD Polish

## 1. Trauma-Based Camera Shake Calibration (`JuiceController`)
Use `ReplicatedStorage.EnvelopeRuntime.JuiceController.addTrauma(amount)` — shake scales quadratically (`trauma^2`), keeping minor feedback subtle and emergencies unmistakable:
- Heavy mechanical lever throw / blast door latch: `addTrauma(0.18)`
- Steam burst / pump trip / electrical spark: `addTrauma(0.32)` + `punchFov(-2, 0.2)`
- SCRAM emergency slam: `addTrauma(0.45)` + `flashScreen(Color3.fromRGB(255, 190, 60), 0.18, 0.3)`
- Critical explosion / reactor meltdown: `addTrauma(0.90)` + `flashScreen(Color3.fromRGB(255, 35, 30), 0.45, 0.7)`

## 2. Diegetic + HUD Dual Readability
- Never rely ONLY on floating 2D text OR ONLY on tiny 3D needles — pair BOTH:
  - **Diegetic (In-World)**: Animated 3D levers/needles via `ArticulatedPropController`, physical green/amber/red status lamps, and `ProximityPrompt` action text (`HoldDuration = 0` for snappy switches, `0.3–0.6s` for heavy valves/guards).
  - **HUD (On-Screen)**: Compact top-center Objective & Phase banner (bound directly to `ReplicatedStorage.EnvelopeRuntime` attributes `Phase`, `TimeRemaining`, `ObjectiveText`, `Outcome`), clean bottom-right numeric readouts, and crisp hover/press tweens (`0.12s` `Quad Out`).
