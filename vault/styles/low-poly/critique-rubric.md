# Low Poly Stylized — Gemini 3D Critique Rubric

Evaluate every multi-angle render (`front`, `back`, `side_right`, `three_quarter`, `top`, `wireframe`) against the Low Poly reference images using these strict criteria:

1. **Silhouette Readability (25%)**: Does the asset read unmistakably in silhouette from ALL 5 angles? Are roof overhangs, limbs, blade guards, wheel wells, and trims bold and proportioned rather than a primitive box/cylinder?
2. **Faceted Style Fidelity (20%)**: Does it exhibit clean, deliberate low-poly faceting and 1-segment chamfers (matching reference trucks/forest/ice), with ZERO mushy smooth-shading artifacts on sharp edges and ZERO excessive high-poly subdivision?
3. **Physical Secondary Detail (20%)**: Are windows, trims, hinges, handles, cross-beams, and panels physically modeled in 3D (inset/extruded) with balanced 60/30/10 density — not flat featureless walls?
4. **Proportions & Roblox Scale (15%)**: Do dimensions in studs (`1 stud = 0.28m`) match an R15 avatar (`5.5 studs` tall)? Are wall/handle/blade thicknesses ≥`0.15 studs`? Is the origin at bottom-center with zero floating parts?
5. **Palette & Material Cohesion (10%)**: Are there 3–6 harmonious vibrant flat/satin colors with clear value contrast (base, shadow, trim, accent), free of muddy grays or clashing photorealistic noise?
6. **Topology & Roblox Hygiene (10%)**: Within triangle budget, zero non-manifold edges, zero inverted normals, valid UV map, no z-fighting or intersecting mess visible in wireframe.

**Automatic Fail Conditions (must issue `needs_revision`)**:
- Model looks like 2–3 unedited primitive cubes/cylinders stuck together.
- Back or side views are bare/unfinished while only the front has detail.
- Dark smooth-shading blotches across flat/hard faces.
- Floating/disconnected parts or misaligned ground pivot.
- Missing color contrast (all one dull gray/brown material).
