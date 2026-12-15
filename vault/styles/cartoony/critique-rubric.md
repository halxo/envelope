# Cartoony Stylized — Gemini 3D Critique Rubric

Evaluate multi-angle renders (`front`, `back`, `side_right`, `three_quarter`, `top`, `wireframe`) against the Cartoony reference images:

1. **Chunky Silhouette & Appeal (25%)**: Are proportions playfully exaggerated, slightly tapered/curved, and immediately charming from every angle? No stiff sterile rectangles.
2. **Smooth Rounded Bevels (20%)**: Are edges cleanly rounded (`2–3` bevel segments) catching soft highlights without razor-sharp corners or jagged low-poly facets?
3. **Oversized Physical Details (20%)**: Are hardware elements (handles, trim frames, roof tiles/shingles, shutters, rivets) chunky, extruded, and present on ALL 4 sides + roof?
4. **Vibrant Color Harmony (15%)**: Are colors joyful, saturated, warm/cool balanced with alternating tone variation (no dull gray/muddy brown monotony)?
5. **Scale & Roblox Grounding (10%)**: Chunky Roblox R15-friendly proportions, grounded bottom-center pivot, no floating pieces.
6. **Clean Smooth-Shaded Topology (10%)**: Zero normal pinching, zero non-manifold edges, within triangle budget, valid UV map.

**Automatic Fail Conditions**:
- Sharp 90° flat-faceted low-poly look (wrong style — must be smooth & plump!).
- Stiff un-tapered rectangular architecture with flat painted details.
- Muddy/desaturated photoreal colors or pure black shadows.
- Bare back/side faces or floating sub-parts.
