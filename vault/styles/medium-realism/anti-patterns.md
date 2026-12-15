# Medium Realism — Explicit Anti-Patterns (NEVER DO)

| Anti-Pattern | Why It Fails | Required Fix |
|---|---|---|
| Uniform `Roughness = 0.5` on every material | Everything looks like dull grey/brown plastic | Differentiate matte (`0.8+`), satin (`0.45`), and metallic (`0.32`, `Metallic=0.9`) |
| Oversaturated toy/cartoon colors | Breaks grounded semi-realistic mood | Desaturate base materials to `15–45%`, reserve saturation for small accents |
| Missing structural logic (unsupported awnings, flat boxes) | Immediately reads as "AI-generated" | Add support struts, stone plinth bases, frames, sills, and roof trusses |
| Single monolithic mesh exceeding 10,000 tris | Rejected or decimated awkwardly by Roblox importer | Split complex hero buildings into logical named sub-meshes ≤9,500 tris each |
| Razor-sharp un-beveled 90° edges | Zero specular edge catch under `Future` lighting | Add `0.012–0.025 m` 2-segment bevel + Weighted Normals |
