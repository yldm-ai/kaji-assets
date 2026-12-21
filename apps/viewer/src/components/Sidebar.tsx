import { useMessages } from "../i18n.ts";
import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";
import {
  ArrowDownWideNarrow,
  Box,
  FileText,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import { assetUrl, formatBytes, formatNumber } from "../api.ts";
import {
  groupFor,
  manifestStatus,
  type CategoryFilter,
  type SortOrder,
  displayName,
} from "../library.ts";

interface SidebarProps {
  catalog: CatalogSnapshot | null;
  scope: AssetEntry[];
  runtime: boolean;
  onRuntimeChange: (value: boolean) => void;
  assets: AssetEntry[];
  selectedId?: string;
  category: CategoryFilter;
  query: string;
  loading: boolean;
  compact: boolean;
  order: SortOrder;
  setOrder: (order: SortOrder) => void;
  setCompact: (value: boolean) => void;
  search: RefObject<HTMLInputElement | null>;
  onSelect: (entry: AssetEntry) => void;
  onCategoryChange: (next: CategoryFilter) => void;
  onQueryChange: (next: string) => void;
  onRefresh: () => void;
  onReset: () => void;
}

const thumbnails = import.meta.glob<string>("../thumbnails/*.webp", {
  eager: true,
  import: "default",
});

function thumbnail(item: AssetEntry) {
  if (item.kind === "image") return assetUrl(item);
  if (item.category === "runtime" && item.contentHash)
    return thumbnails[`../thumbnails/runtime-${item.name}-${item.contentHash.slice(0, 12)}.webp`];
  if (!item.manifest?.sha256 || manifestStatus(item) !== "verified") return;
  return thumbnails[`../thumbnails/${item.name}-${item.manifest.sha256.slice(0, 12)}.webp`];
}

export function Sidebar({
  catalog,
  scope,
  runtime,
  onRuntimeChange,
  assets,
  selectedId,
  category,
  query,
  loading,
  search,
  compact,
  order,
  setOrder,
  setCompact,
  onSelect,
  onCategoryChange,
  onQueryChange,
  onRefresh,
  onReset,
}: SidebarProps) {
  const t = useMessages();
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId, compact, assets]);

  return (
    <aside className="library-panel">
      <div className="panel-heading">
        <h2>{t.library}</h2>
        <span className="count">{assets.length}</span>
        <label className="sort-select icon" title={t.sort}>
          <ArrowDownWideNarrow />
          <select
            value={order}
            aria-label={t.sort}
            onChange={(event) => setOrder(event.target.value as SortOrder)}
          >
            <option value="catalog">{t.catalog}</option>
            <option value="name">{t.name}</option>
            <option value="size">{t.size}</option>
            <option value="triangles">{t.mostTriangles}</option>
            <option value="modified">{t.modified}</option>
          </select>
        </label>
        <div className="switcher">
          <button title={t.tiles} aria-pressed={!compact} onClick={() => setCompact(false)}>
            <LayoutGrid />
          </button>
          <button title={t.list} aria-pressed={compact} onClick={() => setCompact(true)}>
            <List />
          </button>
        </div>
      </div>
      <div className="asset-scope">
        {(["sources", "runtime"] as const).map((key) => (
          <button
            key={key}
            aria-pressed={runtime === (key === "runtime")}
            onClick={() => onRuntimeChange(key === "runtime")}
          >
            {t[key]}
            <span>
              {catalog
                ? key === "runtime"
                  ? catalog.counts.runtime
                  : catalog.assets.length - catalog.counts.runtime
                : "–"}
            </span>
          </button>
        ))}
      </div>
      <div className="search">
        <Search />
        <input
          ref={search}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && query) {
              e.preventDefault();
              onQueryChange("");
            }
            if (e.key === "Enter" && current.current) {
              current.current.focus();
              current.current.click();
            }
          }}
          placeholder={`${t.search}…`}
          aria-label={t.search}
        />
        {query ? (
          <button
            title={t.clearSearch}
            onClick={() => {
              onQueryChange("");
              search.current?.focus();
            }}
          >
            <X />
          </button>
        ) : (
          <kbd>/</kbd>
        )}
      </div>
      <nav className={runtime ? "runtime-nav" : ""} aria-label={t.categories}>
        {(runtime
          ? (["all", "cast", "props", "scenes", "art", "documents"] as const)
          : (["all", "cast", "props", "build", "art"] as const)
        ).map((id) => {
          const count =
            id === "all" ? scope.length : scope.filter((item) => groupFor(item) === id).length;
          if (id === "build" && !count && category !== id) return null;
          return (
            <button
              key={id}
              aria-pressed={category === id}
              onClick={() => onCategoryChange(id)}
              title={t.assetCount(count ?? 0)}
            >
              {t[id]}
            </button>
          );
        })}
      </nav>
      <div className="results">
        {!assets.length ? (
          <div className="empty">
            {loading ? t.scanning : t.noResults}
            {(query || category !== "all") && <button onClick={onReset}>{t.clear}</button>}
          </div>
        ) : (
          <ul className={compact ? "rows" : "tiles"}>
            {assets.map((item) => {
              const active = selectedId === item.id;
              const src = thumbnail(item);
              const ext = item.relativePath.split(".").pop();
              return (
                <li key={item.id}>
                  <button
                    className="asset"
                    ref={active ? current : null}
                    title={item.relativePath}
                    aria-current={active}
                    onClick={() => onSelect(item)}
                  >
                    <span className="thumb">
                      {src ? (
                        <img loading="lazy" src={src} alt="" />
                      ) : item.kind === "text" ? (
                        <FileText size={30} />
                      ) : (
                        <Box size={30} />
                      )}
                    </span>
                    <span className="caption">
                      <strong className="truncate">{displayName(item.name)}</strong>
                      {compact && (
                        <span className="truncate">{item.relativePath.split("/").pop()}</span>
                      )}
                    </span>
                    {compact ? (
                      <span className="size">
                        {formatBytes(item.bytes)}
                        {item.glb && <small>{formatNumber(item.glb.triangles)} △</small>}
                      </span>
                    ) : (
                      <span className="extension">{ext}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer>
        {catalog && (
          <span>
            {t.assetCount(scope.length)} · {formatBytes(scope.reduce((n, a) => n + a.bytes, 0))}
          </span>
        )}
        <button className="icon ml-auto" title={t.refresh} disabled={loading} onClick={onRefresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
        </button>
      </footer>
    </aside>
  );
}
