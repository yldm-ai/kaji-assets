import { studioCode } from "./pairing.ts";
import { loadImage, paint, encodeRaster, type RasterOp } from "./editor/raster.ts";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import { embeddedGlb } from "./embeddedGlb.ts";
import { assetUrl } from "./api.ts";
import { pack, unpack, safePath, maxFileBytes, maxArchiveBytes } from "./archive.ts";
import { draftKey, officeDraft, layoutDraft, savedDraft } from "./drafts.ts";
import { validateText } from "./editor/validate.ts";
import { validLayout, type Layout } from "./editor/layout.ts";
import { validOffice, type Furniture, exportOffice } from "./editor/office.ts";
import { validModel, writeModel, type ModelEdit } from "./editor/model.ts";
const encode = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n",
  );
export function decodeData(data: string) {
  if (!data.length || data.length > 90000000) throw new Error("Invalid file size");
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
async function imported(path: string, bytes: Uint8Array) {
  if (!safePath(path) || bytes.length > maxFileBytes || !bytes.length)
    throw new Error("Invalid file");
  const suffix = path.split(".").pop()!.toLowerCase();
  const name = path.split("/").pop()!;
  const data = bytes.slice();
  let type = "text/plain",
    glb: AssetEntry["glb"];
  let kind: AssetEntry["kind"] = "text";
  if (suffix === "glb") {
    glb = embeddedGlb(data);
    kind = "glb";
    type = "model/gltf-binary";
  } else if (["png", "jpeg", "jpg", "webp", "svg"].includes(suffix)) {
    kind = "image";
    type = "image/" + (suffix === "jpg" ? "jpeg" : suffix === "svg" ? "svg+xml" : suffix);
    const url = URL.createObjectURL(new Blob([data], { type }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
  } else if (["yaml", "yml", "json", "txt", "md"].includes(suffix)) {
    const error = validateText(name, new TextDecoder("utf-8", { fatal: true }).decode(data));
    if (error) throw new Error("Invalid document: " + name);
  } else throw new Error("Unsupported file: " + name);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const id = path.startsWith("imports/") ? path : "imports/" + path;
  const entry: AssetEntry = {
    id,
    relativePath: id,
    name,
    kind,
    category: kind === "glb" ? "props" : kind === "image" ? "art" : "documents",
    bytes: bytes.length,
    modifiedAt: new Date().toISOString(),
    contentHash: hash,
    glb,
  };
  return { entry, blob: new Blob([data], { type }) };
}
export async function readImports(files: File[]) {
  const results = [];
  const paths = new Set<string>();
  let total = 0;
  for (const file of files) {
    if (file.size > maxArchiveBytes) throw new Error("File too large");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = file.name.toLowerCase().endsWith(".zip")
      ? unpack(bytes)
      : { [file.name]: bytes };
    for (const [name, body] of Object.entries(entries)) {
      if (
        paths.has(name.replace(/^imports\//, "")) ||
        (total += body.length) > maxArchiveBytes ||
        paths.size >= 1000
      )
        throw new Error("Duplicate or oversized import");
      paths.add(name.replace(/^imports\//, ""));
      results.push(await imported(name, body));
    }
  }
  if (!results.length) throw new Error("Empty import");
  return results;
}
export async function assetBytes(asset: AssetEntry, edited: boolean, signal?: AbortSignal) {
  const draft = edited ? savedDraft(draftKey(asset)) : undefined;
  if (asset.kind === "image" && draft !== undefined) {
    const canvas = paint(await loadImage(asset), draft as RasterOp[]);
    return new Uint8Array(await (await encodeRaster(asset, canvas)).arrayBuffer());
  }
  if (asset.kind === "text" && typeof draft === "string") {
    if (validateText(asset.relativePath, draft)) throw new Error("Invalid draft: " + asset.id);
    return encode(draft);
  }
  const response = await fetch(assetUrl(asset), { signal });
  if (!response.ok) throw new Error("Download failed: " + asset.id);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (asset.kind === "glb" && draft !== undefined) {
    if (!validModel(draft as ModelEdit)) throw new Error("Invalid model draft");
    return writeModel(bytes, draft as ModelEdit);
  }
  return bytes;
}
async function bundle(
  assets: AssetEntry[],
  edited: boolean,
  scenes: boolean,
  signal?: AbortSignal,
  replace?: string,
) {
  if (replace && (assets.length !== 1 || scenes)) throw new Error("Choose one replacement");
  const files = new Map<string, () => Promise<Uint8Array>>();
  for (const asset of assets)
    files.set(replace ?? asset.relativePath, () => assetBytes(asset, edited, signal));
  if (scenes) {
    const office = savedDraft(officeDraft) as Furniture[] | undefined;
    const layout = savedDraft(layoutDraft) as Layout | undefined;
    if (office !== undefined) {
      if (!validOffice(office)) throw new Error("Invalid furniture draft");
      files.set("studio/models/placements.json", async () => encode(office));
      if (!files.has("runtime/studio/office.scene.yaml"))
        files.set("runtime/studio/office.scene.yaml", async () => encode(exportOffice(office)));
    }
    if (layout !== undefined) {
      if (!validLayout(layout)) throw new Error("Invalid layout");
      files.set("studio/models/layout-edits.json", async () => encode(layout));
    }
  }
  const blob = await pack(files, signal);
  signal?.throwIfAborted();
  return { blob, files };
}
export async function exportAssets(
  assets: AssetEntry[],
  edited: boolean,
  scenes: boolean,
  signal?: AbortSignal,
) {
  const { blob, files } = await bundle(assets, edited, scenes, signal);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "kaji-assets.zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { downloadRequested: true, files: [...files.keys()], bytes: blob.size };
}

export async function syncStudio(
  action: "check" | "save" | "publish",
  assets: AssetEntry[],
  edited: boolean,
  scenes: boolean,
  signal?: AbortSignal,
  replace?: string,
) {
  const { blob } = await bundle(assets, edited, scenes, signal, replace);
  const code = studioCode();
  if (!code) throw new Error("pair");
  const response = await fetch("http://127.0.0.1:5269/api/studio/" + action, {
    signal,
    method: "POST",
    credentials: "omit",
    redirect: "error",
    body: blob,
    headers: { "X-Kaji-Studio": code },
  });
  const result = (await response.json()) as { files: string[]; revision?: string; error?: string };
  if (!response.ok) throw new Error(result.error ?? "invalid");
  return result;
}
