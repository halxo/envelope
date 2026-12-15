import path from "node:path";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "./renderRigScript.ts";

export type PbrPresetName =
  | "brushed_steel"
  | "forged_iron"
  | "aged_brass"
  | "weathered_concrete"
  | "painted_metal_wear"
  | "hazard_stripes"
  | "aged_timber"
  | "dark_rubber"
  | "frosted_glass"
  | "glowing_core";

export const PBR_PRESET_NAMES: PbrPresetName[] = [
  "brushed_steel",
  "forged_iron",
  "aged_brass",
  "weathered_concrete",
  "painted_metal_wear",
  "hazard_stripes",
  "aged_timber",
  "dark_rubber",
  "frosted_glass",
  "glowing_core",
];

/**
 * Multi-material-SAFE procedural PBR shader applicator:
 * - Mode 1 (`targetMaterialName`): upgrades ONE specific named material slot in-place,
 *   preserving all other material slots and face assignments on multi-material meshes!
 * - Mode 2 (`upgradeAllMaterialSlots: true`): upgrades EVERY existing material slot on the
 *   target objects independently, preserving each slot's exact Base Color, Metallic, Roughness,
 *   Alpha, and Emission while adding realistic crevice AO, subtle roughness variation, and micro-bump!
 * - Mode 3 (whole object single-material assign): ONLY allowed on objects with 0–1 material slots
 *   unless `overwriteMultiMaterial: true` is explicitly passed (prevents wiping 12-slot consoles!).
 */
export function buildApplyPbrPresetScript(params: {
  objectNames: string[];
  preset: PbrPresetName;
  materialName?: string;
  targetMaterialName?: string;
  upgradeAllMaterialSlots?: boolean;
  overwriteMultiMaterial?: boolean;
  baseColorHex?: string;
  wearIntensity?: number;
  noiseScale?: number;
}): string {
  const safeObjects = JSON.stringify(params.objectNames);
  const safePreset = JSON.stringify(params.preset);
  const safeMatName = JSON.stringify(params.materialName ?? `Mat_${params.preset}`);
  const safeTargetMat = JSON.stringify(params.targetMaterialName ?? "");
  const upgradeAll = Boolean(params.upgradeAllMaterialSlots);
  const allowOverwrite = Boolean(params.overwriteMultiMaterial);
  const safeHex = JSON.stringify(params.baseColorHex ?? "");
  const wear = Math.max(0, Math.min(1, params.wearIntensity ?? 0.35));
  const scale = Math.max(0.5, Math.min(100, params.noiseScale ?? 12.0));

  return `
import bpy
import json

OBJ_NAMES = ${safeObjects}
PRESET = ${safePreset}
MAT_NAME = ${safeMatName}
TARGET_MAT_NAME = ${safeTargetMat}
UPGRADE_ALL_SLOTS = ${upgradeAll ? "True" : "False"}
OVERWRITE_MULTI = ${allowOverwrite ? "True" : "False"}
CUSTOM_HEX = ${safeHex}
WEAR = ${wear}
SCALE = ${scale}

def hex_to_linear_rgba(h):
    h = h.strip().lstrip('#')
    if len(h) != 6:
        return None
    vals = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def s2l(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (s2l(vals[0]), s2l(vals[1]), s2l(vals[2]), 1.0)

DEFAULTS = {
    "brushed_steel":      {"color": "#9FA6B0", "dark": "#6B727D", "metallic": 0.92, "r_min": 0.24, "r_max": 0.44, "bump": 0.08, "stretch": (1.0, 14.0, 1.0)},
    "forged_iron":        {"color": "#3D424A", "dark": "#23272D", "metallic": 0.90, "r_min": 0.34, "r_max": 0.58, "bump": 0.22, "stretch": (1.0, 1.0, 1.0)},
    "aged_brass":         {"color": "#B08D48", "dark": "#654F24", "metallic": 0.92, "r_min": 0.25, "r_max": 0.52, "bump": 0.12, "stretch": (1.0, 2.0, 1.0)},
    "weathered_concrete": {"color": "#828588", "dark": "#56595C", "metallic": 0.00, "r_min": 0.78, "r_max": 0.95, "bump": 0.28, "stretch": (1.0, 1.0, 1.0)},
    "painted_metal_wear": {"color": "#5C6870", "dark": "#3A4248", "metallic": 0.22, "r_min": 0.36, "r_max": 0.62, "bump": 0.14, "stretch": (1.0, 1.0, 1.0)},
    "hazard_stripes":     {"color": "#E2A822", "dark": "#202226", "metallic": 0.08, "r_min": 0.38, "r_max": 0.60, "bump": 0.10, "stretch": (1.0, 1.0, 1.0)},
    "aged_timber":        {"color": "#6E523C", "dark": "#3E2B1E", "metallic": 0.00, "r_min": 0.68, "r_max": 0.88, "bump": 0.24, "stretch": (1.0, 9.0, 1.0)},
    "dark_rubber":        {"color": "#2A2D32", "dark": "#1D1F23", "metallic": 0.00, "r_min": 0.72, "r_max": 0.88, "bump": 0.16, "stretch": (1.0, 1.0, 1.0)},
    "frosted_glass":      {"color": "#B8D4E3", "dark": "#8BAAC0", "metallic": 0.00, "r_min": 0.12, "r_max": 0.24, "bump": 0.04, "stretch": (1.0, 1.0, 1.0)},
    "glowing_core":       {"color": "#2BD9FF", "dark": "#0F78C8", "metallic": 0.00, "r_min": 0.15, "r_max": 0.25, "bump": 0.05, "stretch": (1.0, 1.0, 1.0)},
}

def build_procedural_nodes(mat, base_rgba, dark_rgba, metallic, r_min, r_max, bump_str, stretch, is_hazard=False, alpha_val=1.0, emit_rgba=None, emit_strength=0.0):
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = stretch
    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = SCALE
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.6
    nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])

    if is_hazard:
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = 'BANDS'
        wave.bands_direction = 'DIAGONAL'
        wave.inputs["Scale"].default_value = max(2.0, SCALE * 0.5)
        wave.inputs["Distortion"].default_value = 0.2 * WEAR
        nt.links.new(mapping.outputs["Vector"], wave.inputs["Vector"])

        stripe_ramp = nt.nodes.new("ShaderNodeValToRGB")
        stripe_ramp.color_ramp.interpolation = 'CONSTANT'
        stripe_ramp.color_ramp.elements[0].position = 0.0
        stripe_ramp.color_ramp.elements[0].color = dark_rgba
        stripe_ramp.color_ramp.elements[1].position = 0.5
        stripe_ramp.color_ramp.elements[1].color = base_rgba
        nt.links.new(wave.outputs["Fac"], stripe_ramp.inputs["Fac"])
        color_out = stripe_ramp.outputs["Color"]
    else:
        col_ramp = nt.nodes.new("ShaderNodeValToRGB")
        col_ramp.color_ramp.elements[0].position = max(0.05, 0.35 - WEAR * 0.25)
        col_ramp.color_ramp.elements[0].color = dark_rgba
        col_ramp.color_ramp.elements[1].position = min(0.95, 0.65 + WEAR * 0.2)
        col_ramp.color_ramp.elements[1].color = base_rgba
        nt.links.new(noise.outputs["Fac"], col_ramp.inputs["Fac"])
        color_out = col_ramp.outputs["Color"]

    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 8
    ao.inputs["Distance"].default_value = 0.22
    nt.links.new(color_out, ao.inputs["Color"])

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs["Factor"].default_value = 0.28 + WEAR * 0.32
    nt.links.new(color_out, mix_ao.inputs["A"])
    nt.links.new(ao.outputs["AO"], mix_ao.inputs["B"])
    nt.links.new(mix_ao.outputs["Result"], bsdf.inputs["Base Color"])

    rough_ramp = nt.nodes.new("ShaderNodeValToRGB")
    rough_ramp.color_ramp.elements[0].position = 0.25
    rough_ramp.color_ramp.elements[0].color = (r_min, r_min, r_min, 1.0)
    rough_ramp.color_ramp.elements[1].position = 0.75
    rough_ramp.color_ramp.elements[1].color = (r_max, r_max, r_max, 1.0)
    nt.links.new(noise.outputs["Fac"], rough_ramp.inputs["Fac"])
    nt.links.new(rough_ramp.outputs["Color"], bsdf.inputs["Roughness"])

    bsdf.inputs["Metallic"].default_value = metallic

    if bump_str > 0.001:
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_str * (0.45 + WEAR * 0.75)
        bump.inputs["Distance"].default_value = 0.012
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if "Alpha" in bsdf.inputs and alpha_val < 0.99:
        bsdf.inputs["Alpha"].default_value = alpha_val
    if emit_strength > 0.001:
        if "Emission Color" in bsdf.inputs:
            if emit_rgba is not None:
                bsdf.inputs["Emission Color"].default_value = emit_rgba
            else:
                nt.links.new(color_out, bsdf.inputs["Emission Color"])
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emit_strength

# MODE 2: Upgrade every existing material slot on target objects independently (keeps ALL multi-material face mixing!)
if UPGRADE_ALL_SLOTS:
    upgraded = []
    seen = set()
    for name in OBJ_NAMES:
        obj = bpy.data.objects.get(name)
        if not obj or obj.type != 'MESH':
            continue
        for slot in obj.material_slots:
            m = slot.material
            if not m or m.name in seen:
                continue
            seen.add(m.name)
            m.use_nodes = True
            bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if not bsdf:
                continue
            # Skip already image-textured materials so we never clobber custom textures/labels
            if any(n.type == 'TEX_IMAGE' and n.image is not None for n in m.node_tree.nodes):
                continue

            col = tuple(bsdf.inputs["Base Color"].default_value)[:4]
            dark = (col[0] * 0.62, col[1] * 0.62, col[2] * 0.62, 1.0)
            met = float(bsdf.inputs["Metallic"].default_value)
            rough = float(bsdf.inputs["Roughness"].default_value)
            alpha_v = float(bsdf.inputs["Alpha"].default_value) if "Alpha" in bsdf.inputs else 1.0
            emit_str = float(bsdf.inputs["Emission Strength"].default_value) if "Emission Strength" in bsdf.inputs else 0.0
            emit_col = tuple(bsdf.inputs["Emission Color"].default_value)[:4] if "Emission Color" in bsdf.inputs else None

            # Preserve transparent glass & glowing lamps with gentle polish; add wear/grain to opaque metals & paints
            if alpha_v < 0.95 or emit_str > 0.2:
                continue

            r_min = max(0.08, rough - 0.12 * (0.5 + WEAR))
            r_max = min(0.96, rough + 0.14 * (0.5 + WEAR))
            stretch = (1.0, 10.0, 1.0) if met >= 0.7 else (1.0, 1.0, 1.0)
            bump_s = 0.09 if met >= 0.7 else 0.14
            build_procedural_nodes(m, col, dark, met, r_min, r_max, bump_s, stretch, False, alpha_v, emit_col, emit_str)
            upgraded.append(m.name)

    print("${ENVELOPE_JSON_START}")
    print(json.dumps({"mode": "upgradeAllMaterialSlots", "upgradedMaterials": upgraded, "preservedSlots": True}))
    print("${ENVELOPE_JSON_END}")

else:
    spec = DEFAULTS.get(PRESET)
    if not spec:
        raise RuntimeError(f"Unknown PBR preset: {PRESET}")

    base_rgba = hex_to_linear_rgba(CUSTOM_HEX) if CUSTOM_HEX else hex_to_linear_rgba(spec["color"])
    dark_rgba = hex_to_linear_rgba(spec["dark"])
    if CUSTOM_HEX and PRESET != "hazard_stripes":
        dark_rgba = (base_rgba[0] * 0.55, base_rgba[1] * 0.55, base_rgba[2] * 0.55, 1.0)

    r0 = spec["r_min"]
    r1 = min(0.98, spec["r_min"] + (spec["r_max"] - spec["r_min"]) * (0.4 + WEAR * 0.6))
    alpha_val = 0.38 if PRESET == "frosted_glass" else 1.0
    emit_str = 3.2 if PRESET == "glowing_core" else 0.0

    # MODE 1: Upgrade one specific named material slot in-place (never touches other face assignments!)
    if TARGET_MAT_NAME:
        mat = bpy.data.materials.get(TARGET_MAT_NAME)
        if not mat:
            raise RuntimeError(f"Material '{TARGET_MAT_NAME}' not found. Available: {[m.name for m in bpy.data.materials]}")
        build_procedural_nodes(mat, base_rgba, dark_rgba, spec["metallic"], r0, r1, spec["bump"], spec["stretch"], PRESET == "hazard_stripes", alpha_val, None, emit_str)
        print("${ENVELOPE_JSON_START}")
        print(json.dumps({"mode": "targetMaterialName", "material": mat.name, "preset": PRESET}))
        print("${ENVELOPE_JSON_END}")
    else:
        # SAFETY GUARD: refuse to wipe multi-material meshes unless overwriteMultiMaterial=True!
        if not OVERWRITE_MULTI:
            multi = []
            for name in OBJ_NAMES:
                obj = bpy.data.objects.get(name)
                if obj and obj.type == 'MESH' and len(obj.data.materials) > 1:
                    multi.append(f"{obj.name} ({len(obj.data.materials)} slots: {[s.material.name for s in obj.material_slots if s.material]})")
            if multi:
                raise RuntimeError(
                    "BLOCKED: Refusing to wipe multi-material face assignments on: " + "; ".join(multi) + ". "
                    "Pass targetMaterialName='<slotName>' to upgrade one slot, OR upgradeAllMaterialSlots=true to enhance all existing material slots while keeping multi-material contrast!"
                )

        mat = bpy.data.materials.get(MAT_NAME) or bpy.data.materials.new(name=MAT_NAME)
        build_procedural_nodes(mat, base_rgba, dark_rgba, spec["metallic"], r0, r1, spec["bump"], spec["stretch"], PRESET == "hazard_stripes", alpha_val, None, emit_str)

        applied = []
        for name in OBJ_NAMES:
            obj = bpy.data.objects.get(name)
            if obj and obj.type == 'MESH':
                obj.data.materials.clear()
                obj.data.materials.append(mat)
                applied.append(obj.name)

        if not applied:
            raise RuntimeError(f"No matching MESH objects found for PBR preset: {OBJ_NAMES}")

        print("${ENVELOPE_JSON_START}")
        print(json.dumps({"mode": "singleMaterialAssign", "material": mat.name, "preset": PRESET, "appliedTo": applied}))
        print("${ENVELOPE_JSON_END}")
`.trim();
}

/**
 * Automated Cycles PBR Texture Baker for Roblox GLB / SurfaceAppearance export.
 * - Uses tight multi-object UV packing (0.006 margin) when baking multiple objects together
 *   so textures maximize pixel utilization instead of tiny sparse dots on black!
 * - Uses Emission-routing for BaseColor, Roughness, and Metallic (100% metals never bake black)
 *   + OpenGL (+Y) tangent-space Normal map baking.
 * - Preserves transparent glass and glowing emissive material slots untouched!
 */
export function buildBakePbrTexturesScript(params: {
  assetName: string;
  objectNames: string[];
  outputDir: string;
  resolution: number;
  samples?: number;
  repackUvs?: boolean;
}): string {
  const safeAsset = JSON.stringify(params.assetName.replace(/[^a-zA-Z0-9_-]/g, "_"));
  const safeObjects = JSON.stringify(params.objectNames);
  const safeOutDir = JSON.stringify(path.resolve(params.outputDir));
  const res = params.resolution >= 1024 ? 1024 : 512;
  const samples = Math.max(4, Math.min(64, params.samples ?? 16));
  const repack = params.repackUvs !== undefined ? Boolean(params.repackUvs) : true;

  return `
import bpy
import json
import os

ASSET_SLUG = ${safeAsset}
OBJ_NAMES = ${safeObjects}
OUT_DIR = ${safeOutDir}
RES = ${res}
SAMPLES = ${samples}
REPACK_UVS = ${repack ? "True" : "False"}

os.makedirs(OUT_DIR, exist_ok=True)
scene = bpy.context.scene

targets = [bpy.data.objects.get(n) for n in OBJ_NAMES]
targets = [o for o in targets if o and o.type == 'MESH']
if not targets:
    raise RuntimeError(f"No MESH objects found to bake: {OBJ_NAMES}")

# Skip objects whose sole material is transparent glass or strong emissive glow so we don't flatten them
def is_special_material(m):
    if not m or not m.use_nodes or not m.node_tree:
        return False
    bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bsdf:
        return False
    alpha_v = float(bsdf.inputs["Alpha"].default_value) if "Alpha" in bsdf.inputs else 1.0
    emit_s = float(bsdf.inputs["Emission Strength"].default_value) if "Emission Strength" in bsdf.inputs else 0.0
    return alpha_v < 0.92 or emit_s > 0.5

bake_targets = []
skipped_special = []
for o in targets:
    mats = [s.material for s in o.material_slots if s.material]
    if mats and all(is_special_material(m) for m in mats):
        skipped_special.append(o.name)
    else:
        bake_targets.append(o)

if not bake_targets:
    raise RuntimeError("All provided objects are transparent/emissive special meshes; nothing opaque to bake.")

# Ensure every object has a valid UVMap and pack tightly across all baked objects so nothing overlaps!
bpy.ops.object.select_all(action='DESELECT')
needs_uv = REPACK_UVS or len(bake_targets) > 1 or any(len(o.data.uv_layers) == 0 for o in bake_targets)
for o in bake_targets:
    if len(o.data.uv_layers) == 0:
        o.data.uv_layers.new(name="UVMap")
    o.select_set(True)
bpy.context.view_layer.objects.active = bake_targets[0]

if needs_uv:
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    # Tight island_margin (0.004) prevents wasting 70% of texel area on black gaps!
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.004, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')

# Gather unique opaque materials across target objects
unique_mats = []
for o in bake_targets:
    if len(o.data.materials) == 0:
        fallback = bpy.data.materials.new(f"{ASSET_SLUG}_DefaultMat")
        fallback.use_nodes = True
        o.data.materials.append(fallback)
    for slot in o.material_slots:
        if slot.material and slot.material not in unique_mats:
            slot.material.use_nodes = True
            unique_mats.append(slot.material)

orig_engine = scene.render.engine
orig_samples = getattr(scene.cycles, "samples", 32) if hasattr(scene, "cycles") else 32
orig_device = getattr(scene.cycles, "device", "CPU") if hasattr(scene, "cycles") else "CPU"
orig_margin = scene.render.bake.margin

def create_bake_image(name, is_srgb):
    img = bpy.data.images.new(name=name, width=RES, height=RES, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'sRGB' if is_srgb else 'Non-Color'
    return img

img_color = create_bake_image(f"{ASSET_SLUG}_BaseColor", True)
img_rough = create_bake_image(f"{ASSET_SLUG}_Roughness", False)
img_metal = create_bake_image(f"{ASSET_SLUG}_Metallic", False)
img_normal = create_bake_image(f"{ASSET_SLUG}_Normal", False)

mat_backups = {}
temp_tex_nodes = {}

def attach_active_bake_image(img):
    for m in unique_mats:
        nt = m.node_tree
        tn = temp_tex_nodes.get(m.name)
        if not tn:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.name = "__EnvelopeBakeTarget"
            temp_tex_nodes[m.name] = tn
        tn.image = img
        for n in nt.nodes:
            n.select = False
        tn.select = True
        nt.nodes.active = tn

def route_socket_to_emission(socket_name, default_rgb):
    temp_emit_nodes = []
    for m in unique_mats:
        nt = m.node_tree
        out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not out or not bsdf:
            continue
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.name = "__EnvelopeTempEmit"
        temp_emit_nodes.append((m, emit))
        inp = bsdf.inputs.get(socket_name)
        if inp and inp.is_linked:
            nt.links.new(inp.links[0].from_socket, emit.inputs["Color"])
        elif inp:
            val = inp.default_value
            if isinstance(val, (int, float)):
                emit.inputs["Color"].default_value = (val, val, val, 1.0)
            else:
                emit.inputs["Color"].default_value = tuple(val)[:4]
        else:
            emit.inputs["Color"].default_value = default_rgb
        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return temp_emit_nodes

def restore_original_surfaces(temp_emit_nodes):
    for m, emit in temp_emit_nodes:
        nt = m.node_tree
        if emit.name in nt.nodes:
            nt.nodes.remove(emit)
    for m in unique_mats:
        nt = m.node_tree
        out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        orig_socket = mat_backups.get(m.name)
        if out and orig_socket:
            nt.links.new(orig_socket, out.inputs["Surface"])

for m in unique_mats:
    nt = m.node_tree
    out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
    if out and out.inputs["Surface"].is_linked:
        mat_backups[m.name] = out.inputs["Surface"].links[0].from_socket

try:
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = SAMPLES
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True

    bpy.ops.object.select_all(action='DESELECT')
    for o in bake_targets:
        o.select_set(True)
    bpy.context.view_layer.objects.active = bake_targets[0]

    attach_active_bake_image(img_color)
    emits = route_socket_to_emission("Base Color", (0.7, 0.7, 0.7, 1.0))
    bpy.ops.object.bake(type='EMIT')
    restore_original_surfaces(emits)

    attach_active_bake_image(img_rough)
    emits = route_socket_to_emission("Roughness", (0.5, 0.5, 0.5, 1.0))
    bpy.ops.object.bake(type='EMIT')
    restore_original_surfaces(emits)

    attach_active_bake_image(img_metal)
    emits = route_socket_to_emission("Metallic", (0.0, 0.0, 0.0, 1.0))
    bpy.ops.object.bake(type='EMIT')
    restore_original_surfaces(emits)

    attach_active_bake_image(img_normal)
    scene.render.bake.normal_space = 'TANGENT'
    scene.render.bake.normal_r = 'POS_X'
    scene.render.bake.normal_g = 'POS_Y'
    scene.render.bake.normal_b = 'POS_Z'
    bpy.ops.object.bake(type='NORMAL')

    paths = {
        "baseColor": os.path.join(OUT_DIR, f"{ASSET_SLUG}_baseColor.png"),
        "roughness": os.path.join(OUT_DIR, f"{ASSET_SLUG}_roughness.png"),
        "metallic": os.path.join(OUT_DIR, f"{ASSET_SLUG}_metallic.png"),
        "normal": os.path.join(OUT_DIR, f"{ASSET_SLUG}_normal.png"),
    }
    for img, fp in [(img_color, paths["baseColor"]), (img_rough, paths["roughness"]), (img_metal, paths["metallic"]), (img_normal, paths["normal"])]:
        img.filepath_raw = fp
        img.file_format = 'PNG'
        img.save()
        img.pack()

    baked_mat_name = f"{ASSET_SLUG}_BakedPBR"
    baked_mat = bpy.data.materials.get(baked_mat_name) or bpy.data.materials.new(baked_mat_name)
    baked_mat.use_nodes = True
    bnt = baked_mat.node_tree
    bnt.nodes.clear()

    b_out = bnt.nodes.new("ShaderNodeOutputMaterial")
    b_bsdf = bnt.nodes.new("ShaderNodeBsdfPrincipled")
    bnt.links.new(b_bsdf.outputs["BSDF"], b_out.inputs["Surface"])

    n_col = bnt.nodes.new("ShaderNodeTexImage")
    n_col.image = img_color
    bnt.links.new(n_col.outputs["Color"], b_bsdf.inputs["Base Color"])

    n_rough = bnt.nodes.new("ShaderNodeTexImage")
    n_rough.image = img_rough
    bnt.links.new(n_rough.outputs["Color"], b_bsdf.inputs["Roughness"])

    n_metal = bnt.nodes.new("ShaderNodeTexImage")
    n_metal.image = img_metal
    bnt.links.new(n_metal.outputs["Color"], b_bsdf.inputs["Metallic"])

    n_norm_tex = bnt.nodes.new("ShaderNodeTexImage")
    n_norm_tex.image = img_normal
    n_norm_map = bnt.nodes.new("ShaderNodeNormalMap")
    bnt.links.new(n_norm_tex.outputs["Color"], n_norm_map.inputs["Color"])
    bnt.links.new(n_norm_map.outputs["Normal"], b_bsdf.inputs["Normal"])

    # Replace ONLY opaque material slots with baked_mat; preserve glass/emissive slots intact!
    for o in bake_targets:
        has_special = any(is_special_material(s.material) for s in o.material_slots if s.material)
        if has_special:
            for slot in o.material_slots:
                if slot.material and not is_special_material(slot.material):
                    slot.material = baked_mat
        else:
            o.data.materials.clear()
            o.data.materials.append(baked_mat)

finally:
    for m in unique_mats:
        tn = temp_tex_nodes.get(m.name)
        if tn and tn.name in m.node_tree.nodes:
            m.node_tree.nodes.remove(tn)
    scene.render.engine = orig_engine
    if hasattr(scene, "cycles"):
        scene.cycles.samples = orig_samples
        scene.cycles.device = orig_device
    scene.render.bake.margin = orig_margin

print("${ENVELOPE_JSON_START}")
print(json.dumps({
    "resolution": RES,
    "outputDir": OUT_DIR,
    "objectsBaked": [o.name for o in bake_targets],
    "skippedSpecialObjects": skipped_special,
    "bakedMaterial": f"{ASSET_SLUG}_BakedPBR",
    "maps": paths,
}))
print("${ENVELOPE_JSON_END}")
`.trim();
}
