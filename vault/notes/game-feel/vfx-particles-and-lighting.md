---
title: Atmospheric VFX, Particles, and Dynamic Lighting Juice
tags: [game-feel, vfx, particles, lighting, atmosphere, juice, studio]
summary: Practical VFX placement recipes using VfxEmitterLib and studio_spawn_vfx_preset to bring rooms and interactions to life without hurting FPS.
---

# Atmospheric VFX, Particles & Dynamic Lighting

## 1. Install and Reuse `VfxEmitterLib`
Call `studio_install_game_feel_runtime` once per place to install `ReplicatedStorage.EnvelopeRuntime.VfxEmitterLib`.
Use `studio_spawn_vfx_preset` to attach live presets during world assembly, OR call `VfxEmitterLib.attach(target, preset, options)` dynamically in gameplay scripts!

## 2. Preset Placement Matrix
| Preset | Where to Place | Gameplay Trigger |
|---|---|---|
| `dust_motes` | Room ceiling center / sunbeam shaft | Always on (low `Rate = 8`, huge depth for zero FPS cost) |
| `energy_glow` | Reactor core, crystal, power conduit | Always on, scale intensity/color with gameplay state |
| `steam_vent` | Overhead pipes, valves, boilers | Trigger when pressure > 65% or valve opens |
| `sparks` | Electrical panels, consoles, damaged machinery | `handle:burst(30)` on overload, fault, or heavy switch throw |
| `smoke_plume` | Overheating engines, failing pumps | Enable during Warning/Critical danger states |
| `fire_burst` | Meltdown/hazard zones, torches, braziers | Enable on failure/combat ignition |
| `warning_strobe` | Above doorways, ceiling corners | Drive via `JuiceController.startStrobe(handle.light, ...)` during alarms |

## 3. Lighting Budget Discipline
- Keep `Shadows = true` ONLY on 2–4 hero focal lights per room (e.g. main core glow + key overhead fixture + emergency strobe). Set `Shadows = false` on small indicator LEDs to maintain locked 60fps in `Future` lighting.
- Pair every visual state change (normal → warning → critical) with a synchronized light color shift (`warm white` → `amber` → `pulsing crimson`).
