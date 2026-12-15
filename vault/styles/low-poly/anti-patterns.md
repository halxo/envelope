# Low Poly Stylized — Explicit Anti-Patterns (NEVER DO)

| Anti-Pattern | Why It Breaks Low Poly | Required Fix |
|---|---|---|
| Photorealistic textures on low-poly meshes | Creates uncanny PS1/clashing look | Use clean solid palette colors or crisp hand-stylized gradients |
| Smooth shading across 90° edges | Produces ugly dark gradient smears in Roblox | Use `shade_flat()` or Mark Sharp + Edge Split / Auto Smooth ≤40° |
| "Front-only" modeling | Back and sides look empty in 3rd-person Roblox camera | Detail ALL 360° sides + roof/top silhouette |
| Unmodified primitive blocks | Looks like an amateur placeholder | Taper bases/tops, inset windows, add trim frames, bevel edges |
| Unbaked Blender procedural shader nodes | Exports as blank white/gray in FBX/GLB | Use Principled BSDF solid values or bake to image textures before export |
| Over-dense 32-segment cylinders & bevels | Blows poly budget and loses crisp low-poly identity | Clamp cylinders to 6–12 sides and bevels to 1 segment |
| Thin 0.01m paper walls or 1-sided planes | Causes backface culling holes and z-fighting in Studio | Solidify all panels to ≥0.045m (`~0.16 studs`) thickness |
