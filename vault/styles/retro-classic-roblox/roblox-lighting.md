# Retro Classic Roblox — Roblox Studio Lighting & Integration

## Roblox Studio Lighting Settings
- `Lighting.Technology = Enum.Technology.Voxel` (authentic crisp classic Roblox voxel lighting) — or `Compatibility` / clean `ShadowMap` if dynamic shadows are desired.
- `Brightness = 2.0`, `ClockTime = 14.0`, `GlobalShadows = true`.
- `OutdoorAmbient = Color3.fromRGB(128, 128, 128)`, `Ambient = Color3.fromRGB(90, 90, 90)`.
- Minimal haze (`Atmosphere.Density = 0.12`, `Haze = 0.4`) and bright clean blue classic skybox readability.

## Studio Integration
- Keep `MeshPart.Material = Enum.Material.Plastic` or `Enum.Material.SmoothPlastic` so classic plastic shading matches native Studio baseplates.
- Snap imported asset positions to whole or half studs (`math.round(x * 2) / 2`) in Roblox Workspace!
- `CollisionFidelity = Enum.CollisionFidelity.Box` for blocky props or `PreciseConvexDecomposition` for stepped staircases and enterable retro buildings.
