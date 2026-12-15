---
title: Blender FBX and GLB Export Checklist for Roblox
tags: [blender, export, fbx, glb, open-cloud, roblox]
summary: Exact bpy export parameters for FBX and GLB so scale, materials, textures, and orientation arrive cleanly in Roblox Studio.
---

# Blender Export Checklist (FBX / GLB)

## Preferred Format
- **GLB (`.glb` / glTF 2.0 binary)** is preferred for Roblox Open Cloud & 3D Importer because it embeds PBR `Principled BSDF` textures (`Base Color`, `MetallicRoughness`, `Normal`) natively inside a single self-contained file!
- **FBX (`.fbx`)** is supported as fallback with `path_mode='COPY'` and `embed_textures=True`.

## Exact `bpy` Export Settings
### GLB (Recommended)
```python
bpy.ops.export_scene.gltf(
    filepath=out_path,
    export_format='GLB',
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_materials='EXPORT',
    export_texcoords=True,
    export_normals=True,
)
```
### FBX
```python
bpy.ops.export_scene.fbx(
    filepath=out_path,
    use_selection=True,
    global_scale=1.0,
    apply_unit_scale=True,
    apply_scale_options='FBX_SCALE_ALL',
    axis_forward='-Z',
    axis_up='Y',
    use_mesh_modifiers=True,
    mesh_smooth_type='FACE',
    path_mode='COPY',
    embed_textures=True,
    bake_space_transform=True,
)
```

## Final Gate
Before calling `export_asset_to_roblox`:
- Verify ALL critical assets have passed **2–3 Gemini visual critique passes**.
- Verify Envelope's mesh diagnostics report `0` non-manifold edges, `0` inverted normals, valid UVs, and `triangleCount <= 10000` per sub-mesh.
