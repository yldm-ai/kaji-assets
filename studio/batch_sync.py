#!/usr/bin/env python3
"""Validate Kaji Studio character specs and orchestrate batch Kiln -> rebuild -> audit -> runtime sync.

Zero external Python dependencies (stdlib only): parses YAML specs and AST-inspects
studio/models/rig/<role>.py without requiring Blender, numpy, or PyYAML.

Usage:
  python3 studio/batch_sync.py                                     # validate all 7 specs + kaji-remap.yaml
  python3 studio/batch_sync.py --generate --dry-run                # preview kiln character batch plan
  python3 studio/batch_sync.py --generate --promote --rebuild --audit --sync-runtime
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

STUDIO = Path(__file__).resolve().parent
ROOT = STUDIO.parent
SPECS_DIR = STUDIO / "cast" / "specs"
REMAP_PATH = SPECS_DIR / "kaji-remap.yaml"
RIG_DIR = STUDIO / "models" / "rig"
SOURCES_PATH = STUDIO / "sources.json"
RUNTIME_DIR = ROOT / "runtime"

sys.path.insert(0, str(STUDIO))
sys.path.insert(0, str(STUDIO / "models"))
import audit_spec  # noqa: E402
import cast_bones  # noqa: E402

CANONICAL_ROLES = ("ceo", "mira", "scout", "luna", "maker", "pilot", "ken")

# Top-level fields allowed by `kiln spec character` (strict YAML schema).
KILN_CHARACTER_FIELDS = frozenset(
    {
        "version",
        "name",
        "description",
        "style",
        "height",
        "palette",
        "hair",
        "outfit",
        "props",
        "avoid",
        "views",
        "pose",
        "image",
        "mesh",
        "source",
        "parts",
        "game",
    }
)

RUNTIME_EXPORT_GLOBS = (
    "motion/art/*.png",
    "motion/art/*.jpg",
    "studio/models/*.glb",
    "studio/models/*.layout.json",
)
RUNTIME_EXPORT_FILES = (
    "studio/office.scene.yaml",
    "studio/models/props/yldm-horizontal-reverse.svg",
)
RUNTIME_REQUIRED_FILES = (
    "studio/office.scene.yaml",
    "studio/models/ceo.glb",
    "studio/models/mira.glb",
    "studio/models/office.layout.json",
    "studio/models/props/yldm-horizontal-reverse.svg",
)


def _strip_yaml_comment(line: str) -> str:
    """Strip an unquoted trailing # comment from a single YAML line."""
    in_single = False
    in_double = False
    escaped = False
    for idx, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if in_double and ch == "\\":
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if idx == 0 or line[idx - 1].isspace():
                return line[:idx].rstrip()
    return line.rstrip()


def _split_flow_items(inner: str) -> list[str]:
    items: list[str] = []
    buf: list[str] = []
    in_single = False
    in_double = False
    depth = 0
    for ch in inner:
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif not in_single and not in_double:
            if ch in "[{":
                depth += 1
            elif ch in "]}":
                depth -= 1
            elif ch == "," and depth == 0:
                items.append("".join(buf).strip())
                buf = []
                continue
        buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        items.append(tail)
    return items


def _parse_yaml_scalar(raw: str):
    val = raw.strip()
    if val in ("null", "Null", "NULL", "~", ""):
        return None
    if val in ("true", "True", "TRUE"):
        return True
    if val in ("false", "False", "FALSE"):
        return False
    if val.startswith("[") and val.endswith("]"):
        inner = val[1:-1].strip()
        if not inner:
            return []
        return [_parse_yaml_scalar(item) for item in _split_flow_items(inner)]
    if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
        if val[0] == '"':
            return json.loads(val)
        return val[1:-1].replace("''", "'")
    try:
        if val.startswith(("+", "-")) or val[0].isdigit():
            if any(c in val for c in (".", "e", "E")):
                return float(val)
            return int(val)
    except ValueError:
        pass
    return val


def load_yaml(path: Path) -> dict:
    """Parse structured YAML spec files without PyYAML (supports nested dicts, block/flow lists, scalars)."""
    lines: list[tuple[int, str]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        cleaned = _strip_yaml_comment(raw)
        if not cleaned.strip():
            continue
        indent = len(cleaned) - len(cleaned.lstrip(" "))
        lines.append((indent, cleaned.strip()))

    def parse_block(idx: int, min_indent: int):
        if idx >= len(lines):
            return {}, idx
        first_indent, first_text = lines[idx]
        if first_text.startswith("- ") or first_text == "-":
            arr = []
            while idx < len(lines):
                ind, text = lines[idx]
                if ind < min_indent or not (text.startswith("- ") or text == "-"):
                    break
                if ind != first_indent:
                    break
                rest = text[1:].strip()
                idx += 1
                if not rest:
                    item, idx = parse_block(idx, ind + 1)
                    arr.append(item)
                elif ": " in rest or rest.endswith(":"):
                    k, _, v = rest.partition(":")
                    entry = {k.strip(): _parse_yaml_scalar(v) if v.strip() else None}
                    if idx < len(lines) and lines[idx][0] > ind:
                        extra, idx = parse_block(idx, ind + 1)
                        if isinstance(extra, dict):
                            entry.update(extra)
                    arr.append(entry)
                else:
                    arr.append(_parse_yaml_scalar(rest))
            return arr, idx

        obj: dict = {}
        while idx < len(lines):
            ind, text = lines[idx]
            if ind < min_indent or ind != first_indent:
                break
            if text.startswith("- ") or text == "-":
                break
            if ":" not in text:
                raise ValueError(f"{path}: invalid YAML line {text!r}")
            key_raw, _, val_raw = text.partition(":")
            key = key_raw.strip().strip('"').strip("'")
            val_str = val_raw.strip()
            idx += 1
            if val_str:
                obj[key] = _parse_yaml_scalar(val_str)
            elif idx < len(lines) and lines[idx][0] > ind:
                child, idx = parse_block(idx, ind + 1)
                obj[key] = child
            else:
                obj[key] = None
        return obj, idx

    parsed, _ = parse_block(0, 0)
    if not isinstance(parsed, dict):
        raise ValueError(f"{path}: expected top-level YAML mapping")
    return parsed


def _eval_ast_expr(node: ast.AST, env: dict):
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Name):
        if node.id in env:
            return env[node.id]
        raise KeyError(node.id)
    if isinstance(node, ast.UnaryOp):
        operand = _eval_ast_expr(node.operand, env)
        if isinstance(node.op, ast.USub):
            return -operand
        if isinstance(node.op, ast.UAdd):
            return +operand
        raise ValueError(f"unsupported unary op {type(node.op).__name__}")
    if isinstance(node, ast.BinOp):
        left = _eval_ast_expr(node.left, env)
        right = _eval_ast_expr(node.right, env)
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if isinstance(node.op, ast.Div):
            return left / right
        raise ValueError(f"unsupported binary op {type(node.op).__name__}")
    if isinstance(node, ast.Tuple):
        return tuple(_eval_ast_expr(el, env) for el in node.elts)
    if isinstance(node, ast.List):
        return [_eval_ast_expr(el, env) for el in node.elts]
    if isinstance(node, ast.Dict):
        return {
            _eval_ast_expr(k, env): _eval_ast_expr(v, env)
            for k, v in zip(node.keys, node.values)
            if k is not None
        }
    raise ValueError(f"unsupported AST expression {type(node).__name__}")


def parse_rig_config(path: Path) -> dict:
    """Extract TOP, SOLE, SHOULDER, and JOINTS from studio/models/rig/<role>.py using stdlib AST."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    env: dict = {}
    wanted = {"TOP", "SOLE", "SHOULDER", "JOINTS"}
    for stmt in tree.body:
        if not isinstance(stmt, ast.Assign) or len(stmt.targets) != 1:
            continue
        target = stmt.targets[0]
        names: list[str] = []
        if isinstance(target, ast.Name):
            names = [target.id]
        elif isinstance(target, ast.Tuple) and all(isinstance(el, ast.Name) for el in target.elts):
            names = [el.id for el in target.elts]
        if not any(n in wanted for n in names):
            continue
        try:
            value = _eval_ast_expr(stmt.value, env)
        except (KeyError, ValueError):
            continue
        if isinstance(target, ast.Name):
            env[target.id] = value
        else:
            for name, item in zip(names, value):
                env[name] = item

    for req in ("TOP", "SOLE", "JOINTS"):
        if req not in env:
            raise ValueError(f"{path}: missing {req}")
    joints = env["JOINTS"]
    arm_l_x = abs(float(joints["armL"][0][0]))
    arm_r_x = abs(float(joints["armR"][0][0]))
    if abs(arm_l_x - arm_r_x) > 1e-6:
        raise ValueError(f"{path}: asymmetric shoulder pivots armL={arm_l_x}, armR={arm_r_x}")
    shoulder = float(env.get("SHOULDER", arm_r_x))
    if abs(shoulder - arm_r_x) > 1e-6:
        raise ValueError(f"{path}: SHOULDER={shoulder} disagrees with armR pivot {arm_r_x}")
    return {
        "top": float(env["TOP"]),
        "sole": float(env["SOLE"]),
        "shoulder": round(shoulder, 6),
        "joints": joints,
    }


def validate_specs(studio_dir: Path = STUDIO) -> dict:
    """Validate all 7 character specs and kaji-remap.yaml against rig/*.py, cast_bones.py, and sources.json."""
    errors: list[str] = []
    specs_dir = studio_dir / "cast" / "specs"
    remap_path = specs_dir / "kaji-remap.yaml"
    rig_dir = studio_dir / "models" / "rig"
    sources_path = studio_dir / "sources.json"

    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    source_cast = sources.get("cast") or {}
    expected_roles = set(CANONICAL_ROLES)

    if set(source_cast) != expected_roles:
        errors.append(f"sources.json cast roles {sorted(source_cast)} != canonical {sorted(expected_roles)}")

    rig_files = {p.stem: p for p in rig_dir.glob("*.py") if not p.name.startswith("_")}
    if set(rig_files) != expected_roles:
        errors.append(f"rig configs {sorted(rig_files)} != canonical {sorted(expected_roles)}")

    rigs: dict[str, dict] = {}
    for role in CANONICAL_ROLES:
        if role in rig_files:
            try:
                rigs[role] = parse_rig_config(rig_files[role])
            except Exception as exc:
                errors.append(f"rig/{role}.py parse error: {exc}")

    if not remap_path.is_file():
        errors.append(f"missing remap spec: {remap_path}")
        return {"ok": False, "errors": errors, "roles": {}}

    remap_doc = load_yaml(remap_path)
    if remap_doc.get("version") != 1:
        errors.append(f"kaji-remap.yaml version must be 1, got {remap_doc.get('version')!r}")
    if remap_doc.get("root") != "coat":
        errors.append(f"kaji-remap.yaml root must be 'coat', got {remap_doc.get('root')!r}")

    # Validate 13-joint hierarchy against cast_bones.CAST_JOINTS and every rig/<role>.py.
    remap_joints = remap_doc.get("joints") or {}
    if set(remap_joints) != set(cast_bones.CAST_JOINTS):
        errors.append(
            f"kaji-remap.yaml joints {sorted(remap_joints)} != CAST_JOINTS {sorted(cast_bones.CAST_JOINTS)}"
        )
    for role, rcfg in rigs.items():
        rig_parents = {j: parent for j, (_, parent) in rcfg["joints"].items()}
        if rig_parents != remap_joints:
            errors.append(f"kaji-remap.yaml joint hierarchy disagrees with rig/{role}.py")

    # Validate every VRM 1.0 bone mapping against cast_bones.map_bone_to_kaji().
    bone_map = remap_doc.get("remap") or {}
    if not bone_map:
        errors.append("kaji-remap.yaml has empty remap table")
    for vrm_bone, target_joint in bone_map.items():
        if target_joint not in cast_bones.CAST_JOINT_SET:
            errors.append(f"kaji-remap.yaml maps {vrm_bone!r} to unknown joint {target_joint!r}")
            continue
        expected_joint = cast_bones.map_bone_to_kaji(vrm_bone)
        if target_joint != expected_joint:
            errors.append(
                f"kaji-remap.yaml maps {vrm_bone!r} -> {target_joint!r}, but cast_bones.py maps it to {expected_joint!r}"
            )

    # Validate role roster in kaji-remap.yaml and individual <role>.character.yaml files.
    remap_roles = remap_doc.get("roles") or {}
    if set(remap_roles) != expected_roles:
        errors.append(f"kaji-remap.yaml roles {sorted(remap_roles)} != canonical {sorted(expected_roles)}")

    spec_files = {p.name.removesuffix(".character.yaml"): p for p in specs_dir.glob("*.character.yaml")}
    if set(spec_files) != expected_roles:
        errors.append(f"character specs {sorted(spec_files)} != canonical {sorted(expected_roles)}")

    role_summary: dict[str, dict] = {}
    for role in CANONICAL_ROLES:
        rcfg = rigs.get(role)
        rinfo = remap_roles.get(role) or {}
        spec_path = specs_dir / f"{role}.character.yaml"
        if not spec_path.is_file():
            errors.append(f"missing character spec: {spec_path}")
            continue
        spec = load_yaml(spec_path)

        unknown_keys = set(spec) - KILN_CHARACTER_FIELDS
        if unknown_keys:
            errors.append(f"{spec_path.name}: unsupported kiln character key(s): {sorted(unknown_keys)}")

        if spec.get("version") != 1:
            errors.append(f"{spec_path.name}: version must be 1")
        if spec.get("name") != role:
            errors.append(f"{spec_path.name}: name {spec.get('name')!r} != role {role!r}")
        if spec.get("pose") != "a":
            errors.append(f"{spec_path.name}: pose must be 'a' (neutral A-Pose), got {spec.get('pose')!r}")
        for req_str in ("description", "style", "hair"):
            if not isinstance(spec.get(req_str), str) or not spec[req_str].strip():
                errors.append(f"{spec_path.name}: missing or empty {req_str}")
        if not isinstance(spec.get("palette"), list) or len(spec["palette"]) < 3:
            errors.append(f"{spec_path.name}: palette must list at least 3 colors")
        if not isinstance(spec.get("outfit"), list) or not spec["outfit"]:
            errors.append(f"{spec_path.name}: outfit must be a non-empty list")
        if spec.get("props"):
            errors.append(f"{spec_path.name}: props must be empty (SPEC 2.3 requires empty hands in A-Pose)")

        parts = spec.get("parts") or {}
        body = parts.get("body") or {}
        if body.get("template") != "anime-chibi":
            errors.append(f"{spec_path.name}: parts.body.template must be 'anime-chibi', got {body.get('template')!r}")
        if not isinstance(parts.get("face"), dict):
            errors.append(f"{spec_path.name}: parts.face must be configured for dedicated face UVs/expressions")

        game = spec.get("game") or {}
        if game.get("rig") is not True:
            errors.append(f"{spec_path.name}: game.rig must be true")
        tris = game.get("tris")
        if not isinstance(tris, int) or tris <= 0 or tris > audit_spec.CAST_TARGET_TRIS:
            errors.append(f"{spec_path.name}: game.tris {tris!r} must be in 1..{audit_spec.CAST_TARGET_TRIS}")
        tex = game.get("texture")
        if not isinstance(tex, int) or tex <= 0 or tex > audit_spec.CAST_MAX_TEX:
            errors.append(f"{spec_path.name}: game.texture {tex!r} must be in 1..{audit_spec.CAST_MAX_TEX}")
        exports = set(game.get("export") or [])
        if not {"glb", "vrm"}.issubset(exports):
            errors.append(f"{spec_path.name}: game.export must include 'glb' and 'vrm'")
        if not isinstance(game.get("authors"), list) or not game["authors"]:
            errors.append(f"{spec_path.name}: game.authors must be non-empty for VRM export")
        if parts.get("hair") and "hair" in (game.get("chains") or []):
            errors.append(f"{spec_path.name}: drop 'hair' from game.chains when parts.hair is set")

        if rcfg:
            spec_height = spec.get("height")
            if not isinstance(spec_height, (int, float)) or abs(float(spec_height) - rcfg["top"]) > 1e-4:
                errors.append(
                    f"{spec_path.name}: height {spec_height!r} != rig/{role}.py TOP {rcfg['top']}"
                )
            expected_profile = "broad" if rcfg["shoulder"] >= 0.2 else "slender"
            expected_staff = role != "ceo"
            if rinfo.get("spec") != spec_path.name:
                errors.append(f"kaji-remap.yaml roles.{role}.spec != {spec_path.name!r}")
            if rinfo.get("source_file") != (source_cast.get(role) or {}).get("file"):
                errors.append(
                    f"kaji-remap.yaml roles.{role}.source_file {rinfo.get('source_file')!r} != sources.json"
                )
            if abs(float(rinfo.get("top", -1)) - rcfg["top"]) > 1e-5:
                errors.append(f"kaji-remap.yaml roles.{role}.top != rig/{role}.py TOP {rcfg['top']}")
            if abs(float(rinfo.get("sole", -1)) - rcfg["sole"]) > 1e-5:
                errors.append(f"kaji-remap.yaml roles.{role}.sole != rig/{role}.py SOLE {rcfg['sole']}")
            if abs(float(rinfo.get("shoulder", -1)) - rcfg["shoulder"]) > 1e-5:
                errors.append(
                    f"kaji-remap.yaml roles.{role}.shoulder != rig/{role}.py SHOULDER {rcfg['shoulder']}"
                )
            if rinfo.get("profile") != expected_profile:
                errors.append(f"kaji-remap.yaml roles.{role}.profile != {expected_profile!r}")
            if rinfo.get("has_staff") is not expected_staff:
                errors.append(f"kaji-remap.yaml roles.{role}.has_staff != {expected_staff!r}")

        role_summary[role] = {
            "spec": str(spec_path.relative_to(studio_dir.parent)),
            "source_file": rinfo.get("source_file"),
            "height": spec.get("height"),
            "sole": rcfg["sole"] if rcfg else None,
            "shoulder": rcfg["shoulder"] if rcfg else None,
            "profile": rinfo.get("profile"),
            "template": body.get("template"),
            "tris": tris,
        }

    return {"ok": not errors, "errors": errors, "roles": role_summary}


def build_kiln_command(
    spec_path: Path,
    out_dir: Path,
    kiln_bin: str = "kiln",
    kiln_dry_run: bool = False,
    extra_args: list[str] | None = None,
) -> list[str]:
    cmd = [kiln_bin, "character"]
    if kiln_dry_run:
        cmd.append("-dry-run")
    cmd.extend(["-o", str(out_dir)])
    if extra_args:
        cmd.extend(extra_args)
    cmd.append(str(spec_path))
    return cmd


def promote_generated_cast(
    work_dir: Path,
    roles: list[str],
    studio_dir: Path = STUDIO,
    dry_run: bool = False,
) -> list[dict]:
    """Copy generated export/<role>.glb into studio/cast/<source_file> and refresh studio/sources.json."""
    sources_path = studio_dir / "sources.json"
    manifest = json.loads(sources_path.read_text(encoding="utf-8"))
    promoted: list[dict] = []
    for role in roles:
        rec = manifest["cast"][role]
        src = work_dir / role / "export" / f"{role}.glb"
        dst = studio_dir / "cast" / rec["file"]
        if not src.is_file():
            if dry_run:
                promoted.append({"role": role, "src": str(src), "dst": str(dst), "dryRun": True})
                continue
            raise FileNotFoundError(f"missing generated cast GLB: {src}")
        data = src.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        promoted.append(
            {
                "role": role,
                "src": str(src),
                "dst": str(dst),
                "bytes": len(data),
                "sha256": digest,
            }
        )
        if not dry_run:
            shutil.copyfile(src, dst)
            rec["bytes"] = len(data)
            rec["sha256"] = digest
    if not dry_run and promoted:
        sources_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return promoted


def collect_runtime_exports(staging_dir: Path) -> list[Path]:
    """Return sorted relative paths of all files rebuild.py exports for the runtime Go module."""
    found: set[Path] = set()
    for pattern in RUNTIME_EXPORT_GLOBS:
        for p in staging_dir.glob(pattern):
            if p.is_file():
                found.add(p.relative_to(staging_dir))
    for rel in RUNTIME_EXPORT_FILES:
        p = staging_dir / rel
        if p.is_file():
            found.add(Path(rel))
    return sorted(found)


def sync_runtime(
    staging_dir: Path,
    runtime_dir: Path = RUNTIME_DIR,
    dry_run: bool = False,
) -> dict:
    """Sync rebuilt Studio outputs into runtime/ without touching Go module or embed source files."""
    missing = [rel for rel in RUNTIME_REQUIRED_FILES if not (staging_dir / rel).is_file()]
    if missing:
        raise FileNotFoundError(
            f"staging directory {staging_dir} missing required runtime file(s): {', '.join(missing)}"
        )
    exports = collect_runtime_exports(staging_dir)
    for rel in exports:
        src = staging_dir / rel
        dst = runtime_dir / rel
        if not dry_run:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
    preserved_go = sorted(
        str(p.relative_to(runtime_dir))
        for p in runtime_dir.rglob("*")
        if p.is_file() and p.suffix in (".go", ".mod")
    )
    return {
        "copied": len(exports),
        "files": [str(rel) for rel in exports],
        "preservedGoFiles": preserved_go,
        "dryRun": dry_run,
    }


def _run_cmd(cmd: list[str], cwd: Path, dry_run: bool, env: dict | None = None, quiet: bool = False) -> None:
    label = " ".join(cmd)
    if dry_run:
        if not quiet:
            print(f"[dry-run] (cwd={cwd}) {label}", flush=True)
        return
    if not quiet:
        print(f"+ {label}", flush=True)
    subprocess.run(cmd, cwd=cwd, env=env, check=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Validate Kaji Studio character specs and run batch Kiln -> rebuild -> audit -> runtime sync."
    )
    ap.add_argument(
        "--roles",
        help="Comma-separated cast roles for --generate/--promote (default: all 7 canonical roles)",
    )
    ap.add_argument("--generate", action="store_true", help="Batch-invoke `kiln character` for selected roles")
    ap.add_argument("--kiln-bin", default="kiln", help="Kiln binary path (default: kiln)")
    ap.add_argument("--kiln-dry-run", action="store_true", help="Pass -dry-run to `kiln character`")
    ap.add_argument(
        "--work-dir",
        type=Path,
        default=ROOT / "build" / "kiln-cast",
        help="Output directory for `kiln character` runs (default: build/kiln-cast)",
    )
    ap.add_argument(
        "--promote",
        action="store_true",
        help="Copy generated export/<role>.glb into studio/cast/ and refresh studio/sources.json",
    )
    ap.add_argument(
        "--rebuild",
        action="store_true",
        help="Run studio/rebuild.py into --staging-dir",
    )
    ap.add_argument(
        "--staging-dir",
        type=Path,
        default=ROOT / "build" / "runtime-staging",
        help="Staging output directory for studio/rebuild.py (default: build/runtime-staging)",
    )
    ap.add_argument("--audit", action="store_true", help="Run studio/audit_spec.py on sources (and staged GLBs)")
    ap.add_argument("--strict", action="store_true", help="Fail --audit on warnings as well as errors")
    ap.add_argument(
        "--sync-runtime",
        action="store_true",
        help="Sync rebuilt assets from --staging-dir into runtime/ (preserving Go files)",
    )
    ap.add_argument(
        "--skip-go-test",
        action="store_true",
        help="Skip `GOWORK=off go test ./...` in runtime/ after --sync-runtime",
    )
    ap.add_argument("--dry-run", action="store_true", help="Print actions without mutating files or running tools")
    ap.add_argument("--json", action="store_true", help="Print JSON validation/execution summary")
    args = ap.parse_args(argv)

    if args.roles:
        roles = [r.strip() for r in args.roles.split(",") if r.strip()]
        unknown = [r for r in roles if r not in CANONICAL_ROLES]
        if unknown:
            ap.error(f"unknown role(s): {', '.join(unknown)}; expected subset of {', '.join(CANONICAL_ROLES)}")
    else:
        roles = list(CANONICAL_ROLES)

    validation = validate_specs(STUDIO)
    if not validation["ok"]:
        if args.json:
            print(json.dumps(validation, indent=2))
        else:
            for err in validation["errors"]:
                print(f"ERROR: {err}", file=sys.stderr)
        return 1

    report: dict = {"validation": validation, "steps": []}
    if not args.json:
        print(f"Validated {len(validation['roles'])} Kaji cast specs and kaji-remap.yaml", flush=True)

    if args.generate:
        if not args.dry_run and shutil.which(args.kiln_bin) is None and not Path(args.kiln_bin).is_file():
            sys.exit(f"kiln binary not found: {args.kiln_bin}")
        for role in roles:
            spec_path = SPECS_DIR / f"{role}.character.yaml"
            out_dir = args.work_dir / role
            cmd = build_kiln_command(spec_path, out_dir, args.kiln_bin, args.kiln_dry_run)
            _run_cmd(cmd, cwd=ROOT, dry_run=args.dry_run, quiet=args.json)
            report["steps"].append({"step": "generate", "role": role, "cmd": cmd})

    if args.promote:
        promoted = promote_generated_cast(args.work_dir, roles, STUDIO, dry_run=args.dry_run)
        report["steps"].append({"step": "promote", "files": promoted})
        if not args.json:
            print(f"Promoted {len(promoted)} generated cast GLB(s) (dry_run={args.dry_run})", flush=True)

    if args.rebuild:
        cmd = [sys.executable, str(STUDIO / "rebuild.py"), "--output", str(args.staging_dir)]
        _run_cmd(cmd, cwd=ROOT, dry_run=args.dry_run, quiet=args.json)
        report["steps"].append({"step": "rebuild", "cmd": cmd})

    if args.audit:
        audit_cmd = [sys.executable, str(STUDIO / "audit_spec.py")]
        if args.strict:
            audit_cmd.append("--strict")
        _run_cmd(audit_cmd, cwd=ROOT, dry_run=args.dry_run, quiet=args.json)
        report["steps"].append({"step": "audit-sources", "cmd": audit_cmd})

    if args.sync_runtime:
        if args.dry_run and not args.staging_dir.exists():
            sync_info = {"copied": 0, "files": [], "dryRun": True, "note": "staging dir not yet built"}
            if not args.json:
                print(f"[dry-run] sync {args.staging_dir} -> {RUNTIME_DIR}", flush=True)
        else:
            sync_info = sync_runtime(args.staging_dir, RUNTIME_DIR, dry_run=args.dry_run)
            if not args.json:
                print(
                    f"Synced {sync_info['copied']} runtime asset(s) to {RUNTIME_DIR} "
                    f"(preserved {len(sync_info['preservedGoFiles'])} Go file(s))",
                    flush=True,
                )
        report["steps"].append({"step": "sync-runtime", "result": sync_info})
        if not args.skip_go_test:
            go_env = {**os.environ, "GOWORK": "off"}
            go_cmd = ["go", "test", "./..."]
            _run_cmd(go_cmd, cwd=RUNTIME_DIR, dry_run=args.dry_run, env=go_env, quiet=args.json)
            report["steps"].append({"step": "runtime-go-test", "cmd": go_cmd})

    if args.json:
        print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
