# Realistic PBR — Blender Modeling Rules

## Strict Triangle Budgets (Roblox MeshPart Cap = 10,000 tris/mesh)
| Asset Class | Target Triangles | Hard Max per Sub-Mesh |
|---|---|---|
| Small Precision Prop (gadget, weapon, fixture) | 1,500 – 4,500 | 7,000 |
| Medium Prop / Furniture / Industrial Equipment | 3,000 – 7,500 | 9,500 |
| Hero Vehicle / Complex Architecture | Split into modular sub-meshes | 9,500 per sub-mesh |

## Precision Geometry Rules
- **Micro-Bevels & Weighted Normals**: Every real-world sharp edge gets a `0.004–0.015 m` 2–3 segment Bevel modifier (`limit_method='ANGLE'`, `angle_limit=30°`) + `WeightedNormal` modifier (applied before export!) so reflections catch real physical corner highlights.
- **Smooth Curvature**: Use `20–32` sides on prominent cylinders/wheels/pipes and `12–16` sides on small bolts/rails so curves never facet up close.
- **Assembly Separation**: Build realistic panel gaps (`0.003–0.008 m` inset seams), fasteners, hinges, brackets, vents, and rubber seals so the silhouette and surface read as manufactured objects.
- **UV & Texel Density**: Unwrap cleanly with uniform texel density (`~512 px/m` for hero props) and zero overlapping UV islands so `1024×1024` PBR textures (`ColorMap`, `MetalnessMap`, `RoughnessMap`, `NormalMap`) bake cleanly.
- **Pivot & Orientation**: Scale `(1,1,1)` applied, origin at bottom-center `(0,0,min_z)`, front facing `-Y` (`-Z` Roblox).
