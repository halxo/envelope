# Realistic PBR — Gemini 3D Critique Rubric

Evaluate multi-angle renders (`front`, `back`, `side_right`, `three_quarter`, `top`, `wireframe`) against the Realistic PBR reference images:

1. **Physical Engineering Plausibility (25%)**: Does every part look realistically constructed with real fasteners, frames, seams, thicknesses, and load-bearing logic (not simplified toy blocks)?
2. **Micro-Bevels & Specular Readability (20%)**: Are corners crisply micro-beveled with clean weighted smooth shading and realistic curvature (20–32 segments on prominent cylinders)?
3. **PBR Material Accuracy (20%)**: Clear physical distinction between conductors (`Metallic = 1.0`, crisp reflections) and dielectrics (`Metallic = 0.0`, calibrated roughness), with zero plastic sheen or impossible pure-black/pure-white albedo?
4. **360° Complete Detailing (15%)**: Back, underside, roof, and side profiles match the front's engineering fidelity.
5. **Exact Metric-to-Stud Scale & Pivot (10%)**: Real-world proportions matching `1 stud = 0.28 m`, grounded origin, zero floating geometry.
6. **Roblox Technical Compliance (10%)**: Each sub-mesh ≤9,500 tris, clean non-overlapping UVs, zero non-manifold edges or inverted normals.

**Automatic Fail Conditions**:
- Visible polygonal faceting on curved surfaces (low-poly artifacts).
- Cartoonish oversized proportions or saturated primary toy colors.
- Missing functional seams/frames/fasteners on hero surfaces.
- Single unsplit mesh exceeding Roblox's 10,000-triangle limit.
