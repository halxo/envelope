# Realistic PBR — Explicit Anti-Patterns (NEVER DO)

| Anti-Pattern | Why It Fails | Required Fix |
|---|---|---|
| Faceted 8-side cylinders on hero props | Instantly breaks realism up close | Use 20–32 sides on hero curves + smooth weighted normals |
| Toy/cartoon proportions or chunky exaggerated handles | Clashes with realistic scale | Follow real-world millimeter/meter measurements converted via `0.28 m/stud` |
| Pure white `#FFFFFF` or pure black `#000000` albedo | Violates PBR energy conservation in `Future` lighting | Clamp dielectrics between `#262628` and `#DBDBDB` |
| Unbeveled razor edges | Zero realistic corner specular catch | Add `0.005–0.015 m` 2-segment bevel + Weighted Normals |
| Exceeding 10,000 tris in one mesh | Fails Roblox upload or triggers brutal auto-decimation | Split hero builds into named sub-meshes ≤9,500 tris each |
