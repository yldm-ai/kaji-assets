#!/usr/bin/env python3
"""Audit Studio cast and prop GLB assets against studio/SPEC.md.

Zero external dependencies (stdlib only): parses GLB JSON/BIN chunks and embedded PNG/JPEG/WebP
headers directly so it runs in under a second without Blender or Kiln.

Usage:
  python3 studio/audit_spec.py              # human-readable report (exit 0 on warnings, 1 on errors)
  python3 studio/audit_spec.py --strict     # exit 1 on any warning or error (CI / new-asset gate)
  python3 studio/audit_spec.py --json       # emit machine-readable JSON report
  python3 studio/audit_spec.py path/to.glb  # audit specific GLB file(s)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "models"))
import cast_bones  # noqa: E402

GLB_MAGIC = 0x46546C67
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942

# Budgets from studio/SPEC.md
CAST_MAX_TRIS = 125_000
CAST_TARGET_TRIS = 60_000
CAST_MAX_TEX = 4096
PROP_MAX_TRIS = 50_000
PROP_MAX_TEX = 4096
GROUND_TOLERANCE = 0.02


def parse_glb(data: bytes) -> tuple[dict, bytes]:
    if len(data) < 20:
        raise ValueError("file too short to be a valid GLB")
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != 2:
        raise ValueError(f"unsupported GLB header (magic={magic:#x}, version={version})")
    if length > len(data):
        raise ValueError(f"truncated GLB: header declares {length} bytes, file has {len(data)}")
    pos = 12
    doc = None
    blob = b""
    while pos + 8 <= length:
        clen, ctype = struct.unpack_from("<II", data, pos)
        pos += 8
        chunk = data[pos : pos + clen]
        pos += clen
        if ctype == JSON_CHUNK and doc is None:
            doc = json.loads(chunk.decode("utf-8"))
        elif ctype == BIN_CHUNK and not blob:
            blob = chunk
    if doc is None:
        raise ValueError("GLB missing JSON chunk")
    return doc, blob


def image_dimensions(raw: bytes) -> tuple[int, int] | None:
    """Read (width, height) from PNG, JPEG, or WebP headers without external imaging libraries."""
    if len(raw) >= 24 and raw[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack_from(">II", raw, 16)
        return w, h
    if len(raw) >= 30 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        chunk = raw[12:16]
        if chunk == b"VP8X" and len(raw) >= 30:
            w = 1 + int.from_bytes(raw[24:27], "little")
            h = 1 + int.from_bytes(raw[27:30], "little")
            return w, h
        if chunk == b"VP8 " and len(raw) >= 30:
            w, h = struct.unpack_from("<HH", raw, 26)
            return w & 0x3FFF, h & 0x3FFF
        if chunk == b"VP8L" and len(raw) >= 25:
            bits = struct.unpack_from("<I", raw, 21)[0]
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if len(raw) >= 4 and raw[:2] == b"\xff\xd8":
        i = 2
        while i + 4 <= len(raw):
            if raw[i] != 0xFF:
                break
            while i < len(raw) and raw[i] == 0xFF:
                i += 1
            if i >= len(raw):
                break
            marker = raw[i]
            i += 1
            if marker in (0xD8, 0xD9, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            if i + 2 > len(raw):
                break
            seg_len = struct.unpack_from(">H", raw, i)[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                if i + 7 <= len(raw):
                    h, w = struct.unpack_from(">HH", raw, i + 3)
                    return w, h
                break
            i += seg_len
    return None


def _image_bytes(doc: dict, blob: bytes, img_index: int) -> bytes:
    images = doc.get("images") or []
    if img_index < 0 or img_index >= len(images):
        return b""
    bv_idx = images[img_index].get("bufferView")
    if bv_idx is None:
        return b""
    bv = doc["bufferViews"][bv_idx]
    off = bv.get("byteOffset", 0)
    return blob[off : off + bv["byteLength"]]


def _texture_source(doc: dict, tex_ref: dict | None) -> int | None:
    if not isinstance(tex_ref, dict) or "index" not in tex_ref:
        return None
    textures = doc.get("textures") or []
    idx = tex_ref["index"]
    if 0 <= idx < len(textures):
        return textures[idx].get("source")
    return None


def _compute_bounds_y(doc: dict) -> tuple[float | None, float | None]:
    lo_y, hi_y = math.inf, -math.inf
    accessors = doc.get("accessors") or []
    for mesh in doc.get("meshes") or []:
        for prim in mesh.get("primitives") or []:
            pos_idx = (prim.get("attributes") or {}).get("POSITION")
            if pos_idx is None or pos_idx >= len(accessors):
                continue
            acc = accessors[pos_idx]
            mn, mx = acc.get("min"), acc.get("max")
            if isinstance(mn, list) and len(mn) >= 2 and isinstance(mx, list) and len(mx) >= 2:
                lo_y = min(lo_y, float(mn[1]))
                hi_y = max(hi_y, float(mx[1]))
    if math.isinf(lo_y):
        return None, None
    return lo_y, hi_y


def audit_glb(path: Path, category: str) -> dict:
    """Audit one GLB file against studio/SPEC.md for category ('cast' or 'props')."""
    raw = path.read_bytes()
    doc, blob = parse_glb(raw)

    errors: list[dict] = []
    warnings: list[dict] = []

    def add(severity: str, code: str, message: str) -> None:
        bucket = errors if severity == "error" else warnings
        bucket.append({"severity": severity, "code": code, "message": message})

    accessors = doc.get("accessors") or []
    meshes = doc.get("meshes") or []
    materials = doc.get("materials") or []
    nodes = doc.get("nodes") or []
    skins = doc.get("skins") or []
    images = doc.get("images") or []

    tris = 0
    has_uv = False
    has_tangents = False
    morph_targets = 0
    for mesh in meshes:
        for prim in mesh.get("primitives") or []:
            attrs = prim.get("attributes") or {}
            if "TEXCOORD_0" in attrs:
                has_uv = True
            if "TANGENT" in attrs:
                has_tangents = True
            morph_targets = max(morph_targets, len(prim.get("targets") or []))
            if "indices" in prim:
                tris += accessors[prim["indices"]]["count"] // 3
            elif "POSITION" in attrs:
                tris += accessors[attrs["POSITION"]]["count"] // 3

    if tris == 0:
        add("error", "empty-mesh", "model has zero triangles")
    if not has_uv:
        add("error", "missing-uv", "model has no TEXCOORD_0 UV coordinates")

    max_tris = CAST_MAX_TRIS if category == "cast" else PROP_MAX_TRIS
    max_tex = CAST_MAX_TEX if category == "cast" else PROP_MAX_TEX
    if tris > max_tris:
        add("error", "budget-tris", f"triangle count {tris} exceeds {category} max budget {max_tris}")
    elif category == "cast" and tris > CAST_TARGET_TRIS:
        add("warning", "cast-over-target-tris", f"triangle count {tris} exceeds recommended target {CAST_TARGET_TRIS} (legacy showcase sculpture)")

    # Check texture resolutions and compute image digests for duplicate detection.
    img_digests: dict[int, str] = {}
    max_img_dim = 0
    for idx in range(len(images)):
        ib = _image_bytes(doc, blob, idx)
        if not ib:
            continue
        img_digests[idx] = hashlib.sha256(ib).hexdigest()
        dims = image_dimensions(ib)
        if dims:
            dim = max(dims)
            max_img_dim = max(max_img_dim, dim)
            if dim > max_tex:
                add("error", "budget-texture", f"image[{idx}] is {dims[0]}x{dims[1]}, exceeding max {max_tex}px")

    # Material checks: duplicate albedo-emissive, PBR maps, dropped extensions.
    has_normal_map = False
    has_orm_map = False
    has_face_mat = False
    for mi, mat in enumerate(materials):
        mname = mat.get("name") or f"material[{mi}]"
        if "face" in mname.lower():
            has_face_mat = True
        pbr = mat.get("pbrMetallicRoughness") or {}
        base_src = _texture_source(doc, pbr.get("baseColorTexture"))
        emis_src = _texture_source(doc, mat.get("emissiveTexture"))
        emis_fac = mat.get("emissiveFactor") or [0, 0, 0]
        if mat.get("normalTexture") is not None:
            has_normal_map = True
        if pbr.get("metallicRoughnessTexture") is not None:
            has_orm_map = True

        if (
            base_src is not None
            and emis_src is not None
            and max(float(c) for c in emis_fac) > 0.1
            and (base_src == emis_src or (base_src in img_digests and img_digests[base_src] == img_digests.get(emis_src)))
        ):
            add(
                "warning",
                "pbr-duplicate-emissive",
                f"material {mname!r} duplicates baseColorTexture into emissiveTexture (emissiveFactor={emis_fac}), blowing out highlights",
            )

        exts = mat.get("extensions") or {}
        if "KHR_materials_specular" in exts:
            add("warning", "dropped-extension", f"material {mname!r} uses KHR_materials_specular (dropped by Kiln export)")

    if category == "props":
        if not has_normal_map:
            add("error", "prop-missing-normal", "prop material missing normalTexture required by props_ai.py")
        if not has_orm_map:
            add("error", "prop-missing-orm", "prop material missing metallicRoughnessTexture (ORM) required by props_ai.py")
        if has_normal_map and not has_tangents:
            add("warning", "missing-tangents", "normal-mapped prop mesh lacks explicit TANGENT attribute")

    # Grounding check on raw mesh bounds (advisory when node transforms exist).
    min_y, max_y = _compute_bounds_y(doc)
    if min_y is not None and abs(min_y) > GROUND_TOLERANCE and not skins:
        add("warning", "not-grounded", f"raw mesh minY={min_y:.4f}m deviates from floor y=0")

    # Cast character production readiness checks (A-Pose / rig / parted face / BlendShapes).
    rig_kind = "none"
    joint_count = 0
    if category == "cast":
        joint_names: list[str] = []
        for sk in skins:
            for j in sk.get("joints") or []:
                if 0 <= j < len(nodes):
                    joint_names.append(nodes[j].get("name") or "")
        joint_count = len(joint_names)
        is_std, rig_kind = cast_bones.is_standard_humanoid_skeleton(joint_names)
        if not skins:
            add("warning", "cast-unrigged-sculpture", "character has no skeleton (legacy static sculpture; new characters must ship A-Pose rigged)")
        elif not is_std:
            add("warning", "cast-nonstandard-rig", f"character skeleton ({joint_count} joints) matches neither CAST_JOINTS nor VRM 1.0 humanoid")
        if not has_face_mat:
            add("warning", "cast-no-face-material", "character lacks a dedicated 'face' material slot for crisp facial UVs and unlit shading")
        if morph_targets == 0:
            add("warning", "cast-no-expressions", "character has no facial morph targets / VRM BlendShapes")
        if not has_normal_map and not has_orm_map:
            add("warning", "cast-albedo-only", "character has only baseColorTexture (no normalTexture or metallicRoughnessTexture)")

    return {
        "file": str(path),
        "category": category,
        "bytes": len(raw),
        "triangles": tris,
        "meshes": len(meshes),
        "materials": len(materials),
        "images": len(images),
        "maxTexture": max_img_dim,
        "skins": len(skins),
        "joints": joint_count,
        "rigKind": rig_kind,
        "morphTargets": morph_targets,
        "minY": round(min_y, 4) if min_y is not None else None,
        "maxY": round(max_y, 4) if max_y is not None else None,
        "errors": errors,
        "warnings": warnings,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Audit Kaji Studio GLB assets against studio/SPEC.md")
    ap.add_argument("files", nargs="*", help="Specific GLB file(s) to audit (defaults to all cast & props in sources.json)")
    ap.add_argument("--category", choices=("cast", "props"), help="Override category when auditing explicit file arguments")
    ap.add_argument("--json", action="store_true", help="Emit JSON report")
    ap.add_argument("--strict", action="store_true", help="Exit 1 on warnings as well as errors")
    args = ap.parse_args(argv)

    targets: list[tuple[Path, str]] = []
    if args.files:
        for f in args.files:
            p = Path(f)
            cat = args.category or ("cast" if "cast" in p.parts else "props")
            targets.append((p, cat))
    else:
        manifest = json.loads((ROOT / "sources.json").read_text())
        for cat in ("cast", "props"):
            for spec in manifest[cat].values():
                targets.append((ROOT / cat / spec["file"], cat))

    reports = [audit_glb(p, cat) for p, cat in targets]
    total_err = sum(len(r["errors"]) for r in reports)
    total_warn = sum(len(r["warnings"]) for r in reports)

    if args.json:
        print(json.dumps({"ok": total_err == 0 and (not args.strict or total_warn == 0), "errors": total_err, "warnings": total_warn, "assets": reports}, indent=2))
    else:
        for r in reports:
            rel = Path(r["file"]).name
            status = "FAIL" if r["errors"] else ("WARN" if r["warnings"] else "PASS")
            print(f"[{status}] {r['category']:5s} {rel:18s} tris={r['triangles']:>6d} tex={r['maxTexture']:>4d}px rig={r['rigKind']:<12s} err={len(r['errors'])} warn={len(r['warnings'])}")
            for e in r["errors"]:
                print(f"       ERROR {e['code']}: {e['message']}")
            for w in r["warnings"]:
                print(f"       WARN  {w['code']}: {w['message']}")
        print(f"\nAudited {len(reports)} asset(s): {total_err} error(s), {total_warn} warning(s)")

    if total_err > 0 or (args.strict and total_warn > 0):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
