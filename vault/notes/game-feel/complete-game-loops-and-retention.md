---
title: Complete Replayable Game Loops and Progression
tags: [game-feel, game-loop, rounds, objectives, leaderstats, multiplayer, retention]
summary: Turning interactive 3D rooms into complete replayable games with RoundLoopManager, escalating events, scoring, win/fail states, and clean resets.
---

# Complete Replayable Game Loops

## 1. Never Ship a Sandbox With No Goal
A one-prompt game must feel like a **real game**, not just clickable buttons in a room. Use `ReplicatedStorage.EnvelopeRuntime.RoundLoopManager` on the server to guarantee a full loop:
1. **Onboarding / Lobby (5–8s)**: Display a 1-sentence objective banner (`"Keep core output above 60% for 3 minutes without exceeding 900°C!"`).
2. **Active Round With Dynamic Escalation**:
   - Introduce timed gameplay events every `25–45s` (e.g. power grid demand spike, coolant pump wear/trip, pressure surge, customer rush, enemy wave) so players must actively respond instead of walking away.
   - Award live score points to `leaderstats` (e.g. `ShiftsSurvived`, `Points`, `Credits`) via `loop:addScore(player, "Points", 10)` whenever players hit targets, repair faults, or survive waves!
3. **Clear Win / Failure Resolution**:
   - Call `loop:endRound("Victory", "Shift completed with zero meltdowns!")` or `loop:endRound("Meltdown", "Core exceeded critical threshold!")`.
   - Trigger dramatic end-of-round VFX + `JuiceController` camera shake / screen flash so winning or losing feels memorable.
4. **Clean Automatic Reset (`onReset`)**:
   - Reset all simulation numbers, restore all articulated 3D levers/covers/valves via `ArticulatedPropController:resetAll()`, clear alarm strobes/fire VFX, and launch the next round cleanly without memory leaks!
