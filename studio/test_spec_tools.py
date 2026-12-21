"""Unit tests for studio/models/cast_bones.py and studio/audit_spec.py."""

from __future__ import annotations

import hashlib
import io
import json
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

STUDIO = Path(__file__).resolve().parent
sys.path.insert(0, str(STUDIO))
sys.path.insert(0, str(STUDIO / "models"))

import audit_spec  # noqa: E402
import batch_sync  # noqa: E402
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


class BatchSyncTests(unittest.TestCase):
    def test_validate_all_seven_specs_and_remap(self):
        res = batch_sync.validate_specs(STUDIO)
        self.assertTrue(res["ok"], f"spec validation failed: {res['errors']}")
        self.assertEqual(set(res["roles"]), set(batch_sync.CANONICAL_ROLES))
        self.assertAlmostEqual(res["roles"]["ceo"]["height"], 1.900)
        self.assertAlmostEqual(res["roles"]["ceo"]["shoulder"], 0.208)
        self.assertAlmostEqual(res["roles"]["mira"]["height"], 1.889)
        self.assertAlmostEqual(res["roles"]["mira"]["shoulder"], 0.166)
        self.assertAlmostEqual(res["roles"]["luna"]["height"], 1.8885)
        self.assertAlmostEqual(res["roles"]["pilot"]["height"], 1.9249)
        self.assertAlmostEqual(res["roles"]["ken"]["height"], 1.941)
        for info in res["roles"].values():
            self.assertEqual(info["template"], "anime-chibi")
            self.assertAlmostEqual(info["sole"], 0.004)

    def test_yaml_parser_parity_with_yq(self):
        yq = shutil.which("yq")
        if not yq:
            self.skipTest("yq not installed")
        yaml_files = sorted((STUDIO / "cast" / "specs").glob("*.yaml"))
        self.assertEqual(len(yaml_files), 8)
        for path in yaml_files:
            parsed = batch_sync.load_yaml(path)
            expected = json.loads(subprocess.check_output([yq, "-o=json", ".", str(path)], text=True))
            self.assertEqual(parsed, expected, f"YAML parity mismatch for {path.name}")

    def test_kiln_character_schema_accepts_all_specs_when_template_supported(self):
        kiln = shutil.which("kiln")
        if not kiln:
            self.skipTest("kiln not installed")
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            for role in batch_sync.CANONICAL_ROLES:
                src = STUDIO / "cast" / "specs" / f"{role}.character.yaml"
                # Track A adds `anime-chibi`; swap temporarily to `anime-female` to verify every other schema field.
                patched = src.read_text(encoding="utf-8").replace("template: anime-chibi", "template: anime-female")
                tmp_spec = root / f"{role}.character.yaml"
                tmp_spec.write_text(patched, encoding="utf-8")
                proc = subprocess.run(
                    [kiln, "character", "-dry-run", "-o", str(root / "out" / role), str(tmp_spec)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(proc.returncode, 0, f"kiln schema check failed for {role}: {proc.stderr}")

    def test_validate_specs_catches_height_mismatch(self):
        with tempfile.TemporaryDirectory() as td:
            fake_studio = Path(td) / "studio"
            shutil.copytree(STUDIO / "cast" / "specs", fake_studio / "cast" / "specs")
            shutil.copytree(STUDIO / "models" / "rig", fake_studio / "models" / "rig")
            shutil.copyfile(STUDIO / "sources.json", fake_studio / "sources.json")
            mira_spec = fake_studio / "cast" / "specs" / "mira.character.yaml"
            mira_spec.write_text(mira_spec.read_text().replace("height: 1.889", "height: 1.65"), encoding="utf-8")
            res = batch_sync.validate_specs(fake_studio)
            self.assertFalse(res["ok"])
            self.assertTrue(any("mira.character.yaml: height" in e for e in res["errors"]))

    def test_promote_generated_cast_updates_manifest_hashes(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            fake_studio = root / "studio"
            (fake_studio / "cast").mkdir(parents=True)
            manifest = {
                "version": 1,
                "cast": {"mira": {"file": "01-Tide.glb", "bytes": 0, "sha256": "old"}},
                "props": {},
                "artwork": {},
            }
            (fake_studio / "sources.json").write_text(json.dumps(manifest), encoding="utf-8")
            work = root / "work"
            exp = work / "mira" / "export"
            exp.mkdir(parents=True)
            payload = b"glTF-new-mira-payload"
            (exp / "mira.glb").write_bytes(payload)

            promoted = batch_sync.promote_generated_cast(work, ["mira"], fake_studio, dry_run=False)
            self.assertEqual(len(promoted), 1)
            self.assertEqual((fake_studio / "cast" / "01-Tide.glb").read_bytes(), payload)
            updated = json.loads((fake_studio / "sources.json").read_text(encoding="utf-8"))
            self.assertEqual(updated["cast"]["mira"]["bytes"], len(payload))
            self.assertEqual(updated["cast"]["mira"]["sha256"], hashlib.sha256(payload).hexdigest())

    def test_sync_runtime_copies_exports_and_preserves_go_files(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            staging = root / "staging"
            runtime = root / "runtime"

            # Populate minimal staged runtime exports matching rebuild.py:export_runtime().
            staged_files = {
                "motion/art/ceo.png": b"png-ceo",
                "motion/art/harbor.jpg": b"jpg-harbor",
                "studio/office.scene.yaml": b"version: 4\n",
                "studio/models/ceo.glb": b"glb-ceo",
                "studio/models/mira.glb": b"glb-mira",
                "studio/models/office.layout.json": b"{}",
                "studio/models/props/yldm-horizontal-reverse.svg": b"<svg/>",
                "studio/sources.json": b"should-not-copy",
            }
            for rel, data in staged_files.items():
                p = staging / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)

            # Populate Go module files in target runtime/.
            go_files = {
                "go.mod": b"module github.com/yldm-ai/kaji-assets/runtime\n",
                "motion/files.go": b"package motion\n",
                "studio/files.go": b"package studio\n",
                "studio/files_test.go": b"package studio_test\n",
            }
            for rel, data in go_files.items():
                p = runtime / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)

            result = batch_sync.sync_runtime(staging, runtime, dry_run=False)
            self.assertEqual(result["copied"], 7)
            self.assertFalse((runtime / "studio" / "sources.json").exists())
            self.assertEqual((runtime / "studio" / "models" / "ceo.glb").read_bytes(), b"glb-ceo")
            for rel, data in go_files.items():
                self.assertEqual((runtime / rel).read_bytes(), data)
            self.assertEqual(sorted(result["preservedGoFiles"]), sorted(go_files))

            # Missing required file must fail fast.
            (staging / "studio" / "models" / "ceo.glb").unlink()
            with self.assertRaises(FileNotFoundError):
                batch_sync.sync_runtime(staging, runtime, dry_run=False)

    def test_cli_dry_run_full_pipeline(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = batch_sync.main(
                ["--generate", "--promote", "--rebuild", "--audit", "--sync-runtime", "--dry-run", "--json"]
            )
        self.assertEqual(rc, 0)
        payload = json.loads(buf.getvalue())
        self.assertTrue(payload["validation"]["ok"])
        gen_steps = [s for s in payload["steps"] if s["step"] == "generate"]
        self.assertEqual([s["role"] for s in gen_steps], list(batch_sync.CANONICAL_ROLES))


if __name__ == "__main__":
    unittest.main()
