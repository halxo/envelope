# Cartoony Stylized — Roblox Studio Lighting & Integration

## Roblox Studio Lighting Settings
- `Lighting.Technology = Enum.Technology.ShadowMap`, `Brightness = 2.7`, `ClockTime = 14.0`, `GlobalShadows = true`.
- `OutdoorAmbient = Color3.fromRGB(162, 174, 212)` (soft lavender-blue shadows that make warm colors pop).
- `ColorCorrectionEffect`: `Saturation = 0.24`, `Contrast = 0.10`, `Brightness = 0.04`.
- `BloomEffect`: `Intensity = 0.35`, `Size = 22`, `Threshold = 1.15` (soft glow on bright emissive lanterns/crystals).

## Studio Integration
- Keep `MeshPart.Material = Enum.Material.SmoothPlastic` unless a baked stylized `SurfaceAppearance` is attached.
- `CollisionFidelity`: `Hull` for rounded props, `PreciseConvexDecomposition` for enterable shops/arches, `Box` with `CanCollide = false` for overhanging signs/leaves.
- Always verify scale next to an R15 dummy (`5.5 studs`): doors should feel generously oversized (`5.5 × 8.0 studs`).
