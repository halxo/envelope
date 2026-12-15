# Medium Realism — Roblox Studio Lighting & Integration

## Roblox Studio Lighting Settings
- `Lighting.Technology = Enum.Technology.Future` (essential for authentic per-pixel PBR specular & point-light shadows).
- `Brightness = 2.1`, `ClockTime = 15.2` (golden late-afternoon directional angle), `GlobalShadows = true`.
- `EnvironmentDiffuseScale = 0.7`, `EnvironmentSpecularScale = 0.8`.
- `OutdoorAmbient = Color3.fromRGB(110, 122, 138)`, `Ambient = Color3.fromRGB(52, 56, 66)`.
- `Atmosphere`: `Density = 0.30`, `Haze = 1.8`, subtle neutral sky haze `[196, 208, 224]`.
- `ColorCorrectionEffect`: `Contrast = 0.12`, `Saturation = 0.02`, `Brightness = 0.0`.

## Studio Integration
- Attach `SurfaceAppearance` (with `AlphaMode = Enum.AlphaMode.Overlay` or `Transparency`) when PBR maps are baked.
- Use `CollisionFidelity = Enum.CollisionFidelity.PreciseConvexDecomposition` for enterable architecture/props; `Hull` for solid props.
- Pair architectural builds with realistic localized `PointLight` / `SpotLight` (`Shadows = true`, warm `2700K` = `Color3.fromRGB(255, 204, 145)`) inside lanterns/fixtures.
