"""Bone name mapping and weight-folding helpers between VRM 1.0 / Humanoid skeletons and Kaji's 13-joint Studio skeleton (CAST_JOINTS).

Pure Python (no bpy dependency) so it can be shared by chibi.py and studio/audit_spec.py and covered by standard unit tests.
"""

from __future__ import annotations

import re

CAST_JOINTS = (
    "coat",
    "legL",
    "bootL",
    "legR",
    "bootR",
    "armL",
    "cuffL",
    "armR",
    "cuffR",
    "head",
    "mantle",
    "sashL",
    "sashR",
)
CAST_JOINT_SET = frozenset(CAST_JOINTS)

# Canonical VRM 1.0 / Unity / Mixamo bone names normalized to lowercase alphanumerics.
_TORSO_BONES = frozenset({"hips", "pelvis", "root", "spine", "spine1", "spine2", "chest", "upperchest"})
_HEAD_BONES = frozenset({"head", "neck", "jaw", "lefteye", "righteye", "eyel", "eyer"})
_UPPER_ARM_TOKENS = ("shoulder", "clavicle", "upperarm")
_LOWER_ARM_TOKENS = ("lowerarm", "forearm", "hand", "wrist", "thumb", "index", "middle", "ring", "little", "pinky")
_UPPER_LEG_TOKENS = ("upperleg", "thigh", "upleg")
_LOWER_LEG_TOKENS = ("lowerleg", "shin", "calf", "foot", "ankle", "toe")
_MANTLE_TOKENS = ("mantle", "cape", "cloak", "hairback", "backhair", "tail", "wing")
_SASH_TOKENS = ("sash", "skirt", "ribbon", "apron")

_PREFIX_RE = re.compile(r"^(?:mixamorig\d*:|j_bip_[clr]_|j_sec_[clr]_|j_adj_[clr]_|bip01[_ ]?|def[-_.]|valvebiped\.bip01_)", re.I)


def normalize_bone_key(name: str) -> str:
    """Strip common rig prefixes and separators for case-insensitive matching."""
    cleaned = _PREFIX_RE.sub("", name.strip())
    return re.sub(r"[^a-z0-9]+", "", cleaned.lower())


def detect_bone_side(name: str, bone_x: float | None = None) -> str | None:
    """Return Kaji side suffix ('L' for -X viewer-left, 'R' for +X viewer-right).

    When bone_x is provided (in game space: +Y up, +Z front), the actual spatial X sign
    is authoritative so anatomical-left (+X in VRM) maps to Kaji's +X ('R') joint and
    anatomical-right (-X in VRM) maps to Kaji's -X ('L') joint without cross-binding.
    """
    if bone_x is not None and abs(bone_x) > 1e-4:
        return "L" if bone_x < 0 else "R"

    low = name.strip().lower()
    # VRM / Unity anatomical Left sits at +X -> Kaji 'R'; anatomical Right sits at -X -> Kaji 'L'.
    if low.startswith("left") or low.endswith((".l", "_l", "-l", "left")) or "_l_" in low:
        return "R"
    if low.startswith("right") or low.endswith((".r", "_r", "-r", "right")) or "_r_" in low:
        return "L"
    return None


def map_bone_to_kaji(name: str, bone_x: float | None = None) -> str:
    """Map an authored bone name (Kaji CAST_JOINTS or VRM 1.0 / Humanoid) to a Kaji joint."""
    stripped = name.strip()
    if stripped in CAST_JOINT_SET:
        return stripped

    key = normalize_bone_key(stripped)
    if key in _TORSO_BONES:
        return "coat"
    if key in _HEAD_BONES or key.startswith(("hairfront", "fronthair", "fringe", "ahoge", "bang", "hairside", "sidehair")):
        return "head"
    if any(tok in key for tok in _MANTLE_TOKENS):
        return "mantle"

    side = detect_bone_side(stripped, bone_x)
    if any(tok in key for tok in _SASH_TOKENS):
        if side in ("L", "R"):
            return "sash" + side
        return "mantle"
    if any(tok in key for tok in _LOWER_ARM_TOKENS):
        return "cuff" + (side or "L")
    if any(tok in key for tok in _UPPER_ARM_TOKENS):
        return "arm" + (side or "L")
    if any(tok in key for tok in _LOWER_LEG_TOKENS):
        return "boot" + (side or "L")
    if any(tok in key for tok in _UPPER_LEG_TOKENS):
        return "leg" + (side or "L")
    return "coat"


def fold_vertex_weights(
    vertex_weights: list[dict[str, float]],
    bone_map: dict[str, str],
    max_influences: int = 4,
) -> list[dict[str, float]]:
    """Fold per-vertex weights from source bones into Kaji CAST_JOINTS, keeping top-K normalized influences."""
    out: list[dict[str, float]] = []
    for vw in vertex_weights:
        acc: dict[str, float] = {}
        for src_bone, weight in vw.items():
            if weight <= 0:
                continue
            target = bone_map.get(src_bone)
            if target not in CAST_JOINT_SET:
                target = "coat"
            acc[target] = acc.get(target, 0.0) + float(weight)
        if not acc:
            out.append({"coat": 1.0})
            continue
        top = sorted(acc.items(), key=lambda kv: (-kv[1], kv[0]))[:max_influences]
        total = sum(w for _, w in top)
        if total <= 1e-8:
            out.append({"coat": 1.0})
        else:
            out.append({k: w / total for k, w in top})
    return out


def is_standard_humanoid_skeleton(joint_names: list[str]) -> tuple[bool, str]:
    """Check whether a list of joint names satisfies Kaji CAST_JOINTS or core VRM 1.0 Humanoid."""
    jset = set(joint_names)
    if CAST_JOINT_SET.issubset(jset):
        return True, "kaji"
    norm = {normalize_bone_key(n) for n in joint_names}
    core_vrm = {"hips", "spine", "head", "leftupperarm", "rightupperarm", "leftupperleg", "rightupperleg"}
    if core_vrm.issubset(norm):
        return True, "vrm-humanoid"
    return False, "none"
