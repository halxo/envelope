---
title: Blender-to-Roblox Scale, Axes, and Pivot Standard
tags: [blender, roblox, scale, studs, axes, pivot, fbx, glb]
summary: Exact meter-to-stud conversion (1 stud = 0.28 m), axis mapping (-Y front in Blender to -Z front in Roblox), and pivot rules.
---

# Scale, Axes, and Pivot Standard

## 1. Exact Unit Conversion
- **1 Roblox Stud = `0.28 meters`** (`1 meter = 3.5714 studs`).
- **R15 Avatar Height**: `5.5 studs` = `1.54 m`.
- **Standard Doorway**: `4.5 × 7.5 studs` = `1.26 m × 2.10 m`.
- **Blender Scene Settings**: Always model in Blender with `unit_settings.system = 'METRIC'` and `scale_length = 1.0`. Compute exact Blender meter dimensions as `studs * 0.28` BEFORE creating geometry!

## 2. Axis Mapping (Zero Guesswork)
- **Blender Coordinate System**: `+X` Right, `-Y` Front (facing camera), `+Z` Up.
- **Roblox Coordinate System**: `+X` Right, `-Z` Front (`LookVector`), `+Y` Up.
- **FBX Export Axes**: `axis_forward='-Z'`, `axis_up='Y'`, `global_scale=1.0`, `apply_unit_scale=True`, `bake_space_transform=True`.
- **glTF/GLB Export Axes**: `export_yup=True` (automatically maps Blender `+Z` Up → Roblox `+Y` Up and `-Y` Front → `-Z` Front).

## 3. Pivot & Transform Hygiene
- Apply Location/Rotation/Scale (`bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)`) so `scale == (1.0, 1.0, 1.0)` and `rotation == (0, 0, 0)` on EVERY exported object.
- **Ground Assets (buildings, props, furniture, trees, vehicles)**: Object origin MUST sit at world `(0, 0, 0)` matching the mesh's **bottom-center** (`min_z = 0`, centered in X and Y).
- **Handheld Tools / Weapons**: Origin sits at the **primary hand grip center**, pointing forward along `-Y` (Blender) / `-Z` (Roblox) with top pointing `+Z` (Blender) / `+Y` (Roblox).
