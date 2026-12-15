# Low Poly Stylized — Materials & Color Palette

## Color Architecture
Use **color-palette atlas UVs** or **3–6 clean per-face Principled BSDF materials** — NEVER slap photorealistic photo textures (brick JPGs, wood photos) onto low-poly geometry!

### Baseline Palette Swatches (sRGB Hex)
- **Warm Wood**: Base `#9B643D`, Shadow/Dark `#6B4226`, Highlight Trim `#C48858`
- **Stylized Stone**: Base `#8A929A`, Shadow `#5E6670`, Warm Accent `#B2A99B`
- **Foliage Greens**: Bright Canopy `#56B847`, Mid Leaf `#3A8F3E`, Deep Shadow `#256634`
- **Stylized Metals**: Iron `#555E6B`, Steel `#9BA6B5`, Gold/Brass `#E8B23A`
- **Hero Accents** (use sparingly — ≤10% surface area): Cyan Energy `#38D9FF`, Crimson Banner `#D93D4A`, Amber Lantern `#FFB833`

## PBR Values for Roblox Export
- **Matte Surfaces (Wood, Stone, Cloth, Foliage)**: `Roughness = 0.78–0.92`, `Metallic = 0.0`, `Specular IOR Level = 0.25`.
- **Painted / Satin Surfaces (Vehicles, Ceramics)**: `Roughness = 0.45–0.60`, `Metallic = 0.0–0.1`.
- **Stylized Metals (Blades, Hinges, Gold)**: `Roughness = 0.28–0.42`, `Metallic = 0.80–0.95`.
- **UVs**: Every exported mesh MUST have a valid UV map (`UVMap`). For flat-color palette atlases, pack face UVs cleanly into solid color swatches with ≥4px padding to eliminate texture bleeding.
- **Shader Restriction**: Use ONLY `Principled BSDF` inputs that export via FBX/GLB (`Base Color`, `Metallic`, `Roughness`, `Normal`, `Emission`). Never rely on Blender-only procedural nodes (`NoiseTexture`, `ColorRamp`, `AmbientOcclusion` node) unless baked to PNG textures first!
