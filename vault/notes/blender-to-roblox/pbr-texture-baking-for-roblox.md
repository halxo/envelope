---
title: Automated PBR Texture Baking for Roblox GLB Export
tags: [blender, pbr, baking, textures, surface-appearance, cycles, glb, materials]
summary: Multi-material-safe procedural PBR presets (upgradeAllMaterialSlots / targetMaterialName) and Cycles PBR texture baking for Roblox GLB export.
---

# Automated PBR Texture Baking for Roblox

## Why Bake Before Exporting to Roblox
Raw Blender procedural shaders (`NoiseTexture`, `Wave`, `AmbientOcclusion`, `ColorRamp`) do **NOT** transfer in `.glb` or `.fbx` exports — Roblox strips them down to flat solid colors.
For **`medium-realism`** and **`realistic-pbr`** assets, ALWAYS enhance materials safely and bake them into PNG PBR maps before exporting!

## Multi-Material Safety Rules (CRITICAL!)
- **NEVER overwrite a multi-material mesh (like a console with 10+ color/metal slots) with a single material!** Envelope's `blender_apply_pbr_preset` blocks that automatically.
- For multi-material props:
  - Pass **`upgradeAllMaterialSlots: true`** to enhance ALL existing opaque material slots independently (keeps dark iron frames, painted green doors, rubber pads, chrome trims, glowing lamps, and glass completely distinct while adding crevice AO, roughness variation, and micro-bump to each!).
  - OR pass **`targetMaterialName: "<slotName>"`** to upgrade ONE specific material slot in-place without touching any other faces.
- Only use single-object assignment on single-material objects (e.g. a concrete wall or rubber mat).

## Baking Step (`blender_bake_pbr_textures`)
- Packs tight non-overlapping UVs across baked opaque objects (`island_margin=0.004`), preserves transparent glass and emissive lamps untouched, and uses Cycles CPU Emission-routing so **100% metallic surfaces never bake black**!
- Outputs `baseColor.png` (with crevice AO), `roughness.png`, `metallic.png`, and `normal.png` (OpenGL `+Y` tangent space) at `512` or `1024` px, packs them, and rewires an export-ready `Principled BSDF` material for `.glb` export.
- **Note**: If a prop already relies purely on clean solid per-face `Principled BSDF` values + painted canvas/image labels (like gauge face dials!), do NOT blindly overwrite custom label textures — omit custom-labeled dial faces from `objectNames` when baking!
