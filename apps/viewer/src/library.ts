import type { AssetCategory, AssetEntry } from "@kaji-assets/catalog/types";

import { layoutLevel } from "./maps/mapScene.ts";
import { messages } from "./i18n.ts";

export type CategoryFilter = "all" | AssetCategory | "scenes";
export function groupFor(item: AssetEntry): CategoryFilter {
  if (item.category !== "runtime") return item.category;
  if (item.kind === "text") return "documents";
  if (item.kind === "image") return "art";
  if (/^(prop_|exhibit_)/.test(item.name)) return "props";
  if (/^(ceo|mira|luna|ken|maker|pilot|scout|spirit)(?:_staff)?$/.test(item.name)) return "cast";
  return "scenes";
}

export function manifestStatus({ manifest, contentHash }: AssetEntry) {
  if (!manifest?.registered) return "unregistered";
  if (manifest.sizeMatches === false) return "mismatch";
  if (!contentHash || !manifest.sha256) return "registered";
  return contentHash === manifest.sha256 ? "verified" : "hashMismatch";
}

export function modelThumbnailKey(item: AssetEntry) {
  if (item.kind !== "glb") return;
  if (item.category === "runtime") {
    if (item.contentHash) return `runtime-${item.name}-${item.contentHash.slice(0, 12)}`;
    return;
  }
  const status = manifestStatus(item);
  // Older catalogs report size matches but lack a scanned digest. Only use the expected digest for the thumbnail.
  const legacy = status === "registered" && item.manifest?.sizeMatches === true;
  if (!item.manifest?.sha256 || !(status === "verified" || legacy)) return;
  return `${item.name}-${item.manifest.sha256.slice(0, 12)}`;
}

export function displayName(name: string) {
  return name === "ceo"
    ? "CEO"
    : name.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function filterAssets(
  assets: AssetEntry[],
  category: CategoryFilter,
  query: string,
  favorites?: readonly string[],
) {
  const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/);
  return assets.filter((asset) => {
    if (favorites && !favorites.includes(asset.id)) return false;
    if (category !== "all" && groupFor(asset) !== category) return false;
    const level = layoutLevel(asset.relativePath);
    const text = [
      asset.name,
      displayName(asset.name),
      ...(level ? Object.values(messages).map((labels) => labels.map[level]) : []),
      asset.category,
      asset.relativePath,
      asset.kind,
      groupFor(asset),
      ...Object.values(messages).map((labels) => labels[groupFor(asset)]),
      ...Object.values(messages).map((labels) => labels[asset.category]),
    ]
      .join(" ")
      .normalize("NFKC")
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

const orders = ["catalog", "name", "size", "triangles", "modified"] as const;
export type SortOrder = (typeof orders)[number];

export function readPreferences(raw: string | null) {
  let saved: { compact?: unknown; order?: unknown; favorites?: unknown } | null = null;
  try {
    if (raw) saved = JSON.parse(raw);
  } catch {
    // Recover from damaged browser storage.
  }
  return {
    compact: saved?.compact === true,
    order: orders.find((value) => value === saved?.order) ?? "catalog",
    favorites: Array.isArray(saved?.favorites)
      ? [...new Set(saved.favorites.filter((id): id is string => typeof id === "string" && !!id))]
      : [],
  };
}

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
  const isOutput = (item: AssetEntry) => item.category === "runtime" || item.category === "build";
  function matching(source: AssetEntry, output: AssetEntry) {
    if (!isOutput(output) || source.kind !== output.kind) return false;
    if (source.category === "cast")
      return output.name === source.name || output.name === source.name + "_staff";
    if (source.category === "props")
      return (
        output.name === "exhibit_" + source.name ||
        output.name === "prop_" + source.name ||
        output.name.startsWith("prop_" + source.name + "_")
      );
    return source.category === "art" && source.name === output.name;
  }
  const runtimePair = candidates.find((item) => matching(active, item) || matching(item, active));
  return (
    runtimePair ??
    candidates.find((item) => item.kind === active.kind && item.name === active.name) ??
    candidates.find((item) => groupFor(item) === groupFor(active) && item.kind === active.kind) ??
    candidates.find((item) => item.name === active.name) ??
    candidates.find((item) => item.category === active.category) ??
    candidates[0]
  );
}

export function readView(hash: string) {
  const params = new URLSearchParams(hash.slice(1));
  return { asset: params.get("asset"), compare: params.get("compare") };
}

export function openingView(hash: string) {
  const view = readView(hash);
  return { ...view, asset: view.asset ?? "runtime/studio/models/ceo.glb" };
}

export function viewHash(id: string, other?: string) {
  const params = new URLSearchParams({ asset: id });
  if (other && other !== id) params.set("compare", other);
  return "#" + params.toString();
}
