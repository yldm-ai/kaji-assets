import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogSnapshot> {
  const response = await fetch("/api/catalog", { signal });
  if (!response.ok) {
    throw new Error(`Catalog request failed (${response.status})`);
  }
  return (await response.json()) as CatalogSnapshot;
}

export function assetUrl(entry: AssetEntry): string {
  const encoded = entry.relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/assets/${encoded}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}
