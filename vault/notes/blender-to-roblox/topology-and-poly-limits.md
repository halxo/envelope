---
title: Roblox Mesh Topology and Triangle Limits
tags: [blender, topology, triangles, normals, manifold, roblox-limits]
summary: Hard Roblox triangle caps (10k per MeshPart), normal orientation, non-manifold checks, and sub-mesh splitting rules.
---

# Roblox Mesh Topology & Triangle Limits

## Hard Platform Limits
- **Single MeshPart Triangle Cap**: `10,000 triangles` (Envelope enforces `≤ 9,500` per sub-mesh for headroom; Roblox's 3D Importer accepts up to `20,000` only by auto-splitting or decimating, which damages UVs/bevels).
- **Complex Assets (>9,500 tris)**: Split cleanly in Blender into logical named mesh objects parented under one Empty or Collection (e.g. `Tavern_Walls`, `Tavern_Roof`, `Tavern_Signage`, `Tavern_Interior`) where EVERY object stays `≤ 9,500` triangles.
- **Collision Complexity**: Keep invisible interior faces deleted and ensure architectural doorways have genuine open volume so `PreciseConvexDecomposition` lets avatars walk cleanly inside.

## Mandatory Pre-Export Hygiene Checks
1. **Recalculate Normals Outside**: Run `bmesh.ops.recalc_face_normals(bm, faces=bm.faces)` on every mesh. NEVER rely on `MeshPart.DoubleSided = true` to hide inside-out faces.
2. **Zero Non-Manifold Edges**: Close all open holes on solid props; solidify thin cloth/banners/leaves to at least `0.04 m` (`0.14 studs`).
3. **Remove Duplicate Vertices**: Run `Merge by Distance` (`0.0005 m`) before final UV unwrap and export.
4. **Apply Modifiers**: Apply Mirror, Array, Solidify, Bevel, and WeightedNormal modifiers (or enable `use_mesh_modifiers=True` on export) while preserving clean sharp edges.
