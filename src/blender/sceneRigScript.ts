import path from "node:path";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "./renderRigScript.ts";

/**
 * Builds a non-destructive Blender Python (bpy) script for Whole-Scene Visual Critique:
 * - Drops a temporary 5.5-stud (1.54m) R15 Roblox Avatar Scale Silhouette at spawnPoint
 * - Renders 4 composition views:
 *   1. player_eye.png         (R15 eye height at spawnPoint looking at lookAtPoint, 70° FOV)
 *   2. hero_three_quarter.png (wide 3/4 establishing view showing room + props + R15 dummy)
 *   3. top_floorplan.png      (orthographic top-down cutaway auto-hiding ceilings/roofs)
 *   4. opposite_corner.png    (reverse corner catching back walls and dead zones)
 * - Cleanly restores Blender scene state and returns structured JSON stats + file paths.
 */
export function buildSceneRenderRigScript(params: {
  outputDir: string;
  spawnMeters: [number, number, number];
  lookAtMeters: [number, number, number];
  renderEngine: string;
  resolution: number;
  ceilingHideNames?: string[];
}): string {
  const safeOutDir = JSON.stringify(path.resolve(params.outputDir));
  const safeSpawn = JSON.stringify(params.spawnMeters);
  const safeLookAt = JSON.stringify(params.lookAtMeters);
  const safeEngine = JSON.stringify(params.renderEngine);
  const safeCeilingNames = JSON.stringify(params.ceilingHideNames ?? []);
  const res = Math.max(512, Math.min(1536, params.resolution));

  return `
import bpy
import json
import math
import os
from mathutils import Vector

OUT_DIR = ${safeOutDir}
SPAWN_M = Vector(${safeSpawn})
LOOK_AT_M = Vector(${safeLookAt})
PREFERRED_ENGINE = ${safeEngine}
RESOLUTION = ${res}
CEILING_HINTS = [n.lower() for n in ${safeCeilingNames}]
STUD_TO_METER = 0.28

os.makedirs(OUT_DIR, exist_ok=True)
scene = bpy.context.scene

meshes = [o for o in scene.objects if o.type == 'MESH' and not o.name.startswith('__Envelope') and not o.hide_render]
if not meshes:
    raise RuntimeError("No visible MESH objects found in Blender scene to render for whole-scene critique.")

depsgraph = bpy.context.evaluated_depsgraph_get()
total_tris = 0
min_co = Vector((float('inf'), float('inf'), float('inf')))
max_co = Vector((float('-inf'), float('-inf'), float('-inf')))
obj_bounds = {}

for obj in meshes:
    eval_obj = obj.evaluated_get(depsgraph)
    m = eval_obj.to_mesh()
    m.calc_loop_triangles()
    total_tris += len(m.loop_triangles)
    eval_obj.to_mesh_clear()

    omin = Vector((float('inf'), float('inf'), float('inf')))
    omax = Vector((float('-inf'), float('-inf'), float('-inf')))
    for corner in obj.bound_box:
        wp = obj.matrix_world @ Vector(corner)
        for i in range(3):
            min_co[i] = min(min_co[i], wp[i])
            max_co[i] = max(max_co[i], wp[i])
            omin[i] = min(omin[i], wp[i])
            omax[i] = max(omax[i], wp[i])
    obj_bounds[obj.name] = (omin, omax)

size_m = max_co - min_co
center = (min_co + max_co) * 0.5
radius = max(size_m.length * 0.52, 2.0)

# Save scene state
orig_camera = scene.camera
orig_engine = scene.render.engine
orig_res_x = scene.render.resolution_x
orig_res_y = scene.render.resolution_y
orig_res_pct = scene.render.resolution_percentage
orig_filepath = scene.render.filepath
orig_file_format = scene.render.image_settings.file_format
orig_hidden = {o.name: o.hide_render for o in scene.objects}
orig_world = scene.world
orig_cycles = {}
if hasattr(scene, "cycles"):
    for attr in ("device", "samples", "use_adaptive_sampling", "adaptive_threshold", "max_bounces", "diffuse_bounces", "glossy_bounces", "transmission_bounces", "transparent_max_bounces", "volume_bounces", "caustics_reflective", "caustics_refractive", "use_denoising", "denoiser", "denoising_use_gpu"):
        if hasattr(scene.cycles, attr):
            orig_cycles[attr] = getattr(scene.cycles, attr)

temp_objs = []
temp_mats = []
created_world = None

def make_r15_scale_dummy(base_pos, face_target):
    """Creates a clean 1.54m (5.5-stud) R15 avatar silhouette for immediate visual scale checking."""
    mat = bpy.data.materials.new("__EnvelopeR15Mat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.12, 0.72, 0.95, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.45
    temp_mats.append(mat)

    created = []
    # R15 proportions in meters (total height = 1.54m = 5.5 studs)
    parts = [
        ("__EnvelopeR15_Legs", (0.0, 0.0, 0.36), (0.48, 0.24, 0.72)),
        ("__EnvelopeR15_Torso", (0.0, 0.0, 0.96), (0.56, 0.28, 0.50)),
        ("__EnvelopeR15_Head", (0.0, 0.0, 1.38), (0.32, 0.32, 0.32)),
    ]
    fwd = (face_target - base_pos)
    fwd.z = 0.0
    yaw = math.atan2(fwd.y, fwd.x) - math.pi * 0.5 if fwd.length > 1e-4 else 0.0

    for pname, rel_loc, dims in parts:
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=base_pos + Vector(rel_loc))
        obj = bpy.context.active_object
        obj.name = pname
        obj.scale = dims
        obj.rotation_euler = (0.0, 0.0, yaw)
        obj.data.materials.append(mat)
        temp_objs.append(obj)
        created.append(obj)
    return created

try:
    def configure_scene_engine(pref):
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

    configure_scene_engine(PREFERRED_ENGINE)

    scene.render.resolution_x = int(RESOLUTION * 1.25)
    scene.render.resolution_y = RESOLUTION
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'

    # Ensure scene has readable ambient illumination even if user hasn't placed Blender lights yet
    existing_lights = [o for o in scene.objects if o.type == 'LIGHT' and not o.hide_render]
    if len(existing_lights) == 0:
        created_world = bpy.data.worlds.new("__EnvelopeSceneWorld")
        created_world.use_nodes = True
        bg = created_world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.16, 0.19, 0.24, 1.0)
            bg.inputs[1].default_value = 0.85
        scene.world = created_world

        # Soft fill light inside scene bounds so interiors are clearly visible
        for idx, offset in enumerate([(0.0, 0.0, size_m.z * 0.42), (size_m.x * 0.25, -size_m.y * 0.25, size_m.z * 0.35)]):
            ld = bpy.data.lights.new(f"__EnvelopeInteriorFill_{idx}", type='POINT')
            ld.energy = max(120.0, (radius ** 2) * 28.0)
            ld.color = (1.0, 0.96, 0.92) if idx == 0 else (0.82, 0.90, 1.0)
            lo = bpy.data.objects.new(f"__EnvelopeInteriorFill_{idx}", ld)
            lo.location = center + Vector(offset)
            scene.collection.objects.link(lo)
            temp_objs.append(lo)

    cam_data = bpy.data.cameras.new("__EnvelopeSceneCam")
    cam_data.clip_start = 0.05
    cam_data.clip_end = max(300.0, radius * 12.0)
    cam_obj = bpy.data.objects.new("__EnvelopeSceneCam", cam_data)
    scene.collection.objects.link(cam_obj)
    temp_objs.append(cam_obj)
    scene.camera = cam_obj

    dummy_objs = make_r15_scale_dummy(SPAWN_M, LOOK_AT_M)
    rendered = []

    # 1. Player Eye Height Shot (1.34m = ~4.8 studs above spawn floor, 70° FOV = 24mm lens)
    for d in dummy_objs:
        d.hide_render = True
    cam_data.type = 'PERSP'
    cam_data.lens = 24.0
    eye_pos = Vector((SPAWN_M.x, SPAWN_M.y, SPAWN_M.z + 1.34))
    look_target = Vector((LOOK_AT_M.x, LOOK_AT_M.y, max(LOOK_AT_M.z, SPAWN_M.z + 1.0)))
    cam_obj.location = eye_pos
    cam_obj.rotation_euler = (look_target - eye_pos).to_track_quat('-Z', 'Y').to_euler()
    p1 = os.path.join(OUT_DIR, "player_eye.png")
    scene.render.filepath = p1
    bpy.ops.render.render(write_still=True)
    rendered.append({"angle": "player_eye", "filePath": p1})

    # Re-enable R15 scale dummy for remaining views so Gemini sees exact human scale!
    for d in dummy_objs:
        d.hide_render = False

    # Identify ceiling/roof objects to hide cleanly for top-down & overview cuts
    ceiling_threshold_z = min_co.z + size_m.z * 0.72
    ceiling_objs = []
    for obj in meshes:
        lname = obj.name.lower()
        omin, omax = obj_bounds[obj.name]
        is_named_ceiling = any(k in lname for k in ["ceiling", "roof", "lid"]) or any(h in lname for h in CEILING_HINTS if h)
        is_high_slab = (omin.z > ceiling_threshold_z) and ((omax.z - omin.z) < max(0.8, size_m.z * 0.25))
        if is_named_ceiling or is_high_slab:
            ceiling_objs.append(obj)

    # 2. Hero 3/4 Establishing Shot (interior-friendly corner offset toward spawn/front)
    cam_data.lens = 26.0
    corner_1 = Vector((
        min_co.x + size_m.x * 0.14,
        min_co.y + size_m.y * 0.14,
        min_co.z + min(size_m.z * 0.68, max(2.2, size_m.z - 0.6)),
    ))
    cam_obj.location = corner_1
    cam_obj.rotation_euler = (center - corner_1).to_track_quat('-Z', 'Y').to_euler()
    p2 = os.path.join(OUT_DIR, "hero_three_quarter.png")
    scene.render.filepath = p2
    bpy.ops.render.render(write_still=True)
    rendered.append({"angle": "hero_three_quarter", "filePath": p2})

    # 3. Opposite Corner Shot (checks back walls, dead zones, full 360 enclosure)
    corner_2 = Vector((
        max_co.x - size_m.x * 0.14,
        max_co.y - size_m.y * 0.14,
        min_co.z + min(size_m.z * 0.68, max(2.2, size_m.z - 0.6)),
    ))
    cam_obj.location = corner_2
    cam_obj.rotation_euler = (center - corner_2).to_track_quat('-Z', 'Y').to_euler()
    p4 = os.path.join(OUT_DIR, "opposite_corner.png")
    scene.render.filepath = p4
    bpy.ops.render.render(write_still=True)
    rendered.append({"angle": "opposite_corner", "filePath": p4})

    # 4. Top-Down Orthographic Cutaway Floorplan (hiding ceiling/roof temporarily)
    for co in ceiling_objs:
        co.hide_render = True
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = max(size_m.x, size_m.y, 3.0) * 1.18
    cam_obj.location = Vector((center.x, center.y, max_co.z + max(6.0, radius)))
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)
    p3 = os.path.join(OUT_DIR, "top_floorplan.png")
    scene.render.filepath = p3
    bpy.ops.render.render(write_still=True)
    rendered.append({"angle": "top_floorplan", "filePath": p3})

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
            elif isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
    for m in temp_mats:
        if m.users == 0:
            bpy.data.materials.remove(m)
    if created_world and created_world.users == 0:
        bpy.data.worlds.remove(created_world)

result = {
    "sceneStats": {
        "meshObjectCount": len(meshes),
        "totalTriangles": total_tris,
        "boundingBoxStuds": [
            round(size_m.x / STUD_TO_METER, 2),
            round(size_m.y / STUD_TO_METER, 2),
            round(size_m.z / STUD_TO_METER, 2),
        ],
    },
    "renders": rendered,
}

print("${ENVELOPE_JSON_START}")
print(json.dumps(result))
print("${ENVELOPE_JSON_END}")
`.trim();
}

export interface ZoneBlendPlacement {
  assetName: string;
  anchorId: string;
  blendPath: string;
  positionMeters: [number, number, number];
  rotationDeg: [number, number, number];
}

/**
 * Generates a Blender Python script that resets the scene and appends each built asset's
 * saved `.blend` snapshot at its exact right-handed Blender meter coordinates & rotation
 * for per-zone (or full-map) whole-scene visual critique!
 */
export function buildAssembleZoneSceneScript(params: {
  zoneName: string;
  placements: ZoneBlendPlacement[];
}): string {
  const safeZoneName = JSON.stringify(params.zoneName);
  const safePlacements = JSON.stringify(
    params.placements.map((p) => ({
      ...p,
      blendPath: path.resolve(p.blendPath),
    })),
  );

  return `
import bpy
import json
import math
import os
from mathutils import Euler, Vector

ZONE_NAME = ${safeZoneName}
PLACEMENTS = ${safePlacements}

# Clear current workspace cleanly before assembling zone
if bpy.context.object and bpy.context.object.mode != 'OBJECT':
    try:
        bpy.ops.object.mode_set(mode='OBJECT')
    except Exception:
        pass

for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
try:
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
except Exception:
    pass

scene = bpy.context.scene
assembled = []
skipped = []

for item in PLACEMENTS:
    bpath = item["blendPath"]
    if not os.path.exists(bpath):
        skipped.append({"assetName": item["assetName"], "reason": f"Missing blend file: {bpath}"})
        continue

    before_objs = set(bpy.data.objects)
    with bpy.data.libraries.load(bpath, link=False) as (data_from, data_to):
        data_to.objects = [n for n in data_from.objects if not n.startswith("__Envelope")]

    imported_meshes = []
    for obj in data_to.objects:
        if obj is None or obj.type != 'MESH':
            if obj is not None and obj not in before_objs:
                bpy.data.objects.remove(obj, do_unlink=True)
            continue
        scene.collection.objects.link(obj)
        imported_meshes.append(obj)

    if not imported_meshes:
        skipped.append({"assetName": item["assetName"], "reason": "No MESH objects in blend snapshot"})
        continue

    # Group appended meshes under a positioned Empty matching right-handed Blender coordinates
    # Roblox rotationDeg [rx, ry, rz] maps Y-up yaw (ry) -> Blender Z-up yaw (ry)
    rx, ry, rz = item.get("rotationDeg", [0, 0, 0])
    pos = item.get("positionMeters", [0, 0, 0])

    anchor_empty = bpy.data.objects.new(f"ZoneAnchor_{item['anchorId']}_{item['assetName']}", None)
    anchor_empty.location = Vector((pos[0], pos[1], pos[2]))
    anchor_empty.rotation_euler = Euler((math.radians(rx), math.radians(-rz), math.radians(ry)), 'XYZ')
    scene.collection.objects.link(anchor_empty)

    for mobj in imported_meshes:
        mobj.parent = anchor_empty

    assembled.append({
        "assetName": item["assetName"],
        "anchorId": item["anchorId"],
        "meshCount": len(imported_meshes),
        "positionMeters": pos,
    })

print("${ENVELOPE_JSON_START}")
print(json.dumps({
    "zoneName": ZONE_NAME,
    "assembledCount": len(assembled),
    "skippedCount": len(skipped),
    "assembled": assembled,
    "skipped": skipped,
}))
print("${ENVELOPE_JSON_END}")
`.trim();
}
