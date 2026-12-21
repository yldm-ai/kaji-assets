import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";

const isStaticCatalog = import.meta.env.VITE_STATIC_CATALOG === "true";

function withBase(relativePath: string): string {
  const base = import.meta.env.BASE_URL.endsWith("/")
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  return `${base}${relativePath}`;
}

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogSnapshot> {
  const url = isStaticCatalog ? withBase(import.meta.env.VITE_CATALOG_PATH) : "/api/catalog";
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as CatalogSnapshot;
}

function fileUrl(entry: AssetEntry, folder: "files" | "preview") {
  const encoded = entry.relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const path = isStaticCatalog ? withBase(`${folder}/${encoded}`) : `/assets/${encoded}`;
  return entry.contentHash ? path + "?v=" + entry.contentHash : path;
}

const localFiles = new Map<string, string>();
export function attachFiles(files: { entry: AssetEntry; blob: Blob }[]) {
  for (const { entry, blob } of files) {
    const old = localFiles.get(entry.id);
    if (old) URL.revokeObjectURL(old);
    localFiles.set(entry.id, URL.createObjectURL(blob));
  }
}
export function clearFiles() {
  for (const url of localFiles.values()) URL.revokeObjectURL(url);
  localFiles.clear();
}
export function assetUrl(entry: AssetEntry): string {
  return localFiles.get(entry.id) ?? fileUrl(entry, "files");
}

export function hasPreviewVariant(entry: AssetEntry): boolean {
  return isStaticCatalog && entry.kind === "glb" && typeof entry.previewBytes === "number";
}

export function previewAssetUrl(entry: AssetEntry): string {
  return hasPreviewVariant(entry) ? fileUrl(entry, "preview") : assetUrl(entry);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString(document.documentElement.lang);
}
