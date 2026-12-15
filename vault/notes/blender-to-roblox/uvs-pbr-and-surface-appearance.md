---
title: UVs, PBR Textures, and Roblox SurfaceAppearance
tags: [blender, uv, pbr, textures, surface-appearance, baking]
summary: Export-safe Principled BSDF wiring, texture packing, OpenGL normal maps, and avoiding Blender-only procedural shaders.
---

# UVs, PBR Textures & SurfaceAppearance

## Export-Safe Material Rules
- Roblox FBX/GLB importers ONLY read **Principled BSDF** connections (`Base Color`, `Metallic`, `Roughness`, `Normal`, `Alpha`).
- **CRITICAL GOTCHA**: Blender procedural nodes (`NoiseTexture`, `VoronoiTexture`, `ColorRamp`, `ShaderNodeMix`, `AmbientOcclusion`) do **NOT** export in FBX or GLB! If you use procedural shading, you MUST bake them to PNG image textures (`Color`, `Roughness`, `Metallic`, `Normal`) and plug those `Image Texture` nodes directly into `Principled BSDF` before export.
- **Solid Color Materials**: For Low Poly / Cartoony / Retro styles without image textures, either:
  1. Assign distinct named `Principled BSDF` materials per color region (with solid `Base Color`, `Metallic`, `Roughness`), OR
  2. Pack face UVs onto a single clean color-palette PNG atlas (better draw-call performance in Roblox!).

## UV & Map Requirements
- Every exported mesh MUST have at least one UV layer named `UVMap` with zero NaN coordinates and `island_margin >= 0.015`.
- **Normal Maps**: Roblox uses **OpenGL (`+Y` green channel)** tangent-space normal maps (Blender's default bake format).
- **Resolution**: Maximum Roblox texture resolution is `1024×1024` (higher resolutions are downscaled by Roblox). Use `512×512` for small props and `1024×1024` for hero assets/buildings.
- **Transparency**: Separate transparent glass/energy panes into their own mesh object or use `SurfaceAppearance.AlphaMode = Enum.AlphaMode.Transparency`.
