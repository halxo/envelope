import path from "node:path";

export const ENVELOPE_JSON_START = "__ENVELOPE_JSON_START__";
export const ENVELOPE_JSON_END = "__ENVELOPE_JSON_END__";

/**
 * Generates a self-contained, non-destructive Blender Python (bpy) script that:
 * 1. Computes comprehensive Roblox mesh hygiene diagnostics (tris, bounds in meters & studs,
 *    non-manifold edges, inverted normals, UV coverage, pivot offset).
 * 2. Sets up a temporary neutral 3-point lighting & camera rig framed to the asset's bounding box.
 * 3. Renders 6 deterministic PNG angles: front, back, side_right, three_quarter, top, wireframe.
 * 4. Restores the user's Blender scene cleanly and emits structured JSON between markers.
 */
export function buildRenderAndAuditScript(params: {
  objectNames: string[];
  outputDir: string;
  renderEngine: string;
  resolution: number;
  saveBlendPath?: string;
}): string {
  const safeOutDir = JSON.stringify(path.resolve(params.outputDir));
  const safeObjectNames = JSON.stringify(params.objectNames);
  const safeEngine = JSON.stringify(params.renderEngine);
  const safeBlendPath = params.saveBlendPath
    ? JSON.stringify(path.resolve(params.saveBlendPath))
    : "None";
  const res = Math.max(384, Math.min(1536, params.resolution));

  return `
import bpy
import bmesh
import json
import math
import os
from mathutils import Vector

OUT_DIR = ${safeOutDir}
TARGET_NAMES = ${safeObjectNames}
PREFERRED_ENGINE = ${safeEngine}
SAVE_BLEND_PATH = ${safeBlendPath}
RESOLUTION = ${res}
STUD_TO_METER = 0.28

os.makedirs(OUT_DIR, exist_ok=True)
scene = bpy.context.scene

# Resolve target mesh objects
targets = []
if TARGET_NAMES:
    for name in TARGET_NAMES:
        obj = bpy.data.objects.get(name)
        if obj and obj.type == 'MESH':
            targets.append(obj)
else:
    targets = [o for o in scene.objects if o.type == 'MESH' and not o.name.startswith('__Envelope')]

if not targets:
    raise RuntimeError(f"No matching MESH objects found in Blender scene for: {TARGET_NAMES}")

# 1. Mesh hygiene diagnostics via bmesh + evaluated depsgraph
depsgraph = bpy.context.evaluated_depsgraph_get()
total_tris = 0
total_verts = 0
non_manifold = 0
inverted_normals = 0
has_uv = True
has_baked_textures = False
mat_names = set()

min_co = Vector((float('inf'), float('inf'), float('inf')))
max_co = Vector((float('-inf'), float('-inf'), float('-inf')))

for obj in targets:
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    total_tris += len(mesh.loop_triangles)
    total_verts += len(mesh.vertices)
    if len(mesh.uv_layers) == 0:
        has_uv = False
    for slot in obj.material_slots:
        if slot.material:
            mat_names.add(slot.material.name)
            if slot.material.use_nodes and slot.material.node_tree:
                for node in slot.material.node_tree.nodes:
                    if node.type == 'TEX_IMAGE' and node.image is not None:
                        has_baked_textures = True

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    for e in bm.edges:
        if not e.is_manifold:
            non_manifold += 1

    # Heuristic check for inward-pointing faces relative to object center
    if len(bm.faces) > 0:
        local_center = sum((v.co for v in bm.verts), Vector()) / max(1, len(bm.verts))
        inward_count = 0
        for f in bm.faces:
            to_face = f.calc_center_median() - local_center
            if to_face.length > 1e-5 and f.normal.dot(to_face) < -0.25:
                inward_count += 1
        if inward_count > len(bm.faces) * 0.65:
            inverted_normals += inward_count
    bm.free()

    for corner in obj.bound_box:
        world_pt = obj.matrix_world @ Vector(corner)
        min_co.x = min(min_co.x, world_pt.x)
        min_co.y = min(min_co.y, world_pt.y)
        min_co.z = min(min_co.z, world_pt.z)
        max_co.x = max(max_co.x, world_pt.x)
        max_co.y = max(max_co.y, world_pt.y)
        max_co.z = max(max_co.z, world_pt.z)

    eval_obj.to_mesh_clear()

size_m = max_co - min_co
center = (min_co + max_co) * 0.5
bottom_center = Vector((center.x, center.y, min_co.z))
size_studs = [round(size_m.x / STUD_TO_METER, 2), round(size_m.y / STUD_TO_METER, 2), round(size_m.z / STUD_TO_METER, 2)]

warnings = []
if total_tris > 10000:
    warnings.append(f"Triangle count {total_tris} exceeds Roblox single-MeshPart 10,000 limit. Split into sub-meshes.")
if non_manifold > 0:
    warnings.append(f"Detected {non_manifold} non-manifold edges.")
if inverted_normals > 0:
    warnings.append(f"Detected potentially inverted face normals ({inverted_normals} faces). Run Recalculate Outside.")
if not has_uv:
    warnings.append("Missing UV map on one or more mesh objects.")
if abs(min_co.z) > 0.05:
    warnings.append(f"Model bottom Z is {min_co.z:.3f}m instead of grounded at Z=0.0m.")
for obj in targets:
    if any(abs(s - 1.0) > 1e-3 for s in obj.scale):
        warnings.append(f"Unapplied scale on '{obj.name}': {[round(s, 3) for s in obj.scale]}")

# 1.5 Optional per-pass .blend snapshot (saved BEFORE any temporary render-rig overrides)
blend_snapshot_saved = None
if SAVE_BLEND_PATH:
    os.makedirs(os.path.dirname(SAVE_BLEND_PATH), exist_ok=True)
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    bpy.ops.wm.save_as_mainfile(filepath=SAVE_BLEND_PATH, copy=True)
    blend_snapshot_saved = SAVE_BLEND_PATH

# 2. Save original scene state so render rig is non-destructive
orig_camera = scene.camera
orig_engine = scene.render.engine
orig_res_x = scene.render.resolution_x
orig_res_y = scene.render.resolution_y
orig_res_pct = scene.render.resolution_percentage
orig_filepath = scene.render.filepath
orig_file_format = scene.render.image_settings.file_format
orig_film_trans = scene.render.film_transparent
orig_hidden = {o.name: o.hide_render for o in scene.objects}
orig_cycles = {}
if hasattr(scene, "cycles"):
    for attr in ("device", "samples", "use_adaptive_sampling", "adaptive_threshold", "max_bounces", "diffuse_bounces", "glossy_bounces", "transmission_bounces", "transparent_max_bounces", "volume_bounces", "caustics_reflective", "caustics_refractive", "use_denoising", "denoiser", "denoising_use_gpu"):
        if hasattr(scene.cycles, attr):
            orig_cycles[attr] = getattr(scene.cycles, attr)

temp_objs = []
temp_mats = []
created_world = None
orig_world = scene.world

try:
    # Hide non-target mesh objects during isolated asset inspection
    target_set = set(targets)
    for o in scene.objects:
        if o.type == 'MESH' and o not in target_set:
            o.hide_render = True

    # Configure render engine safely: CYCLES_CPU avoids NVIDIA GPU/Vulkan DMA deadlocks completely!
    def configure_render_engine(pref):
        if pref in ("CYCLES_CPU", "CYCLES"):
            try:
                scene.render.engine = 'CYCLES'
                c = scene.cycles
                c.device = 'CPU'
                c.samples = 16
                if hasattr(c, "use_adaptive_sampling"):
                    c.use_adaptive_sampling = True
                if hasattr(c, "adaptive_threshold"):
                    c.adaptive_threshold = 0.05
                c.max_bounces = 2
                c.diffuse_bounces = 1
                c.glossy_bounces = 1
                c.transmission_bounces = 2
                c.transparent_max_bounces = 2
                c.volume_bounces = 0
                c.caustics_reflective = False
                c.caustics_refractive = False
                if hasattr(c, "use_denoising"):
                    c.use_denoising = True
                if hasattr(c, "denoiser"):
                    try:
                        c.denoiser = 'OPENIMAGEDENOISE'
                    except Exception:
                        pass
                if hasattr(c, "denoising_use_gpu"):
                    c.denoising_use_gpu = False
                return
            except Exception:
                pass
        for candidate in (pref, 'BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE', 'CYCLES'):
            try:
                scene.render.engine = candidate
                return
            except Exception:
                continue

    configure_render_engine(PREFERRED_ENGINE)

    scene.render.resolution_x = RESOLUTION
    scene.render.resolution_y = RESOLUTION
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False

    # Clean neutral gray world so colors read accurately
    created_world = bpy.data.worlds.new("__EnvelopeCritiqueWorld")
    created_world.use_nodes = True
    bg = created_world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.14, 0.16, 0.19, 1.0)
        bg.inputs[1].default_value = 0.75
    scene.world = created_world

    radius = max(size_m.length * 0.55, 0.5)
    cam_dist = radius * 2.55

    # Temporary 3-point studio lighting
    light_specs = [
        ("__EnvelopeKeyLight", 'AREA', (center.x + radius * 2.0, center.y - radius * 2.2, center.z + radius * 2.4), 180.0 * (radius ** 2), (1.0, 0.96, 0.90)),
        ("__EnvelopeFillLight", 'AREA', (center.x - radius * 2.2, center.y - radius * 1.2, center.z + radius * 1.1), 70.0 * (radius ** 2), (0.82, 0.90, 1.0)),
        ("__EnvelopeRimLight", 'AREA', (center.x, center.y + radius * 2.5, center.z + radius * 2.0), 110.0 * (radius ** 2), (0.95, 0.98, 1.0)),
    ]
    for lname, ltype, loc, energy, color in light_specs:
        ldata = bpy.data.lights.new(name=lname, type=ltype)
        ldata.energy = max(30.0, energy)
        ldata.color = color
        if ltype == 'AREA':
            ldata.size = max(1.0, radius * 1.5)
        lobj = bpy.data.objects.new(name=lname, object_data=ldata)
        lobj.location = Vector(loc)
        direction = center - lobj.location
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(lobj)
        temp_objs.append(lobj)

    cam_data = bpy.data.cameras.new("__EnvelopeCritiqueCam")
    cam_data.lens = 45
    cam_data.clip_start = 0.01
    cam_data.clip_end = max(200.0, cam_dist * 10.0)
    cam_obj = bpy.data.objects.new("__EnvelopeCritiqueCam", cam_data)
    scene.collection.objects.link(cam_obj)
    temp_objs.append(cam_obj)
    scene.camera = cam_obj

    # Blender front is -Y, back is +Y, right is +X, up is +Z
    angles = [
        ("front", Vector((0.0, -1.0, 0.15)).normalized()),
        ("back", Vector((0.0, 1.0, 0.15)).normalized()),
        ("side_right", Vector((1.0, 0.0, 0.15)).normalized()),
        ("three_quarter", Vector((0.78, -0.78, 0.48)).normalized()),
        ("top", Vector((0.0, -0.18, 1.0)).normalized()),
    ]

    rendered_files = []
    for angle_name, dir_vec in angles:
        cam_obj.location = center + dir_vec * cam_dist
        cam_obj.rotation_euler = (center - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
        out_path = os.path.join(OUT_DIR, f"{angle_name}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        rendered_files.append({"angle": angle_name, "filePath": out_path})

    # 6th angle: Wireframe / clay topology inspection at 3/4 view
    wire_mat = bpy.data.materials.new("__EnvelopeWireClay")
    wire_mat.use_nodes = True
    nt = wire_mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    mix_node = nt.nodes.new("ShaderNodeMixShader")
    clay_node = nt.nodes.new("ShaderNodeBsdfDiffuse")
    clay_node.inputs[0].default_value = (0.72, 0.74, 0.78, 1.0)
    wire_bsdf = nt.nodes.new("ShaderNodeEmission")
    wire_bsdf.inputs[0].default_value = (0.04, 0.06, 0.10, 1.0)
    wire_node = nt.nodes.new("ShaderNodeWireframe")
    wire_node.use_pixel_size = True
    wire_node.inputs[0].default_value = 1.6
    nt.links.new(wire_node.outputs[0], mix_node.inputs[0])
    nt.links.new(clay_node.outputs[0], mix_node.inputs[1])
    nt.links.new(wire_bsdf.outputs[0], mix_node.inputs[2])
    nt.links.new(mix_node.outputs[0], out_node.inputs[0])
    temp_mats.append(wire_mat)

    orig_mats = {}
    for obj in targets:
        orig_mats[obj.name] = [slot.material for slot in obj.material_slots]
        obj.data.materials.clear()
        obj.data.materials.append(wire_mat)

    cam_obj.location = center + Vector((0.78, -0.78, 0.48)).normalized() * cam_dist
    cam_obj.rotation_euler = (center - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
    wire_path = os.path.join(OUT_DIR, "wireframe.png")
    scene.render.filepath = wire_path
    bpy.ops.render.render(write_still=True)
    rendered_files.append({"angle": "wireframe", "filePath": wire_path})

    # Restore original materials
    for obj in targets:
        obj.data.materials.clear()
        for m in orig_mats.get(obj.name, []):
            obj.data.materials.append(m)

finally:
    scene.camera = orig_camera
    scene.world = orig_world
    scene.render.engine = orig_engine
    if hasattr(scene, "cycles"):
        for attr, val in orig_cycles.items():
            try:
                setattr(scene.cycles, attr, val)
            except Exception:
                pass
    scene.render.resolution_x = orig_res_x
    scene.render.resolution_y = orig_res_y
    scene.render.resolution_percentage = orig_res_pct
    scene.render.filepath = orig_filepath
    scene.render.image_settings.file_format = orig_file_format
    scene.render.film_transparent = orig_film_trans
    for name, hidden in orig_hidden.items():
        obj = bpy.data.objects.get(name)
        if obj:
            obj.hide_render = hidden
    for o in temp_objs:
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if data and data.users == 0:
            if isinstance(data, bpy.types.Camera):
                bpy.data.cameras.remove(data)
            elif isinstance(data, bpy.types.Light):
                bpy.data.lights.remove(data)
    for m in temp_mats:
        if m.users == 0:
            bpy.data.materials.remove(m)
    if created_world and created_world.users == 0:
        bpy.data.worlds.remove(created_world)

result = {
    "diagnostics": {
        "objectNames": [o.name for o in targets],
        "triangleCount": total_tris,
        "vertexCount": total_verts,
        "dimensionsMeters": [round(size_m.x, 3), round(size_m.y, 3), round(size_m.z, 3)],
        "dimensionsStuds": size_studs,
        "nonManifoldEdges": non_manifold,
        "invertedNormalFaces": inverted_normals,
        "hasUvMap": has_uv,
        "hasBakedImageTextures": has_baked_textures,
        "materialCount": len(mat_names),
        "originOffsetMeters": [round(bottom_center.x, 3), round(bottom_center.y, 3), round(bottom_center.z, 3)],
        "warnings": warnings,
    },
    "renders": rendered_files,
    "blendSnapshotPath": blend_snapshot_saved,
}

print("${ENVELOPE_JSON_START}")
print(json.dumps(result))
print("${ENVELOPE_JSON_END}")
`.trim();
}

/**
 * Generates a Blender Python script that cleanly exports selected objects as GLB or FBX
 * with exact Roblox axis/scale conventions.
 */
export function buildExportScript(params: {
  objectNames: string[];
  exportPath: string;
  format: "glb" | "fbx";
}): string {
  const safePath = JSON.stringify(path.resolve(params.exportPath));
  const safeNames = JSON.stringify(params.objectNames);
  const fmt = params.format;

  return `
import bpy
import json
import os

EXPORT_PATH = ${safePath}
TARGET_NAMES = ${safeNames}
FORMAT = ${JSON.stringify(fmt)}

os.makedirs(os.path.dirname(EXPORT_PATH), exist_ok=True)
bpy.ops.object.select_all(action='DESELECT')

targets = []
if TARGET_NAMES:
    for name in TARGET_NAMES:
        obj = bpy.data.objects.get(name)
        if obj and obj.type == 'MESH':
            targets.append(obj)
else:
    targets = [o for o in bpy.context.scene.objects if o.type == 'MESH' and not o.name.startswith('__Envelope')]

if not targets:
    raise RuntimeError(f"No matching MESH objects to export: {TARGET_NAMES}")

for obj in targets:
    obj.select_set(True)
bpy.context.view_layer.objects.active = targets[0]

if FORMAT == 'glb':
    bpy.ops.export_scene.gltf(
        filepath=EXPORT_PATH,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials='EXPORT',
        export_texcoords=True,
        export_normals=True,
    )
else:
    bpy.ops.export_scene.fbx(
        filepath=EXPORT_PATH,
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

print("${ENVELOPE_JSON_START}")
print(json.dumps({"exportPath": EXPORT_PATH, "objects": [o.name for o in targets], "bytes": os.path.getsize(EXPORT_PATH)}))
print("${ENVELOPE_JSON_END}")
`.trim();
}

export function buildLoadBlendSnapshotScript(blendPath: string): string {
  const safeBlend = JSON.stringify(path.resolve(blendPath));
  return `
import bpy
import json
import os

BLEND_PATH = ${safeBlend}
if not os.path.exists(BLEND_PATH):
    raise FileNotFoundError(f"Blend snapshot not found: {BLEND_PATH}")

bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
meshes = [o.name for o in bpy.context.scene.objects if o.type == 'MESH' and not o.name.startswith('__Envelope')]

print("${ENVELOPE_JSON_START}")
print(json.dumps({"loadedBlendPath": BLEND_PATH, "meshObjects": meshes}))
print("${ENVELOPE_JSON_END}")
`.trim();
}

export function buildResetWorkspaceScript(params?: {
  saveBeforeClearPath?: string;
}): string {
  const safeSave = params?.saveBeforeClearPath
    ? JSON.stringify(path.resolve(params.saveBeforeClearPath))
    : "None";
  return `
import bpy
import json
import os

SAVE_BEFORE = ${safeSave}
saved_path = None
if SAVE_BEFORE:
    os.makedirs(os.path.dirname(SAVE_BEFORE), exist_ok=True)
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    bpy.ops.wm.save_as_mainfile(filepath=SAVE_BEFORE, copy=True)
    saved_path = SAVE_BEFORE

if bpy.context.object and bpy.context.object.mode != 'OBJECT':
    try:
        bpy.ops.object.mode_set(mode='OBJECT')
    except Exception:
        pass

removed = []
for obj in list(bpy.data.objects):
    removed.append(obj.name)
    bpy.data.objects.remove(obj, do_unlink=True)

for collection_attr in ("meshes", "materials", "images", "cameras", "lights", "curves", "armatures"):
    col = getattr(bpy.data, collection_attr, None)
    if col is None:
        continue
    for item in list(col):
        if item.users == 0:
            try:
                col.remove(item)
            except Exception:
                pass

try:
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
except Exception:
    pass

print("${ENVELOPE_JSON_START}")
print(json.dumps({
    "savedBeforeClearPath": saved_path,
    "clearedCount": len(removed),
    "clearedObjects": removed[:50],
    "remainingObjects": [o.name for o in bpy.data.objects],
}))
print("${ENVELOPE_JSON_END}")
`.trim();
}

export function extractEnvelopeJson<T>(stdout: string): T {
  const startIdx = stdout.indexOf(ENVELOPE_JSON_START);
  const endIdx = stdout.indexOf(ENVELOPE_JSON_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error(`Blender script did not return expected Envelope JSON markers. Output:\n${stdout.slice(0, 600)}`);
  }
  const raw = stdout.slice(startIdx + ENVELOPE_JSON_START.length, endIdx).trim();
  return JSON.parse(raw) as T;
}
