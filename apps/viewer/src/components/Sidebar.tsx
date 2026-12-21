import type { AssetCategory, AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";
import { Box, Image as ImageIcon, RefreshCw, Search } from "lucide-react";
import { useRef } from "react";
import { formatBytes, formatNumber } from "../api.ts";

export type CategoryFilter = "all" | AssetCategory;

interface SidebarProps {
  catalog: CatalogSnapshot | null;
  assets: AssetEntry[];
  selectedId: string | null;
  category: CategoryFilter;
  query: string;
  loading: boolean;
  onSelect: (entry: AssetEntry) => void;
  onCategoryChange: (next: CategoryFilter) => void;
  onQueryChange: (next: string) => void;
  onRefresh: () => void;
}

const CATEGORIES: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "cast", label: "Cast" },
  { id: "props", label: "Props" },
  { id: "build", label: "Build" },
  { id: "art", label: "Art" },
];

export function Sidebar({
  catalog,
  assets,
  selectedId,
  category,
  query,
  loading,
  onSelect,
  onCategoryChange,
  onQueryChange,
  onRefresh,
}: SidebarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const countFor = (cat: CategoryFilter): number => {
    if (!catalog) return 0;
    if (cat === "all") return catalog.assets.length;
    return catalog.counts[cat];
  };

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-hairline bg-surface-1">
      <div className="flex h-12 items-center justify-between border-b border-hairline px-3.5">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-primary text-[11px] font-semibold text-white">
            K
          </span>
          <span className="text-[13px] font-semibold tracking-tight text-ink">Kaji Assets</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          title="Rescan repository"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-hairline bg-surface-2 text-ink-subtle transition-colors hover:border-hairline-strong hover:text-ink disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="space-y-2.5 border-b border-hairline p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-tertiary" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Filter assets..."
            aria-label="Filter assets"
            className="h-8 w-full rounded-md border border-hairline bg-canvas pl-8 pr-2.5 text-[12px] text-ink placeholder:text-ink-tertiary focus:border-primary-focus focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((tab) => {
            const count = countFor(tab.id);
            if (tab.id === "build" && count === 0) return null;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onCategoryChange(tab.id)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-surface-3 text-ink ring-1 ring-hairline-strong"
                    : "text-ink-subtle hover:bg-surface-2 hover:text-ink-muted"
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] text-ink-tertiary">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {assets.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-ink-tertiary">
            {loading ? "Scanning..." : "No matching assets"}
          </div>
        ) : (
          <ul className="space-y-0.5">
            {assets.map((item) => {
              const selected = item.id === selectedId;
              const filename = item.relativePath.split("/").pop() ?? item.name;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    className={`group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? "bg-surface-3 text-ink ring-1 ring-primary/50"
                        : "text-ink-muted hover:bg-surface-2 hover:text-ink"
                    }`}
                  >
                    {item.kind === "glb" ? (
                      <Box
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "text-primary-hover" : "text-ink-tertiary"
                        }`}
                      />
                    ) : (
                      <ImageIcon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "text-primary-hover" : "text-ink-tertiary"
                        }`}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-medium">{item.name}</span>
                        <span className="shrink-0 font-mono text-[10.5px] text-ink-tertiary tabular-nums">
                          {formatBytes(item.bytes)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-subtle">
                        <span className="truncate font-mono">{filename}</span>
                        {item.glb ? (
                          <span className="shrink-0 font-mono text-[10px] text-ink-tertiary tabular-nums">
                            {formatNumber(item.glb.triangles)} △
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10px] uppercase text-ink-tertiary">
                            {item.category}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {catalog && (
        <div className="flex items-center justify-between border-t border-hairline px-3.5 py-2 text-[11px] text-ink-tertiary">
          <span className="font-mono tabular-nums">{catalog.assets.length} files</span>
          <span className="font-mono tabular-nums">{formatBytes(catalog.totalBytes)}</span>
        </div>
      )}
    </aside>
  );
}
