import type { AssetCategory, AssetEntry } from "@kaji-assets/catalog/types";

import { messages } from "./i18n.ts";

export type CategoryFilter = "all" | AssetCategory;

export function manifestStatus({ manifest, contentHash }: AssetEntry) {
  if (!manifest?.registered) return "unregistered";
  if (manifest.sizeMatches === false) return "mismatch";
  if (!contentHash || !manifest.sha256) return "registered";
  return contentHash === manifest.sha256 ? "verified" : "hashMismatch";
}

export function displayName(name: string) {
  return name === "ceo"
    ? "CEO"
    : name.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function filterAssets(assets: AssetEntry[], category: CategoryFilter, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return assets.filter((asset) => {
    if (category !== "all" && asset.category !== category) return false;
    const text = [
      asset.name,
      asset.category,
      asset.relativePath,
      asset.kind,
      ...Object.values(messages).map((labels) => labels[asset.category]),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function selectionIndex(assets: AssetEntry[], selectedId: string | null) {
  if (!assets.length) return -1;
  return Math.max(
    0,
    assets.findIndex((item) => item.id === selectedId),
  );
}

export type SortOrder = "catalog" | "name" | "size" | "triangles" | "modified";

export function sortAssets(assets: AssetEntry[], order: SortOrder): AssetEntry[] {
  if (order === "catalog") return assets;
  return assets.toSorted((a, b) => {
    switch (order) {
      case "name":
        return a.name.localeCompare(b.name);
      case "size":
        return b.bytes - a.bytes;
      case "triangles":
        return (b.glb?.triangles ?? -1) - (a.glb?.triangles ?? -1);
      case "modified":
        return b.modifiedAt.localeCompare(a.modifiedAt);
    }
  });
}

export function comparisonFor(active: AssetEntry, assets: AssetEntry[]) {
  const candidates = assets.filter((item) => item.id !== active.id);
  const runtimeName = (item: AssetEntry) =>
    item.category === "props" ? "prop_" + item.name : item.name;
  const runtimePair = candidates.find(
    (item) =>
      (active.category === "build" &&
        (item.category === "cast" || item.category === "props") &&
        runtimeName(item) === active.name) ||
      (item.category === "build" &&
        (active.category === "cast" || active.category === "props") &&
        runtimeName(active) === item.name),
  );
  return (
    runtimePair ??
    candidates.find((item) => item.name === active.name) ??
    candidates.find((item) => item.category === active.category) ??
    candidates[0]
  );
}

export function readView(hash: string) {
  const params = new URLSearchParams(hash.slice(1));
  return { asset: params.get("asset"), compare: params.get("compare") };
}

export function viewHash(id: string, other?: string) {
  const params = new URLSearchParams({ asset: id });
  if (other && other !== id) params.set("compare", other);
  return "#" + params.toString();
}
