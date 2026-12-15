# Realistic PBR — Roblox Studio Lighting & Integration

## Roblox Studio Lighting Settings
- `Lighting.Technology = Enum.Technology.Future`, `GlobalShadows = true`.
- `EnvironmentDiffuseScale = 1.0`, `EnvironmentSpecularScale = 1.0` (critical so metals reflect the Skybox naturally!).
- `Brightness = 2.6`, `ClockTime = 16.0`, `ExposureCompensation = -0.1`.
- `Atmosphere`: `Density = 0.34`, `Glare = 0.42`, `Haze = 2.2`.
- `ColorCorrectionEffect`: `Contrast = 0.14`, `Saturation = -0.06`, `Brightness = -0.02`.

## Studio Integration
- Always attach a proper `SurfaceAppearance` (with `ColorMap`, `MetalnessMap`, `RoughnessMap`, `NormalMap`) to imported `MeshPart`s.
- Use `RenderFidelity = Enum.RenderFidelity.Precise` on hero props/vehicles so LOD decimation doesn't distort precision bevels at mid-range.
- Match interior lights to real Kelvin color temperatures (`2700K` warm tungsten `[255, 198, 138]`, `5000K` neutral daylight `[245, 248, 255]`, `6500K` industrial fluorescent `[224, 238, 255]`) with `Shadows = true`.
