# Retro Classic Roblox — Explicit Anti-Patterns (NEVER DO)

| Anti-Pattern | Why It Breaks Classic Roblox | Required Fix |
|---|---|---|
| Organic tapered/curved Pixar shapes | Looks like Cartoony vault, not Retro Classic | Use orthogonal bricks, 45° wedges, and stepped voxel/brick profiles |
| Triangulated faceted diagonal rocks/trees | Looks like modern Low Poly instead of 2009 Roblox | Use blocky stacked canopies and stepped brick terrain |
| Realistic PBR wood/stone/rust textures | Clashes instantly with classic plastic bricks | Use clean solid BrickColor satin plastic materials (`Roughness 0.45`) |
| Overlapping bricks causing z-fighting | Flickers badly in Roblox Studio | Keep brick faces flush at exact `0.28 m` / `0.14 m` grid seams without overlap |
| Tiny off-grid sub-centimeter greebles | Breaks modular toy-brick readability | Quantize details to ≥`0.25 studs` (`0.07 m`) |
