import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";

const isStaticCatalog = import.meta.env.VITE_STATIC_CATALOG === "true";

function withBase(relativePath: string): string {
  const base = import.meta.env.BASE_URL.endsWith("/")
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  return `${base}${relativePath}`;
}

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogSnapshot> {
  const url = isStaticCatalog ? withBase("catalog.json") : "/api/catalog";
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as CatalogSnapshot;
}

export function assetUrl(entry: AssetEntry): string {
  const encoded = entry.relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return isStaticCatalog ? withBase(`files/${encoded}`) : `/assets/${encoded}`;
}

export function hasPreviewVariant(entry: AssetEntry): boolean {
  return isStaticCatalog && entry.kind === "glb" && typeof entry.previewBytes === "number";
}

export function previewAssetUrl(entry: AssetEntry): string {
  if (!hasPreviewVariant(entry)) {
    return assetUrl(entry);
  }
  const encoded = entry.relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return withBase(`preview/${encoded}`);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString(document.documentElement.lang);
}
