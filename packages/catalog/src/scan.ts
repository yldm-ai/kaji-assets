import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { readGlbStatsFromFile } from "./glb.ts";
import type { AssetCategory, AssetEntry, CatalogSnapshot, ManifestRecord } from "./types.ts";

interface SourceManifest {
  version: number;
  tools?: Record<string, string>;
  cast?: Record<string, { file: string; bytes: number; sha256: string }>;
  props?: Record<string, { file: string; bytes: number; sha256: string }>;
  artwork?: Record<string, string>;
}

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
const SOURCE_DOCUMENTS = new Set([
  "studio/sources.json",
  "studio/office.scene.yaml",
  "studio/models/props/board.cad.yaml",
  "studio/models/props/desk.cad.yaml",
  "studio/models/props/monitor.cad.yaml",
  "studio/models/props/shelf.cad.yaml",
]);
const ALLOWED_PREFIXES = ["studio/", "motion/", "build/"];

function isRuntimeFile(file: string) {
  return (
    file === "runtime/studio/office.scene.yaml" ||
    file === "runtime/studio/models/props/yldm-horizontal-reverse.svg" ||
    /^runtime\/studio\/models\/[^/]+\.(glb|layout\.json)$/.test(file) ||
    /^runtime\/motion\/art\/[^/]+\.(png|jpg)$/.test(file)
  );
}

export function resolveAssetFile(repoRoot: string, relativePath: string): string | null {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (
    normalized.split("/").includes("..") ||
    (!isRuntimeFile(normalized) &&
      !ALLOWED_PREFIXES.some((prefix) => normalized.startsWith(prefix)))
  ) {
    return null;
  }
  const rootResolved = path.resolve(repoRoot);
  const candidate = path.resolve(rootResolved, normalized);
  if (candidate !== rootResolved && !candidate.startsWith(rootResolved + path.sep)) {
    return null;
  }
  return candidate;
}

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  if (!(await exists(dir))) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function toPosix(rel: string): string {
  return rel.split(path.sep).join("/");
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function readManifest(repoRoot: string): Promise<SourceManifest | null> {
  const manifestPath = path.join(repoRoot, "studio", "sources.json");
  if (!(await exists(manifestPath))) {
    return null;
  }
  const raw = await readFile(manifestPath, "utf-8");
  return JSON.parse(raw) as SourceManifest;
}

export async function scanCatalog(repoRoot: string): Promise<CatalogSnapshot> {
  const root = path.resolve(repoRoot);
  const manifest = await readManifest(root);

  const manifestByFile = new Map<string, ManifestRecord>();
  if (manifest?.cast) {
    for (const [key, spec] of Object.entries(manifest.cast)) {
      manifestByFile.set(`studio/cast/${spec.file}`, {
        key,
        registered: true,
        expectedBytes: spec.bytes,
        sha256: spec.sha256,
      });
    }
  }
  if (manifest?.props) {
    for (const [key, spec] of Object.entries(manifest.props)) {
      manifestByFile.set(`studio/props/${spec.file}`, {
        key,
        registered: true,
        expectedBytes: spec.bytes,
        sha256: spec.sha256,
      });
    }
  }
  if (manifest?.artwork) {
    for (const [relPath, digest] of Object.entries(manifest.artwork)) {
      manifestByFile.set(relPath, {
        key: path.basename(relPath, path.extname(relPath)),
        registered: true,
        sha256: digest,
      });
    }
  }

  const assets: AssetEntry[] = [];

  async function addGlbDirectory(dirRel: string, category: AssetCategory): Promise<void> {
    const absDir = path.join(root, dirRel);
    const files = (await listFiles(absDir)).filter((name) => name.toLowerCase().endsWith(".glb"));
    const entries = await Promise.all(
      files.map(async (file): Promise<AssetEntry> => {
        const abs = path.join(absDir, file);
        const rel = toPosix(path.join(dirRel, file));
        const [info, glb, contentHash] = await Promise.all([
          stat(abs),
          readGlbStatsFromFile(abs),
          hashFile(abs),
        ]);
        const manifestEntry = manifestByFile.get(rel);
        const manifestRecord: ManifestRecord | undefined = manifestEntry
          ? {
              ...manifestEntry,
              sizeMatches:
                manifestEntry.expectedBytes === undefined
                  ? undefined
                  : manifestEntry.expectedBytes === info.size,
            }
          : category === "cast" || category === "props"
            ? { key: path.basename(file, ".glb"), registered: false }
            : undefined;
        return {
          id: rel,
          name: manifestRecord?.key ?? path.basename(file, ".glb"),
          category,
          kind: "glb",
          relativePath: rel,
          bytes: info.size,
          modifiedAt: info.mtime.toISOString(),
          contentHash,
          manifest: manifestRecord,
          glb,
        };
      }),
    );
    assets.push(...entries);
  }

  async function addMediaDirectory(dirRel: string, runtime = false): Promise<void> {
    const absDir = path.join(root, dirRel);
    const files = (await listFiles(absDir)).filter((name) =>
      runtime
        ? !name.endsWith(".glb") && isRuntimeFile(dirRel + "/" + name)
        : SOURCE_DOCUMENTS.has(dirRel + "/" + name) ||
          (dirRel !== "studio" && IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase())),
    );
    const entries = await Promise.all(
      files.map(async (file): Promise<AssetEntry> => {
        const abs = path.join(absDir, file);
        const rel = toPosix(path.join(dirRel, file));
        const [info, contentHash] = await Promise.all([stat(abs), hashFile(abs)]);
        const manifestEntry = manifestByFile.get(rel);
        const document = SOURCE_DOCUMENTS.has(rel);
        return {
          id: rel,
          name: path.basename(file, path.extname(file)),
          category: runtime ? "runtime" : document ? "documents" : "art",
          kind: IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()) ? "image" : "text",
          relativePath: rel,
          bytes: info.size,
          modifiedAt: info.mtime.toISOString(),
          contentHash,
          manifest:
            runtime || document
              ? undefined
              : (manifestEntry ?? { key: path.parse(file).name, registered: false }),
        };
      }),
    );
    assets.push(...entries);
  }

  const library = "studio/library/files";
  for (const name of await listFiles(path.join(root, library))) {
    const ext = path.extname(name).toLowerCase();
    const kind =
      ext === ".glb"
        ? "glb"
        : IMAGE_EXTENSIONS.has(ext) && ext !== ".svg"
          ? "image"
          : [".json", ".yaml", ".yml", ".md", ".txt"].includes(ext)
            ? "text"
            : null;
    if (!kind) continue;
    const id = library + "/" + name;
    const file = path.join(root, id);
    const info = await stat(file);
    assets.push({
      id,
      relativePath: id,
      name: path.parse(name).name,
      kind,
      category: kind === "glb" ? "props" : kind === "image" ? "art" : "documents",
      bytes: info.size,
      modifiedAt: info.mtime.toISOString(),
      contentHash: await hashFile(file),
      glb: kind === "glb" ? await readGlbStatsFromFile(file) : undefined,
    });
  }

  const buildModelsRel = "build/studio/models";
  const hasBuildDir = await exists(path.join(root, buildModelsRel));

  await Promise.all([
    addGlbDirectory("studio/cast", "cast"),
    addGlbDirectory("studio/props", "props"),
    hasBuildDir ? addGlbDirectory(buildModelsRel, "build") : Promise.resolve(),
    addGlbDirectory("runtime/studio/models", "runtime"),
    addMediaDirectory("runtime/studio", true),
    addMediaDirectory("runtime/studio/models", true),
    addMediaDirectory("runtime/studio/models/props", true),
    addMediaDirectory("runtime/motion/art", true),
    addMediaDirectory("motion/art"),
    addMediaDirectory("studio"),
    addMediaDirectory("studio/models"),
    addMediaDirectory("studio/models/props"),
  ]);

  const categoryOrder: Record<AssetCategory, number> = {
    cast: 0,
    props: 1,
    build: 2,
    art: 3,
    documents: 4,
    runtime: 5,
  };
  assets.sort(
    (a, b) =>
      categoryOrder[a.category] - categoryOrder[b.category] ||
      (a.category === "runtime" ? a.kind.localeCompare(b.kind) : 0) ||
      a.name.localeCompare(b.name) ||
      a.relativePath.localeCompare(b.relativePath),
  );

  const counts: Record<AssetCategory, number> = {
    cast: 0,
    props: 0,
    build: 0,
    art: 0,
    documents: 0,
    runtime: 0,
  };
  let totalBytes = 0;
  for (const item of assets) {
    counts[item.category] += 1;
    totalBytes += item.bytes;
  }

  return {
    generatedAt: new Date().toISOString(),
    tools: manifest?.tools ?? {},
    hasBuildDir,
    counts,
    totalBytes,
    assets,
  };
}
