import type { ArticulatedSubPartSpec, PivotPresetMode } from "../core/types.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "./renderRigScript.ts";

/**
 * Deterministically sets a Blender MESH object's mechanical pivot/origin without moving its visible geometry.
 * Essential for doors, levers, hinged safety covers, spinning wheels, and rotating dial needles.
 */
export function buildSetSubpartPivotScript(params: {
  objectName: string;
  mode: PivotPresetMode;
  customMeters?: [number, number, number];
}): string {
  const safeName = JSON.stringify(params.objectName);
  const safeMode = JSON.stringify(params.mode);
  const safeCustom = JSON.stringify(params.customMeters ?? [0, 0, 0]);

  return `
import bpy
import json
from mathutils import Matrix, Vector

OBJ_NAME = ${safeName}
MODE = ${safeMode}
CUSTOM_M = Vector(${safeCustom})

obj = bpy.data.objects.get(OBJ_NAME)
if not obj or obj.type != 'MESH':
    raise RuntimeError(f"Mesh object '{OBJ_NAME}' not found in Blender scene.")

# Apply scale first so local/world pivot math is clean
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

world_corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
min_co = Vector((min(p.x for p in world_corners), min(p.y for p in world_corners), min(p.z for p in world_corners)))
max_co = Vector((max(p.x for p in world_corners), max(p.y for p in world_corners), max(p.z for p in world_corners)))
mid = (min_co + max_co) * 0.5

# Remember Blender front is -Y, back is +Y, right is +X, up is +Z
if MODE == 'bottom_center':
    target_world = Vector((mid.x, mid.y, min_co.z))
elif MODE == 'center':
    target_world = mid
elif MODE == 'top_center':
    target_world = Vector((mid.x, mid.y, max_co.z))
elif MODE == 'back_bottom_hinge':
    target_world = Vector((mid.x, max_co.y, min_co.z))
elif MODE == 'back_top_hinge':
    target_world = Vector((mid.x, max_co.y, max_co.z))
elif MODE == 'left_hinge':
    target_world = Vector((min_co.x, mid.y, mid.z))
elif MODE == 'right_hinge':
    target_world = Vector((max_co.x, mid.y, mid.z))
elif MODE == 'custom_meters':
    target_world = CUSTOM_M
else:
    raise RuntimeError(f"Unsupported pivot mode: {MODE}")

# Shift mesh vertices in local space so visible geometry stays completely frozen while origin moves
inv_world = obj.matrix_world.inverted()
local_delta = inv_world @ target_world
if obj.data.users > 1:
    obj.data = obj.data.copy()
obj.data.transform(Matrix.Translation(-local_delta))
obj.matrix_world.translation = target_world

result = {
    "objectName": obj.name,
    "mode": MODE,
    "newOriginMeters": [round(target_world.x, 4), round(target_world.y, 4), round(target_world.z, 4)],
    "boundsMinMeters": [round(min_co.x, 4), round(min_co.y, 4), round(min_co.z, 4)],
    "boundsMaxMeters": [round(max_co.x, 4), round(max_co.y, 4), round(max_co.z, 4)],
}

print("${ENVELOPE_JSON_START}")
print(json.dumps(result))
print("${ENVELOPE_JSON_END}")
`.trim();
}

/**
 * Validates every declared articulated sub-part in Blender to ensure moving levers, dials,
 * hinges, and valves are separate meshes with clean local pivots and applied (1,1,1) scale.
 */
export function buildValidateArticulationScript(subParts: ArticulatedSubPartSpec[]): string {
  const safeParts = JSON.stringify(subParts);

  return `
import bpy
import json
import math
from mathutils import Vector

SUBPARTS = ${safeParts}
checks = []
all_ok = True

for spec in SUBPARTS:
    name = spec["objectName"]
    motion = spec["motionType"]
    obj = bpy.data.objects.get(name)
    warnings = []

    if not obj or obj.type != 'MESH':
        all_ok = False
        checks.append({
            "objectName": name,
            "motionType": motion,
            "exists": False,
            "isSeparateMesh": False,
            "scaleApplied": False,
            "originMeters": [0, 0, 0],
            "distanceFromBoundsMeters": 999.0,
            "warnings": [f"Articulated sub-part '{name}' does not exist as a separate MESH object. Do NOT join moving parts into the base frame!"],
        })
        continue

    scale_ok = all(abs(s - 1.0) <= 1e-3 for s in obj.scale)
    if not scale_ok:
        all_ok = False
        warnings.append(f"Unapplied scale {[round(s, 3) for s in obj.scale]} on '{name}'. Run transform_apply(scale=True).")

    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    min_co = Vector((min(p.x for p in corners), min(p.y for p in corners), min(p.z for p in corners)))
    max_co = Vector((max(p.x for p in corners), max(p.y for p in corners), max(p.z for p in corners)))
    origin = obj.matrix_world.translation

    # Clamp origin to bounding box to compute distance from geometry
    clamped = Vector((
        max(min_co.x, min(origin.x, max_co.x)),
        max(min_co.y, min(origin.y, max_co.y)),
        max(min_co.z, min(origin.z, max_co.z)),
    ))
    dist = (origin - clamped).length

    if dist > 0.08:
        all_ok = False
        warnings.append(
            f"Pivot/origin {[round(origin.x,3), round(origin.y,3), round(origin.z,3)]} is {dist:.3f}m away from '{name}' geometry! "
            f"Use blender_set_subpart_pivot to place the origin on the real mechanical hinge/axle."
        )

    checks.append({
        "objectName": name,
        "motionType": motion,
        "exists": True,
        "isSeparateMesh": True,
        "scaleApplied": scale_ok,
        "originMeters": [round(origin.x, 4), round(origin.y, 4), round(origin.z, 4)],
        "distanceFromBoundsMeters": round(dist, 4),
        "warnings": warnings,
    })

print("${ENVELOPE_JSON_START}")
print(json.dumps({"ok": all_ok, "checks": checks}))
print("${ENVELOPE_JSON_END}")
`.trim();
}
