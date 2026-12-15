# Retro Classic Roblox — Blender Modeling Rules

## Strict Triangle Budgets
| Asset Class | Target Triangles | Hard Max |
|---|---|---|
| Small Classic Prop / Classic Gear (Sword, Rocket Launcher, Spawn) | 200 – 1,200 | 2,500 |
| Medium Prop / Classic Tree / Bench / Lamp | 400 – 1,800 | 3,000 |
| Hero Vehicle / Retro Building | 1,200 – 5,000 | 7,500 |

## Quantized Brick Construction Rules
- **Orthogonal Grid Discipline**: Build out of crisp rectangular prisms, 45° wedges, stepped arches, and blocky cylinders (`8–12` sides). NEVER use organic sculpted blobs or smooth Pixar-style curved bevels!
- **Micro Brick Seam**: Add a tiny `0.004 m` 1-segment chamfer between stacked color blocks so brick joints read crisply like assembled classic Roblox parts without rounding the boxy silhouette.
- **Studs**:
  - For small/medium hero props (≤20 studs footprint), physically model 8-sided cylindrical studs (`r = 0.078 m`, `h = 0.038 m`) centered on every exposed `0.28 m` top grid cell.
  - For large buildings (>20 studs), use a tiled crisp stud texture/normal map on exposed horizontal tops OR model studs only on hero ledges/roof trims to keep triangle counts clean.
- **Shading**: **Flat Shading** (`shade_flat()`) on all brick faces; Auto Smooth (`35°`) ONLY on cylindrical barrels/handles/stud sides.
- **Origin & Orientation**: Applied scale `(1,1,1)`, bottom-center `(0,0,min_z)` snapped to grid, front facing `-Y` (`-Z` Roblox).
