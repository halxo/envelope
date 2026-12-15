# Medium Realism — Materials & Color Palette

## Color Discipline
- **Naturalistic Desaturation**: Keep base albedo saturation within `15%–45%` for primary materials (aged wood, mortar stone, forged steel, canvas) and `55%–70%` ONLY for intentional focal accents (banners, paint trim, glowing lanterns).
- **Albedo Value Range**: Never exceed `#DCDCDC` (0.86) for white plaster/snow and never drop below `#1E1E22` (0.12) for dark iron/leather — physically accurate PBR prevents blown-out highlights and crushed black voids in Roblox `Future` lighting.
- **Core Swatches**:
  - Aged Timber `#6E523C` | Weathered Stone `#7B7D80` | Lime Plaster `#CFC6B4`
  - Forged Iron `#3D424A` | Brushed Steel `#9FA6B0` | Aged Brass `#A68646`
  - Woven Fabric `#7C3236` (crimson) / `#334E68` (slate blue)

## PBR Roughness & Metallic Calibration
| Surface | Metallic | Roughness |
|---|---|---|
| Raw Wood / Brick / Plaster / Stone | `0.0` | `0.72 – 0.90` |
| Varnished Wood / Painted Metal | `0.0 – 0.15` | `0.38 – 0.55` |
| Leather / Fabric | `0.0` | `0.78 – 0.92` |
| Brushed Iron / Steel / Brass | `0.85 – 0.95` | `0.30 – 0.48` |
| Glass (separate mesh or AlphaMode Transparency) | `0.0` | `0.05 – 0.15` |

- **Export Rule**: Bake any procedural wear/grain to `1024×1024` PNG PBR maps (`ColorMap`, `MetalnessMap`, `RoughnessMap`, `NormalMap` in OpenGL `+Y` format) OR use clean multi-material slots with physically calibrated Principled BSDF values.
