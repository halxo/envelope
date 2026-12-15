# Low Poly Stylized — Roblox Studio Lighting & Integration

## Roblox Studio Lighting Settings
- `Lighting.Technology = Enum.Technology.ShadowMap` (crisp, clean shadows without noisy specular bounce).
- `Lighting.Brightness = 2.4`, `ClockTime = 13.5`, `GlobalShadows = true`.
- `Lighting.OutdoorAmbient = Color3.fromRGB(145, 160, 185)` (cool fill shadows so dark faces stay legible and lively).
- `Atmosphere`: `Density = 0.24`, `Haze = 1.2`, cool sky tint `[205, 224, 248]`.
- `ColorCorrectionEffect`: `Saturation = 0.14`, `Contrast = 0.08`, `Brightness = 0.03`.

## MeshPart Import Rules in Studio
- `Anchored = true` for all environment/architectural props; `Anchored = false` + `WeldConstraint` only for vehicles/tools.
- `CollisionFidelity`:
  - `Enum.CollisionFidelity.Box` for simple crates/pillars/small decorative clutter (`CanCollide = false` for tiny accents).
  - `Enum.CollisionFidelity.Hull` for convex props, trees, rocks.
  - `Enum.CollisionFidelity.PreciseConvexDecomposition` ONLY for enterable buildings/doorways/arches.
- `RenderFidelity = Enum.RenderFidelity.Automatic` for small/medium props; `Enum.RenderFidelity.Precise` for hero focal centerpieces.
- `DoubleSided = false` (fix normals in Blender instead of enabling DoubleSided!).
- Avoid applying noisy Roblox built-in `Material` overrides like `Cobblestone` or `CorrodedMetal` over stylized low-poly meshes; keep `Enum.Material.SmoothPlastic` (or baked `SurfaceAppearance`).
