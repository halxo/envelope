# Low Poly Stylized — Blender Modeling Rules

## Strict Triangle Budgets
| Asset Class | Target Triangles | Hard Max |
|---|---|---|
| Small Prop (potion, crate, lantern, sword) | 150 – 600 | 1,200 |
| Medium Prop / Furniture / Tree | 400 – 1,200 | 2,000 |
| Hero Prop / Vehicle / Complex Weapon | 1,200 – 3,500 | 4,500 |
| Modular Building / Shop Exterior | 1,500 – 4,500 | 7,500 |

## Geometry & Topology Specifications
- **Shading**: Use **Flat Shading** (`bpy.ops.object.shade_flat()`) for faceted organic/rock/foliage/stylized surfaces, OR **Auto Smooth / Mark Sharp** at `35°–45°` for hard-surface props. Never leave default smooth shading on 90° edges (creates dark gradient shading bugs in Roblox!).
- **Bevels**: If beveling hard edges, use **1-segment chamfer** (`segments=1`, width `0.02–0.05 m`) so edges catch specular light without wasting triangles on rounded fillets.
- **Cylinders & Curves**:
  - Small poles/handles/barrels: `6–8` sides.
  - Medium wheels/towers/columns: `10–12` sides.
  - Large arches/domes: `12–16` sides max.
- **Physical Depth**: Windows, doors, panels, and vents MUST be physically inset (`E` + `S` + extrude inward `0.04–0.12 m`) with separate trim frames — never a flat plane painted with a window color.
- **Grounded Origin & Pivot**:
  - Apply all transforms (`Ctrl+A` → Location/Rotation/Scale, scale MUST be `(1, 1, 1)`).
  - Place object origin at **bottom-center `(0, 0, min_z)`** for ground assets, or **grip center** for held tools/weapons.
  - Front of the model faces **`-Y` in Blender** so it maps cleanly to **`-Z` Forward in Roblox** on FBX/GLB export.
- **Mesh Hygiene**: Zero non-manifold edges, zero flipped normals (`Recalculate Outside`), zero coplanar overlapping faces (z-fighting), zero disconnected floating geometry unless intentionally levitating.
