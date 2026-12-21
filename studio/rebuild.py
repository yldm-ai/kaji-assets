"""Build Studio from original artwork and meshes into build/ or --output DIR. Pass --sources-only to verify inputs without Blender and Kiln."""

import argparse
import hashlib
import json
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

LIBRARY = Path(__file__).resolve().parent
ROOT = LIBRARY.parent
MANIFEST = LIBRARY / "sources.json"


def verify_sources():
    manifest = json.loads(MANIFEST.read_text())
    if manifest["version"] != 1:
        sys.exit("Unsupported Studio source manifest version")
    files = {}
    for category in ("cast", "props"):
        for spec in manifest[category].values():
            path = LIBRARY / category / spec["file"]
            if not path.is_file() or path.stat().st_size != spec["bytes"]:
                sys.exit(f"Missing or incomplete Studio source: {path}")
            files[path] = spec["sha256"]
    unknown = set(LIBRARY.glob("*/*.glb")) - files.keys()
    if unknown:
        sys.exit(
            "Unregistered Studio sources: " + ", ".join(sorted(str(p) for p in unknown))
        )
    artwork = manifest["artwork"]
    for relative, digest in artwork.items():
        files[ROOT / relative] = digest
    for path, digest in files.items():
        if (
            not path.is_file()
            or hashlib.sha256(path.read_bytes()).hexdigest() != digest
        ):
            sys.exit(f"Missing or modified Studio source: {path}")
    print(f"Verified {len(files)} Studio sources", flush=True)
    return artwork


def stage(ui, artwork):
    # Generate all models and thumbnails from scratch without reading a previous build.
    for relative in artwork:
        target = ui / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / relative, target)
    shutil.copyfile(MANIFEST, ui / "studio/sources.json")
    shutil.copyfile(LIBRARY / "office.scene.yaml", ui / "studio/office.scene.yaml")
    source = LIBRARY / "models"
    models = ui / "studio/models"
    for pattern in (
        "*.py",
        "layout-edits.json",
        "rig/*.py",
        "props/*.py",
        "props/*.cad.yaml",
        "props/build_props.sh",
    ):
        for src in source.glob(pattern):
            target = models / src.relative_to(source)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)
    return models


def generate(models):
    blender = (
        shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender"
    )
    if not Path(blender).is_file() or not shutil.which("kiln"):
        sys.exit(
            "Blender and Kiln are required. See the tested versions in studio/sources.json."
        )
    batch = [
        blender,
        "--background",
        "--factory-startup",
        "-t",
        "4",
        "--python-exit-code",
        "1",
        "--python",
    ]
    steps = [
        ("cast", [*batch, "chibi.py", "--", LIBRARY / "cast", models]),
        ("floor plans", [sys.executable, "build.py", "--layout"]),
        (
            "world, illustrations and furniture",
            [sys.executable, "build.py", "--furniture", LIBRARY / "props"],
        ),
    ]
    for label, command in steps:
        print(f"Building {label}...", flush=True)
        result = subprocess.run(
            command,
            cwd=models,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            check=False,
        )
        if result.returncode:
            sys.exit(
                "\n".join(result.stdout.splitlines()[-30:])
                or f"Failed to build {label} ({result.returncode})"
            )


def apply_viewer_edits(ui, library=LIBRARY):
    """Apply saved overrides after procedural furniture is generated."""
    edits = json.loads((library / "models/layout-edits.json").read_text())
    placements = library / "models/placements.json"
    if not any(edits[key] for key in ("walls", "rooms", "campus")) and not placements.exists():
        return
    path = ui / "studio/office.scene.yaml"
    scene = json.loads(subprocess.check_output(["yq", "-o=json", ".", str(path)]))
    layers = {layer["name"]: {obj["id"]: obj for obj in layer["objects"]} for layer in scene["layers"]}
    offices = layers["office"]
    for item in edits["campus"]:
        obj = layers["campus"][item["id"]]
        obj.update(x=item["x"], y=item["y"], posZ=item["z"], rotY=item["yaw"], scaleX=item["scale"], scaleY=item["scale"], scaleZ=item["scale"])
    for item in edits["rooms"]:
        if item["level"] == "office":
            offices["room_" + item["id"]].update(x=item["x"], posZ=item["z"])
    if placements.exists():
        grouped = {key: [] for key in offices if key.startswith("room_") or key == "office_floor"}
        for item in json.loads(placements.read_text()):
            key = "office_floor" if item["room"] == "floor" else "room_" + item["room"]
            grouped[key].append({
                "id": item["id"], "model": "models/" + item["model"] + ".glb",
                "x": item["x"], "y": item["y"], "posZ": item["z"], "rotY": item["yaw"],
                "scaleX": item["scale"], "scaleY": item["scale"], "scaleZ": item["scale"],
            })
        for key, props in grouped.items():
            obj = offices[key]
            obj["children"] = props + [child for child in obj.get("children") or [] if not child["id"].startswith("prop_")]
    for wall in edits["walls"]:
        obj = offices["room_" + wall["room"]]
        obj["children"] = (obj.get("children") or []) + [{"id": wall["id"], "model": "models/" + wall["id"] + ".glb", "x": wall["x"], "posZ": wall["z"], "rotY": -math.radians(wall.get("angle", 90 if wall["axis"] == "z" else 0))}]
    path.write_text(json.dumps(scene, indent=2) + "\n")


def export_runtime(ui, output, library=LIBRARY):
    # Kaji embeds the portrait sheets, gallery prints and logo directly. Blossoms are only inputs to Blender.
    files = [
        *ui.glob("motion/art/*.png"),
        *ui.glob("motion/art/*.jpg"),
        *ui.glob("studio/models/*.glb"),
        *ui.glob("studio/models/*.layout.json"),
        ui / "studio/office.scene.yaml",
        ui / "studio/models/props/yldm-horizontal-reverse.svg",
    ]
    for source in files:
        target = output / source.relative_to(ui)
        target.parent.mkdir(parents=True, exist_ok=True)
        override = library / "overrides" / source.relative_to(ui)
        if source.suffix in (".glb", ".png", ".jpg") and override.is_file():
            source = override
        shutil.copyfile(source, target)
    models = sum(p.suffix == ".glb" for p in files)
    print(
        f"Exported {models} models and {len(files) - models} related files to {output}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources-only", action="store_true")
    parser.add_argument("--preview-base", type=Path, help="Reuse the shipped cast and props for local floor previews")
    parser.add_argument("--output", type=Path, default=ROOT / "build")
    args = parser.parse_args()
    artwork = verify_sources()
    if args.sources_only:
        return
    if (
        args.output.resolve() in (ROOT, LIBRARY)
        or (args.output / "studio/sources.json").exists()
    ):
        sys.exit("Choose an output directory separate from the source library.")
    with tempfile.TemporaryDirectory(prefix="kaji-studio-") as folder:
        ui = Path(folder)
        models = stage(ui, artwork)
        if args.preview_base:
            runtime = args.preview_base
            shutil.copytree(runtime / "motion/art", ui / "motion/art", dirs_exist_ok=True)
            shutil.copytree(runtime / "studio/models", models, dirs_exist_ok=True)
            for stale in models.glob("wall_*.glb"):
                stale.unlink()
            for option in ("--layout", "--office"):
                subprocess.run([sys.executable, "build.py", option], cwd=models, check=True)
        else:
            generate(models)
        apply_viewer_edits(ui)
        export_runtime(ui, args.output)


if __name__ == "__main__":
    main()
