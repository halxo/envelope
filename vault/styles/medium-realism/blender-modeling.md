# Medium Realism — Blender Modeling Rules

## Strict Triangle Budgets
| Asset Class | Target Triangles | Hard Max |
|---|---|---|
| Small Prop (lantern, weapon, tool, mug, crate) | 800 – 2,500 | 4,000 |
| Medium Prop / Furniture / Tree | 1,800 – 4,500 | 7,000 |
| Hero Prop / Vehicle / Detailed Weapon | 4,000 – 9,500 | 12,000 |
| Building Exterior (split by modular parts if >10k) | 5,000 – 10,000 per mesh | 10,000 per Roblox mesh |

*Note: Roblox's per-MeshPart limit is 10,000 triangles (20,000 for newer importer splits). For buildings/vehicles above 9,000 tris, split cleanly into logical named sub-meshes (e.g. `Shop_Structure`, `Shop_Roof`, `Shop_TrimProps`) inside one Blender export!*

## Geometry & Topology Specifications
- **Shading**: Smooth Shading + **Weighted Normals** + **2-segment Bevels** (`width = 0.012–0.025 m`) on structural edges so Roblox `Future` specular highlights run smoothly along corners.
- **Cylinders**: `12–16` sides for pipes/handles/barrels, `18–24` sides for large wheels/arches/columns.
- **Structural Realism**: Include real functional joinery — lintels above doors/windows, sill ledges, brackets under shelves/overhangs, crossbars, pommel + crossguard + fuller on swords, separate wheel hubs/tires on vehicles.
- **UVs**: Clean non-overlapping `UVMap` (Smart UV Project with `island_margin=0.02` minimum or seam-unwrapped) ready for `1024×1024` PBR texture baking / `SurfaceAppearance`.
- **Origin & Orientation**: Applied transforms `(1, 1, 1)`, origin at bottom-center `(0, 0, min_z)`, front facing `-Y` (`-Z` in Roblox).
