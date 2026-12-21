"""Unit tests for studio/models/cast_bones.py and studio/audit_spec.py."""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path

STUDIO = Path(__file__).resolve().parent
sys.path.insert(0, str(STUDIO))
sys.path.insert(0, str(STUDIO / "models"))

import audit_spec  # noqa: E402
import cast_bones  # noqa: E402


def _make_png(width: int, height: int, payload: bytes = b"") -> bytes:
    """Minimal PNG header sufficient for image_dimensions and digest tests."""
    return b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", width, height) + payload


def _build_test_glb(doc: dict, blob: bytes = b"") -> bytes:
    js = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    js += b" " * (-len(js) % 4)
    blob = blob + b"\x00" * (-len(blob) % 4)
    total = 12 + 8 + len(js) + (8 + len(blob) if blob else 0)
    out = struct.pack("<III", 0x46546C67, 2, total)
    out += struct.pack("<II", len(js), 0x4E4F534A) + js
    if blob:
        out += struct.pack("<II", len(blob), 0x004E4942) + blob
    return out


class CastBonesTests(unittest.TestCase):
    def test_exact_kaji_passthrough(self):
        for j in cast_bones.CAST_JOINTS:
            self.assertEqual(cast_bones.map_bone_to_kaji(j), j)

    def test_vrm_humanoid_mapping_respects_spatial_x(self):
        # VRM anatomical Left sits at +X -> Kaji's +X joints are armR/cuffR/legR/bootR.
        self.assertEqual(cast_bones.map_bone_to_kaji("LeftUpperArm", bone_x=+0.2), "armR")
        self.assertEqual(cast_bones.map_bone_to_kaji("LeftLowerArm", bone_x=+0.3), "cuffR")
        self.assertEqual(cast_bones.map_bone_to_kaji("LeftHand", bone_x=+0.4), "cuffR")
        self.assertEqual(cast_bones.map_bone_to_kaji("RightUpperArm", bone_x=-0.2), "armL")
        self.assertEqual(cast_bones.map_bone_to_kaji("RightLowerLeg", bone_x=-0.1), "bootL")
        self.assertEqual(cast_bones.map_bone_to_kaji("Hips", bone_x=0.0), "coat")
        self.assertEqual(cast_bones.map_bone_to_kaji("Head", bone_x=0.0), "head")
        self.assertEqual(cast_bones.map_bone_to_kaji("HairBack_01", bone_x=0.0), "mantle")

    def test_vrm_prefix_stripping(self):
        self.assertEqual(cast_bones.map_bone_to_kaji("mixamorig:Hips"), "coat")
        self.assertEqual(cast_bones.map_bone_to_kaji("mixamorig:Head"), "head")
        self.assertEqual(cast_bones.map_bone_to_kaji("J_Bip_C_UpperChest"), "coat")

    def test_fold_vertex_weights_normalizes_and_caps(self):
        bmap = {
            "Hips": "coat",
            "Spine": "coat",
            "LeftUpperArm": "armR",
            "LeftLowerArm": "cuffR",
            "Head": "head",
            "LeftUpperLeg": "legR",
            "RightUpperLeg": "legL",
        }
        folded = cast_bones.fold_vertex_weights(
            [
                {"Hips": 0.3, "Spine": 0.2, "LeftUpperArm": 0.2, "LeftLowerArm": 0.15, "Head": 0.1, "LeftUpperLeg": 0.05},
                {},
            ],
            bmap,
            max_influences=4,
        )
        self.assertEqual(len(folded[0]), 4)
        self.assertAlmostEqual(sum(folded[0].values()), 1.0, places=6)
        self.assertAlmostEqual(folded[0]["coat"], 0.5 / 0.95, places=6)
        self.assertEqual(folded[1], {"coat": 1.0})

    def test_standard_skeleton_detection(self):
        self.assertEqual(cast_bones.is_standard_humanoid_skeleton(list(cast_bones.CAST_JOINTS)), (True, "kaji"))
        vrm = ["Hips", "Spine", "Chest", "Head", "LeftUpperArm", "RightUpperArm", "LeftUpperLeg", "RightUpperLeg"]
        self.assertEqual(cast_bones.is_standard_humanoid_skeleton(vrm), (True, "vrm-humanoid"))
        self.assertEqual(cast_bones.is_standard_humanoid_skeleton(["root", "bone1"]), (False, "none"))


class AuditSpecTests(unittest.TestCase):
    def test_detects_duplicate_emissive_and_legacy_cast_warnings(self):
        png = _make_png(2048, 2048, b"albedo")
        doc = {
            "asset": {"version": "2.0"},
            "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(png)}],
            "images": [{"bufferView": 0, "mimeType": "image/png"}],
            "textures": [{"source": 0}],
            "accessors": [
                {"componentType": 5126, "count": 3, "type": "VEC3", "min": [-0.2, 0.0, -0.2], "max": [0.2, 1.0, 0.2]},
                {"componentType": 5123, "count": 3, "type": "SCALAR"},
            ],
            "materials": [
                {
                    "name": "Porcelain",
                    "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}},
                    "emissiveTexture": {"index": 0},
                    "emissiveFactor": [0.68, 0.68, 0.68],
                }
            ],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 0}, "indices": 1, "material": 0}]}],
        }
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "legacy.glb"
            p.write_bytes(_build_test_glb(doc, png))
            rep = audit_spec.audit_glb(p, "cast")
        self.assertEqual(rep["errors"], [])
        warn_codes = {w["code"] for w in rep["warnings"]}
        self.assertIn("pbr-duplicate-emissive", warn_codes)
        self.assertIn("cast-unrigged-sculpture", warn_codes)
        self.assertIn("cast-no-face-material", warn_codes)
        self.assertIn("cast-no-expressions", warn_codes)

    def test_standard_rigged_character_passes_strict(self):
        albedo = _make_png(2048, 2048, b"a")
        normal = _make_png(2048, 2048, b"n")
        orm = _make_png(2048, 2048, b"o")
        blob = albedo + normal + orm
        doc = {
            "asset": {"version": "2.0"},
            "bufferViews": [
                {"buffer": 0, "byteOffset": 0, "byteLength": len(albedo)},
                {"buffer": 0, "byteOffset": len(albedo), "byteLength": len(normal)},
                {"buffer": 0, "byteOffset": len(albedo) + len(normal), "byteLength": len(orm)},
            ],
            "images": [
                {"bufferView": 0, "mimeType": "image/png"},
                {"bufferView": 1, "mimeType": "image/png"},
                {"bufferView": 2, "mimeType": "image/png"},
            ],
            "textures": [{"source": 0}, {"source": 1}, {"source": 2}],
            "accessors": [
                {"componentType": 5126, "count": 3, "type": "VEC3", "min": [-0.2, 0.0, -0.2], "max": [0.2, 1.9, 0.2]},
                {"componentType": 5123, "count": 3, "type": "SCALAR"},
            ],
            "nodes": [{"name": j} for j in cast_bones.CAST_JOINTS],
            "skins": [{"joints": list(range(len(cast_bones.CAST_JOINTS)))}],
            "materials": [
                {"name": "face", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}},
                {
                    "name": "costume",
                    "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicRoughnessTexture": {"index": 2}},
                    "normalTexture": {"index": 1},
                },
            ],
            "meshes": [
                {
                    "primitives": [
                        {
                            "attributes": {"POSITION": 0, "TEXCOORD_0": 0, "TANGENT": 0},
                            "indices": 1,
                            "material": 0,
                            "targets": [{"POSITION": 0}],
                        },
                        {"attributes": {"POSITION": 0, "TEXCOORD_0": 0, "TANGENT": 0}, "indices": 1, "material": 1},
                    ]
                }
            ],
        }
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "standard.glb"
            p.write_bytes(_build_test_glb(doc, blob))
            rep = audit_spec.audit_glb(p, "cast")
        self.assertEqual(rep["errors"], [])
        self.assertEqual(rep["warnings"], [])
        self.assertEqual(rep["rigKind"], "kaji")


if __name__ == "__main__":
    unittest.main()
