import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { fetchCatalog } from "./api.ts";
import { ArtViewport } from "./components/ArtViewport.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { type CategoryFilter, Sidebar } from "./components/Sidebar.tsx";

const GlbViewport = lazy(() =>
  import("./components/GlbViewport.tsx").then((mod) => ({ default: mod.GlbViewport })),
);

export function App() {
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const loadCatalog = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchCatalog(signal);
      setCatalog(next);
      setSelectedId((prev) => {
        if (prev && next.assets.some((item) => item.id === prev)) {
          return prev;
        }
        return next.assets[0]?.id ?? null;
      });
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : "Failed to load catalog");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [loadCatalog]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.assets.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.category.includes(q)
      );
    });
  }, [catalog, category, query]);

  const selected: AssetEntry | null = useMemo(() => {
    if (!catalog || !selectedId) return null;
    return catalog.assets.find((item) => item.id === selectedId) ?? null;
  }, [catalog, selectedId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (filtered.length === 0) return;
      event.preventDefault();
      const currentIdx = filtered.findIndex((item) => item.id === selectedId);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIdx = currentIdx < 0 ? 0 : (currentIdx + delta + filtered.length) % filtered.length;
      setSelectedId(filtered[nextIdx].id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filtered, selectedId]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas text-ink">
      <Sidebar
        catalog={catalog}
        assets={filtered}
        selectedId={selectedId}
        category={category}
        query={query}
        loading={loading}
        onSelect={(entry) => setSelectedId(entry.id)}
        onCategoryChange={setCategory}
        onQueryChange={setQuery}
        onRefresh={() => void loadCatalog()}
      />

      <main className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-canvas">
        {error ? (
          <div className="rounded-lg border border-hairline-strong bg-surface-1 px-4 py-3 text-[12.5px] text-ink-muted">
            {error}
          </div>
        ) : !selected ? (
          <div className="text-[12.5px] text-ink-tertiary">
            {loading ? "Loading catalog..." : "No asset selected"}
          </div>
        ) : selected.kind === "glb" ? (
          <Suspense
            fallback={
              <div className="text-[12.5px] text-ink-tertiary">Initializing 3D viewport...</div>
            }
          >
            <GlbViewport asset={selected} />
          </Suspense>
        ) : (
          <ArtViewport asset={selected} />
        )}
      </main>

      <Inspector asset={selected} />
    </div>
  );
}
