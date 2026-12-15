# Realistic PBR — Materials & Color Palette

## Physically Based Calibration (Strictly Enforced)
- **Dielectric Albedo Floor/Ceiling**: Charcoal/asphalt NEVER darker than sRGB `#262628` (`0.02` linear); white paint/snow NEVER brighter than sRGB `#DBDBDB` (`0.72` linear).
- **Metals**: Pure metals MUST have `Metallic = 1.0` (only oxidized/painted surfaces use intermediate values near transitions):
  - Brushed Aluminum `#C8CCD0`, `Roughness = 0.24–0.36`
  - Gunmetal / Blackened Steel `#3A3D42`, `Roughness = 0.34–0.48`
  - Structural Concrete `#90918E`, `Metallic = 0.0`, `Roughness = 0.85–0.95`
  - Architectural Glass (separate object with `Transparency = 0.72` in Roblox, `Roughness = 0.05`, `Reflectance = 0.35`)
- **Texture Baking Rule**: Always bake procedural wear/scratches/AO to image maps (`1024×1024` PNG, OpenGL `+Y` tangent-space Normal map) if using procedural nodes — raw Blender procedural shaders do NOT transfer in FBX/GLB!
