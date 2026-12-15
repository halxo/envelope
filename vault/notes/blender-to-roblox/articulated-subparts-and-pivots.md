---
title: Articulated Interactive Sub-Parts and Mechanical Pivots
tags: [blender, articulation, hinges, levers, dials, pivots, luau, tween]
summary: Rules for exporting moving levers, hinged covers, spinning valves, doors, and dial needles as separate pivot-aligned sub-meshes driven by ArticulatedPropController.
---

# Articulated Interactive Sub-Parts & Mechanical Pivots

## 1. Never Merge Moving Parts Into the Base Frame
Whenever a 3D asset has interactive moving controls (doors, flip-up SCRAM covers, sliding drawers, throttle/control rod levers, rotating dial needles, spinning valve wheels, push buttons):
- Keep the static body as one mesh (e.g. `ReactorConsole_Base`).
- Keep **EVERY moving part as its own separate named MESH object** (e.g. `Lever_Rod1`, `ScramCover_Glass`, `DialNeedle_Temp`, `ValveWheel`) inside the same asset's `blenderObjects` list!
- Declare all moving sub-parts in `declare_assets(..., articulatedSubParts: [...])` with exact `motionType`, `axis`, and `minRange..maxRange`.

## 2. Mechanical Pivot Placement (Zero Floating Spins)
Use Envelope's deterministic **`blender_set_subpart_pivot`** tool on EVERY moving sub-part so its Blender origin sits on the true mechanical axle/hinge without shifting geometry:
| Motion Type | Typical Example | Recommended Pivot Mode | Typical Range |
|---|---|---|---|
| `hinge` | Flip-up SCRAM cover | `back_bottom_hinge` | `0` to `105` deg (`X`) |
| `hinge` | Swinging room door | `left_hinge` or `right_hinge` | `0` to `95` deg (`Y` in Roblox / `Z` in Blender) |
| `hinge` | Control rod / throttle lever | `bottom_center` | `-40` to `40` deg (`X`) |
| `spin` | Coolant pipe valve wheel | `center` | `0` to `360` deg (`Z` or `Y`) |
| `dial_needle` | Analog temperature/pressure gauge needle | `bottom_center` or `center` | `-120` to `120` deg (`Z`) |
| `slide` | Sliding blast door or drawer | `center` | `0` to `6.0` studs (`X`/`Z`) |
| `press` | Red emergency push button | `bottom_center` | `0` to `-0.12` studs (`Y`) |

Always run **`blender_validate_articulation`** before exporting — it guarantees every moving sub-part exists, has applied `(1,1,1)` scale, and has its pivot anchored directly on its geometry!

## 3. Driving Animated Sub-Parts in Roblox Studio
Call **`studio_install_articulation_runtime`** once per place to install `ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController`. Exported articulated assets automatically carry `EnvelopeArticulationJson`, so Luau drives real 3D parts in 3 lines:
```luau
local ArticulatedPropController = require(ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController)
local rig = ArticulatedPropController.bind(consoleModel)
rig:setNormalized("Lever_Rod1", 0.75, 0.25)
rig:setPartState("ScramCover_Glass", 95, 0.3)
```
