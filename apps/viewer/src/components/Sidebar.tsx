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
  Star,
  Map as MapIcon,
  X,
} from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import scene from "../maps/scene.json";
import { layoutLevel } from "../maps/mapScene.ts";
import { assetUrl, formatBytes, formatNumber } from "../api.ts";
import {
  groupFor,
  modelThumbnailKey,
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
  favorites: string[];
  favoritesOnly: boolean;
  onFavoritesOnly: (enabled: boolean) => void;
  onFavorite: (id: string) => void;
  onStep: (delta: number) => void;
  onReset: () => void;
}

const thumbnails = import.meta.glob<string>("../thumbnails/*.webp", {
  eager: true,
  import: "default",
});

function thumbnail(item: AssetEntry) {
  if (item.kind === "image") return assetUrl(item);
  const key = modelThumbnailKey(item);
  return key ? thumbnails[`../thumbnails/${key}.webp`] : undefined;
}

function FileThumbnail({ item }: { item: AssetEntry }) {
  const level = layoutLevel(item.relativePath);
  if (!level) return item.name === "office.scene" ? <MapIcon size={30} /> : <FileText size={30} />;
  const { bounds, rooms } = scene.floors[level];
  const [x, z] = bounds.min;
  const width = bounds.max[0] - x;
  const height = bounds.max[1] - z;
  return (
    <svg className="floor-thumbnail" aria-hidden="true" viewBox={`${x} ${z} ${width} ${height}`}>
      <rect
        x={x + 1}
        y={z + 1}
        width={width - 2}
        height={height - 2}
        rx={2}
        fill="#20232e"
        stroke="#565d85"
        strokeWidth={0.6}
      />
      {rooms.map(({ id, x, z, half: [w, h] }) => (
        <rect
          key={id}
          x={x - w}
          y={z - h}
          width={2 * w}
          height={2 * h}
          rx={0.7}
          fill={id === "lobby" ? "#b3baff" : "#606ba3"}
          stroke="#c2caff"
          strokeWidth={0.4}
        />
      ))}
    </svg>
  );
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
  favorites,
  favoritesOnly,
  onFavoritesOnly,
  onFavorite,
  onStep,
}: SidebarProps) {
  const t = useMessages();
  const runtimeCount = catalog?.counts.runtime ?? 0;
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
            disabled={key === "runtime" && !runtimeCount}
            aria-pressed={runtime === (key === "runtime")}
            onClick={() => onRuntimeChange(key === "runtime")}
          >
            {t[key]}
            <span>
              {catalog
                ? key === "runtime"
                  ? runtimeCount
                  : catalog.assets.length - runtimeCount
                : "–"}
            </span>
          </button>
        ))}
      </div>
      <div className="search-row">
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
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                onStep(e.key === "ArrowDown" ? 1 : -1);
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
        <button
          className="filter-star icon"
          title={t.favorites}
          aria-pressed={favoritesOnly}
          onClick={() => onFavoritesOnly(!favoritesOnly)}
        >
          <Star />
        </button>
      </div>
      <nav
        className={runtime || catalog?.counts.build ? "runtime-nav" : "source-nav"}
        aria-label={t.categories}
      >
        {(runtime
          ? (["all", "cast", "props", "scenes", "art", "documents"] as const)
          : (["all", "cast", "props", "build", "art", "documents"] as const)
        ).map((id) => {
          const count =
            id === "all" ? scope.length : scope.filter((item) => groupFor(item) === id).length;
          if ((id === "build" || id === "documents") && !count && category !== id) return null;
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
            {(favoritesOnly || query || category !== "all") && (
              <button onClick={onReset}>{t.clear}</button>
            )}
          </div>
        ) : (
          <ul className={compact ? "rows" : "tiles"}>
            {assets.map((item) => {
              const active = selectedId === item.id;
              const floor = layoutLevel(item.relativePath);
              const name = floor ? t.map[floor] : displayName(item.name);
              const favorite = favorites.includes(item.id);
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
                        <FileThumbnail item={item} />
                      ) : (
                        <Box size={30} />
                      )}
                    </span>
                    <span className="caption">
                      <strong className="truncate">{name}</strong>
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
                  <button
                    className="favorite"
                    title={favorite ? t.unfavorite : t.favorite}
                    aria-label={`${favorite ? t.unfavorite : t.favorite} · ${name}`}
                    aria-pressed={favorite}
                    onClick={() => onFavorite(item.id)}
                  >
                    <Star size={15} />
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
            {t.assetCount(assets.length)} · {formatBytes(assets.reduce((n, a) => n + a.bytes, 0))}
          </span>
        )}
        <button className="icon ml-auto" title={t.refresh} disabled={loading} onClick={onRefresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
        </button>
      </footer>
    </aside>
  );
}
