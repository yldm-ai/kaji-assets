import type { AssetCategory, AssetEntry } from "@kaji-assets/catalog/types";

import { messages } from "./i18n.ts";

export type CategoryFilter = "all" | AssetCategory;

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
