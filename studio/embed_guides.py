#!/usr/bin/env python3
"""Copy the guide posters of motion/art into the runtime: its artwork, the prints inside the room models and the hashes in sources.json. Geometry stays as it is, so new posters need no Blender build."""

import hashlib
import json
import re
import shutil
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "motion/art"
GUIDES = {p.stem: p for p in sorted(ART.glob("guide-*.jpg"))}


def read_glb(data):
    size = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20 : 20 + size])
    return doc, data[28 + size :]


def write_glb(doc, binary):
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    text += b" " * (-len(text) % 4)
    length = 28 + len(text) + len(binary)
    return b"".join([struct.pack("<4sII", b"glTF", 2, length), struct.pack("<I4s", len(text), b"JSON"), text, struct.pack("<I4s", len(binary), b"BIN\0"), binary])


def embed(data, images):
    """Return the GLB with every image named in images replaced, or None when it holds none of them."""
    doc, binary = read_glb(data)
    new = {i["bufferView"]: images[i["name"]] for i in doc.get("images", []) if i.get("name") in images and "bufferView" in i}
    if not new:
        return None
    out = bytearray()
    for index, view in enumerate(doc["bufferViews"]):
        start = view.get("byteOffset", 0)
        part = new.get(index, binary[start : start + view["byteLength"]])
        out += b"\0" * (-len(out) % 4)
        view["byteOffset"], view["byteLength"] = len(out), len(part)
        out += part
    out += b"\0" * (-len(out) % 4)
    doc["buffers"][0]["byteLength"] = len(out)
    return write_glb(doc, bytes(out))


def main():
    images = {name: path.read_bytes() for name, path in GUIDES.items()}
    manifest = ROOT / "studio/sources.json"
    text = manifest.read_text()
    for name, path in GUIDES.items():
        shutil.copyfile(path, ROOT / "runtime/motion/art" / path.name)
        digest = hashlib.sha256(images[name]).hexdigest()
        text = re.sub(rf'("motion/art/{name}\.jpg": ")[0-9a-f]{{64}}', rf"\g<1>{digest}", text)
    manifest.write_text(text)
    for model in sorted((ROOT / "runtime/studio/models").glob("*.glb")):
        data = embed(model.read_bytes(), images)
        if data:
            model.write_bytes(data)
            print("Updated", model.name)


if __name__ == "__main__":
    main()
