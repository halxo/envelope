# Cartoony Stylized — Blender Modeling Rules

## Strict Triangle Budgets
| Asset Class | Target Triangles | Hard Max |
|---|---|---|
| Small Prop (coin chest, potion, weapon, toy) | 500 – 1,800 | 3,000 |
| Medium Prop / Furniture / Tree | 1,200 – 3,500 | 5,000 |
| Hero Prop / Vehicle / Character Asset | 3,000 – 6,500 | 8,500 |
| Stylized Building / Shop | 3,500 – 8,000 | 10,000 |

## Geometry & Topology Specifications
- **Shading**: **Smooth Shading** (`bpy.ops.object.shade_smooth()`) paired with **2–3 segment rounded Bevels** (`width = 0.04–0.08 m`, `segments = 2` or `3`) and Weighted Normals (`WeightedNormalModifier` or clean support loops) so silhouettes feel pillowy and never razor-edged.
- **Taper & Curve**: Apply subtle Lattice / SimpleDeform Taper (`factor = 0.08–0.18`) or hand-flared roofs, chimneys, handles, and frames so silhouettes feel alive and whimsical.
- **Cylinders & Curves**: Use `12–16` sides for handles/poles/wheels and `16–24` sides for hero rounded domes/bottles so curves read cleanly without jagged low-poly facets.
- **Oversized Hardware**: Bolts, rivets, hinges, door handles, window shutters, and trim bands should be exaggerated (`1.4×` real size) and physically extruded (`0.06–0.15 m`).
- **Grounded Origin & Orientation**: Applied transforms `(1, 1, 1)`, origin at bottom-center `(0, 0, min_z)`, front facing `-Y` in Blender (`-Z` in Roblox).
- **Zero Mesh Errors**: No non-manifold edges, outward-facing normals, valid UV map, no coplanar intersections.
