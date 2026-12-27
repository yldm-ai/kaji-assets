"""Build the Studio cast with Blender 5.2: blender -b --python-exit-code 1 -P chibi.py -- <studio/cast> <output-directory> [role]."""

import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import cast_bones
import rig

# Showcase meshes include the sculpt adjustments and packed 4096 px paintings.
SOURCES = json.loads((Path(__file__).resolve().parents[1] / "sources.json").read_text())["cast"]

# Centre of support in the 1.9 m reference frame (X, Z), chin height and front of the cheek. The bounding box also includes the hair, trailing skirts and props.
LANDMARKS = {
    "mira": (0, .18, 1.10, .26),
    "scout": (.02, .15, 1.13, .15),
    "luna": (.03, .32, 1.00, .21),
    "maker": (.075, -.02, 1.10, .22),
    "pilot": (.14, -.10, 1.00, .27),
    "ceo": (0, .115, 1.10, .24),
    "ken": (.02, -.18, 1.13, .28),
}


def export_preview_rigs(destination):
    """Write the bind pivots and coordinate transforms used by the source GLB preview."""
    profiles = {}
    for role, source in SOURCES.items():
        cfg = rig.load_config(role)
        dx, dz, chin, _ = LANDMARKS[role]
        cfg.JOINTS["head"] = ((0, chin + .02, 0), "coat")
        # The showcase sculpts have shorter limbs than the game rig. Rotate around the visible joints in the 1.9 m reference frame.
        for side in ("L", "R"):
            for joint, y in (("leg", .69), ("boot", .32), ("arm", chin - .06), ("cuff", chin - .22)):
                name = joint + side
                (x, _, z), parent = cfg.JOINTS[name]
                # Ken is already stepping forward in the bind pose. Keep the leading knee below the skirt when seated.
                if role == "ken" and name in ("legL", "bootL"):
                    z += .12
                cfg.JOINTS[name] = ((x, cfg.SOLE + y * (cfg.TOP - cfg.SOLE) / 1.9, z), parent)
        profiles["studio/cast/" + source["file"]] = {
            "role": role,
            "sha256": source["sha256"],
            "origin": [dx, dz],
            "chin": chin,
            "sole": cfg.SOLE,
            "height": cfg.TOP - cfg.SOLE,
            "hem": HEMS[role],
            "joints": [
                {"name": name, "parent": parent, "pivot": list(pivot)}
                for name, (pivot, parent) in cfg.JOINTS.items()
            ],
        }
    destination.write_text(json.dumps(profiles, separators=(",", ":")) + "\n")


HEMS = {"ceo": .5, "maker": .6, "ken": .48, "mira": .22, "scout": .14, "luna": .10, "pilot": .18}


def skin(ob, role, cfg):
    dx, dz, chin, cheek = LANDMARKS[role]
    points = np.array([rig.b2g(v.co) for v in ob.data.vertices])
    x, y, z = points.T
    y -= y.min()
    points *= 1.9 / y.max()
    x -= dx
    z -= dz
    # Keep the established arm and hip pivots for the desk and walk cycles. The larger head rotates about the collar.
    cfg.JOINTS["head"] = ((0, chin + .02, 0), "coat")
    armature = rig.armature(cfg)
    step = rig.smoothstep
    side = np.abs(x)
    # The pole and axe are a single rigid prop, including the top that extends past the hair.
    pole = (role == "pilot") & (x < -.36) & (z > .03)
    head = step(chin - .09, chin + .1, y) * ~pole
    face = (y > chin) & (y < chin + .50) & (side < .32) & (z > cheek - .15) & ~pole
    # Long hair sits outside the sleeves and behind the shoulders. Fade its motion into the back panel, away from the knees.
    hair = step(.08, -.25, z) * step(.18, .46, y)
    if role in ("mira", "scout", "maker"):
        hair = np.maximum(hair, step(.29, .44, side) * step(.26, .55, y))
    back = .68 * hair * (1 - head) * ~pole
    free = (1 - head - back) * ~pole
    # Skirts bridge both thighs. A narrow blend down the middle lets the two legs advance independently below the hem.
    hem = HEMS[role]
    right = step(-.03, .03, x)
    knee = step(.60, .39, y)
    legs = free * step(.86, .55, y)
    cloth = step(hem - .05, hem + .12, y)
    if role in ("luna", "pilot"):
        cloth = np.maximum(cloth, step(.1, .24, side))
    stride = right * (1 - cloth) + step(-.38, .38, x) * cloth
    # The showcase poses already hold a prop or reach forward. Limit the arm swing so both hands stay with the prop.
    sleeve = step(.08, .22, side) * step(.50, .33, side) * step(.64, .83, y)
    arms = (free - legs) * sleeve * (.48 if role in ("maker", "ken") else .23)
    cuff = step(1.11, .87, y)
    weights = {"head": head, "mantle": back, "coat": 1 - head - back - legs - arms}
    for suffix, foot, hand in [("L", 1 - stride, 1 - right), ("R", stride, right)]:
        weights["boot" + suffix] = legs * foot * knee
        weights["leg" + suffix] = legs * foot * (1 - knee)
        weights["arm" + suffix] = arms * hand * (1 - cuff)
        weights["cuff" + suffix] = arms * hand * cuff
    points *= (cfg.TOP - cfg.SOLE) / 1.9
    y += cfg.SOLE
    for v, p in zip(ob.data.vertices, points):
        v.co = rig.g2b(p)
    for name, values in weights.items():
        group = ob.vertex_groups.new(name=name)
        for i in np.flatnonzero(values > .0001):
            group.add([int(i)], float(values[i]), "REPLACE")
    ob.parent = armature
    ob.modifiers.new("skin", "ARMATURE").object = armature
    # The flowing lower layers turn their inner surface towards the camera when sitting.
    lining = (y < .84) & (z < -.13) & ~pole
    rig.split(ob, lining, face)


# Coordinates on the 1.9 m sculpt, before the support offset. Pick the surface again after each collapse so the pin sits flush on both meshes.
HAIRPINS = {
    "ceo": (.32, 1.59, "star", "35467d", "b5eaff"),
    "mira": (.318, 1.44, "fan", "215ba7", "7cdafa"),
    "scout": (.224, 1.65, "flower", "d85023", "ffcc5c"),
    "luna": (.32, 1.48, "star", "7968bb", "e7cfff"),
    "pilot": (.29, 1.30, "fan", "882642", "ef5673"),
    "maker": (-.32, 1.53, "star", "512691", "77e4ff"),
    "ken": (-.26, 1.55, "flower", "c44342", "ff9c76"),
}


def hairpin(ob, role, cfg):
    u, v, shape, enamel, stone = HAIRPINS[role]
    dx = LANDMARKS[role][0]
    scale = (cfg.TOP - cfg.SOLE) / 1.9
    mesh = bmesh.new()
    mesh.from_mesh(ob.data)
    hit = BVHTree.FromBMesh(mesh).ray_cast(rig.g2b(((u - dx) * scale, v * scale + cfg.SOLE, 1)), (0, 1, 0))[0]
    if hit is None:
        raise ValueError(f"{role}: pin misses the hair")
    # Follow the curve of the temple. Use the outer edge of the pin for the drop so the chain stays clear of the fringe.
    side = math.copysign(1, u)
    turn = side * .48
    head = ob.vertex_groups["head"].index
    weights = mesh.verts.layers.deform.active
    for name, color in (("filigree", "f6bd60"), ("enamel", enamel), ("crystal", stone), ("pearl", "fff6dd")):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Base Color"].default_value = (*[(c / 255) ** 2.2 for c in bytes.fromhex(color)], 1)
        shader.inputs["Metallic"].default_value = .48 if name == "filigree" else .04
        shader.inputs["Roughness"].default_value = .24 if name == "crystal" else .36
        ob.data.materials.append(mat)
    first = len(ob.data.materials) - 4

    frame = Matrix.Translation(hit) @ Matrix.Rotation(turn, 4, "Z")

    def jewel(slot, a, b, depth, w, h, r, angle=0):
        transform = frame @ Matrix.Translation(rig.g2b((a, b, depth))) @ Matrix.Rotation(angle, 4, "Y") @ Matrix.Diagonal((w, r, h, 1))
        verts = bmesh.ops.create_icosphere(mesh, subdivisions=2, radius=1, matrix=transform)["verts"]
        for vert in verts:
            vert[weights][head] = 1
            for face in vert.link_faces:
                face.material_index = first + slot
                face.smooth = slot != 2

    # Recessed bezel, overlapping enamel leaves and an inset brilliant.
    jewel(0, 0, 0, .004, .065, .065, .031)
    if shape == "fan":
        for direction in (-1, 1):
            for k in range(3):
                a = direction * (.71 + k * .49)
                length = .075 - .014 * k
                for slot, inset in ((0, 0), (1, .006)):
                    jewel(slot, length * math.sin(a), length * math.cos(a), .024 + inset, .029 - inset, length - inset, .012, a)
    else:
        count = 8 if shape == "star" else 6
        for k in range(count):
            a = math.tau * k / count
            length = (.068 if k % 2 == 0 else .047) if shape == "star" else .049
            width = .019 if shape == "star" else .034
            for slot, inset in ((0, 0), (1, .005)):
                jewel(slot, length * math.sin(a), length * math.cos(a), .022 + inset, width - inset, length - inset, .013, a)
    jewel(0, 0, 0, .041, .042, .042, .018)
    jewel(2, 0, 0, .054, .031, .032, .022)
    jewel(3, -.009, .012, .073, .007, .007, .004)
    for length, offset in ((5, .065), (8, .024)):
        for k in range(length):
            jewel(3 if k % 2 else 0, side * offset, -.044 - .016 * k, .037 + .004 * k, .007, .010, .007)
        jewel(2, side * offset, -.056 - .016 * length, .037 + .004 * length, .016, .031, .016)
    mesh.to_mesh(ob.data)
    mesh.free()
    ob.data.update()


def _strip_duplicate_emission(mat):
    """Strip emissive copies of baseColor that showcase exports add (which blow out PBR highlights)."""
    if not mat or not mat.use_nodes or not mat.node_tree:
        return
    tree = mat.node_tree
    shader = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is None:
        return
    for link in list(shader.inputs["Emission Color"].links):
        tree.links.remove(link)
    shader.inputs["Emission Strength"].default_value = 0
    shader.inputs["Specular IOR Level"].default_value = .5


def _import_character(path):
    """Import a character GLB, supporting both legacy single-mesh showcase sculptures and standard parted/pre-rigged A-Pose characters."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if not meshes:
        sys.exit(f"chibi.py: expected at least one mesh in {path}, found none")

    # Legacy showcase sculpture: single unrigged mesh without vertex groups.
    is_legacy = len(meshes) == 1 and not armatures and len(meshes[0].vertex_groups) == 0
    if is_legacy:
        ob = meshes[0]
        ob.name = ob.data.name = "body"
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bm.to_mesh(ob.data)
        bm.free()
        return ob, None

    # Record world-space bone X positions from imported armature(s) before clearing them so VRM L/R maps cleanly to Kaji's -X/+X pivots.
    bone_x = {}
    for arm in armatures:
        for b in arm.data.bones:
            world_head = arm.matrix_world @ b.head_local
            bone_x[b.name] = rig.b2g(world_head)[0]

    # Bake mesh transforms and join parted meshes into one skinned body while preserving materials, UVs, and vertex groups.
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.parent = None
        for mod in list(m.modifiers):
            if mod.type == "ARMATURE":
                m.modifiers.remove(mod)
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = "body"

    for arm in armatures:
        bpy.data.objects.remove(arm, do_unlink=True)
    for o in list(bpy.context.scene.objects):
        if o != ob:
            bpy.data.objects.remove(o, do_unlink=True)

    return ob, bone_x


def skin_prerigged(ob, cfg, bone_x):
    """Fit a pre-rigged A-Pose character to cfg's runtime height and fold its authored bone weights into CAST_JOINTS."""
    points = np.array([rig.b2g(v.co) for v in ob.data.vertices])
    x, y, z = points.T
    y_min, y_max = float(y.min()), float(y.max())
    height = max(y_max - y_min, 1e-6)
    cx = (float(x.min()) + float(x.max())) / 2.0
    cz = (float(z.min()) + float(z.max())) / 2.0
    scale = (cfg.TOP - cfg.SOLE) / height
    points[:, 0] = (points[:, 0] - cx) * scale
    points[:, 1] = (points[:, 1] - y_min) * scale + cfg.SOLE
    points[:, 2] = (points[:, 2] - cz) * scale
    for v, p in zip(ob.data.vertices, points):
        v.co = rig.g2b(p)
    ob.data.update()

    # Read authored vertex weights and map source bones (Kaji CAST_JOINTS or VRM 1.0 Humanoid) into CAST_JOINTS.
    group_names = {g.index: g.name for g in ob.vertex_groups}
    bone_map = {
        name: cast_bones.map_bone_to_kaji(name, (bone_x[name] - cx) * scale if name in bone_x else None)
        for name in group_names.values()
    }
    raw_weights = []
    for v in ob.data.vertices:
        vw = {}
        for g in v.groups:
            bname = group_names.get(g.group)
            if bname and g.weight > 0:
                vw[bname] = vw.get(bname, 0.0) + float(g.weight)
        raw_weights.append(vw)
    folded = cast_bones.fold_vertex_weights(raw_weights, bone_map, max_influences=4)

    ob.vertex_groups.clear()
    kaji_groups = {name: ob.vertex_groups.new(name=name) for name in cast_bones.CAST_JOINTS}
    for vi, vw in enumerate(folded):
        for jname, w in vw.items():
            if w > 1e-4:
                kaji_groups[jname].add([vi], float(w), "REPLACE")

    armature = rig.armature(cfg)
    ob.parent = armature
    ob.modifiers.new("skin", "ARMATURE").object = armature

    # Preserve authored face and double-sided lining/cape materials; normalize names so rig.normalize_joints() and TestSkyportCast succeed.
    mats = ob.data.materials
    face_slot = None
    has_double_sided = False
    for idx, mat in enumerate(mats):
        _strip_duplicate_emission(mat)
        low = mat.name.lower()
        if face_slot is None and ("face" in low or "eye" in low or "mouth" in low):
            mat.name = "face"
            mat.use_backface_culling = True
            face_slot = idx
        elif "cape" in low or "lining" in low or "skirt" in low or not mat.use_backface_culling:
            mat.use_backface_culling = False
            has_double_sided = True
        else:
            mat.use_backface_culling = True

    if face_slot is None and len(mats) > 0:
        # Fall back to upper front head region when a multi-part mesh lacks an explicit face material slot.
        y_pts = points[:, 1]
        face_mask = (y_pts > cfg.TOP * 0.58) & (np.abs(points[:, 0]) < 0.30) & (points[:, 2] > 0.02)
        face_mat = mats[0].copy()
        face_mat.name = "face"
        face_mat.use_backface_culling = True
        mats.append(face_mat)
        fslot = len(mats) - 1
        for poly in ob.data.polygons:
            if sum(face_mask[v] for v in poly.vertices) >= 2:
                poly.material_index = fslot

    if not has_double_sided and len(mats) > 0:
        y_pts = points[:, 1]
        lining_mask = (y_pts < cfg.TOP * 0.45) & (points[:, 2] < -0.05)
        cape_mat = mats[0].copy()
        cape_mat.name = "cape"
        cape_mat.use_backface_culling = False
        mats.append(cape_mat)
        cslot = len(mats) - 1
        assigned = False
        for poly in ob.data.polygons:
            if poly.material_index != face_slot and sum(lining_mask[v] for v in poly.vertices) >= 2:
                poly.material_index = cslot
                assigned = True
        if not assigned:
            # Keep at least one non-face material double-sided if no rear hem exists.
            cape_mat.use_backface_culling = False
            for poly in ob.data.polygons:
                if poly.material_index != face_slot:
                    poly.material_index = cslot
                    break
    ob.data.update()


def build(role, source, out):
    record = SOURCES[role]
    path = str(source / record["file"])
    rig.check_source(path, record)
    cfg = rig.load_config(role)
    ob, bone_x = _import_character(path)
    ob.animation_data_clear()
    # Keep the sculpt's own UV islands and thin curls. Voxel remeshing fuses the ribbons to the hair and rebaking projects their colour onto the cheeks.
    bpy.ops.object.shade_smooth()
    if bone_x is None:
        ob.shape_key_clear()
        # Showcase lights the albedo twice through an emissive copy. Use the painted map alone under the scene lights.
        mat = ob.data.materials[0]
        mat.name = "costume"
        _strip_duplicate_emission(mat)
        skin(ob, role, cfg)
    else:
        skin_prerigged(ob, cfg, bone_x)
    for staff in ([False] if role == "ceo" else [False, True]):
        if staff:
            ob.shape_key_clear()
            rig.reduce(ob, 40000)
            ob.data.validate()
            if len(ob.data.polygons) > 44000:
                raise ValueError(f"{role} exceeds the staff triangle budget")
        dst = str(out / (role + ("_staff" if staff else "") + ".glb"))
        original = ob.data
        ob.data = original.copy()
        if bone_x is None:
            hairpin(ob, role, cfg)
        # The seven heroes keep 2048 px for the close-up. The staff is never nearer than the closest zoom of the floor.
        rig.export(ob, dst, 1024 if staff else 2048)
        rig.normalize_joints(dst, cfg)
        ob.data = original


if __name__ == "__main__":
    source, out, *roles = sys.argv[sys.argv.index("--") + 1:]
    if source == "--preview-rigs":
        export_preview_rigs(Path(out))
    else:
        for role in roles or SOURCES:
            build(role, Path(source), Path(out))
