# Medium Realism — Gemini 3D Critique Rubric

Evaluate multi-angle renders (`front`, `back`, `side_right`, `three_quarter`, `top`, `wireframe`) against the Medium Realism reference images:

1. **Believable Real-World Proportions & Joinery (25%)**: Does the object look structurally plausible (beams supported by brackets, proper doorframes/lintels, realistic grip/blade ratios, accurate height vs R15 avatar)?
2. **Material & Roughness Contrast (20%)**: Is there crisp visual separation between matte wood/stone, satin paint, and reflective brushed metal without plastic-looking uniform shininess?
3. **Edge Highlights & Surface Silhouette (20%)**: Are structural edges cleanly beveled (`1–2` segments) with weighted smooth normals and layered depth (recessed windows, molding, seams) on ALL 360° sides?
4. **Curated Detail Density (15%)**: Balanced semi-realistic detail — neither bare primitive low-poly nor noisy unreadable micro-clutter.
5. **Color Restraint (10%)**: Grounded naturalistic palette (no neon toy colors, no pure `#000`/`#FFF` extremes).
6. **Roblox Technical Compliance (10%)**: Under `10,000` tris per mesh, valid non-overlapping UV map, zero inverted normals/non-manifold edges, grounded pivot at bottom-center.

**Automatic Fail Conditions**:
- Cartoonishly oversized/toy-like proportions OR bare flat-shaded low-poly facets.
- Uniform plastic sheen across both wood and metal.
- Structural nonsense (floating roof overhangs with no support, flat un-recessed windows, paper-thin walls).
- Oversaturated neon colors on base materials.
