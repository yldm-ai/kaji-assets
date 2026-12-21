import type { CatalogSnapshot } from "@kaji-assets/catalog/types";
import {
  Boxes,
  ChevronLeft,
  ChevronRight,
  Download,
  Languages,
  Mouse,
  PanelLeft,
  PanelRight,
  SearchX,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Language, languages, messages, MessagesContext, useLanguage } from "./i18n.ts";
import { assetUrl, fetchCatalog } from "./api.ts";
import { type CategoryFilter, filterAssets, selectionIndex } from "./library.ts";
import { ArtViewport } from "./components/ArtViewport.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { Sidebar } from "./components/Sidebar.tsx";

const GlbViewport = lazy(() =>
  import("./components/GlbViewport.tsx").then((mod) => ({ default: mod.GlbViewport })),
);

type Panel = "library" | "details";
const breakpoints = { library: 800, details: 1120 };

export function App() {
  const { language, changeLanguage } = useLanguage();
  const t = messages[language];
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [width, setWidth] = useState(window.innerWidth);
  const [panels, setPanels] = useState({ library: true, details: true });
  const [drawer, setDrawer] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const loadCatalog = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchCatalog(signal);
      if (!signal?.aborted) setCatalog(next);
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : "");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => {
      controller.abort();
      window.removeEventListener("resize", resize);
    };
  }, [loadCatalog]);

  const filtered = useMemo(
    () => filterAssets(catalog?.assets ?? [], category, query),
    [catalog, category, query],
  );
  const index = selectionIndex(filtered, selectedId);
  const selected = filtered[index];
  const activeId = selected?.id;
  useEffect(() => {
    if (activeId) setSelectedId(activeId);
  }, [activeId]);
  const filename = selected?.relativePath.split("/").pop();
  const step = useCallback(
    (delta: number) => {
      if (filtered.length)
        setSelectedId(filtered[(index + delta + filtered.length) % filtered.length].id);
    },
    [filtered, index],
  );

  const visible = (name: Panel) => width >= breakpoints[name] && panels[name];
  const toggle = (name: Panel) => {
    if (width < breakpoints[name]) setDrawer(name);
    else setPanels((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  useEffect(() => {
    if (!drawer) return;
    if (width >= breakpoints[drawer]) dialog.current?.close();
    else if (!dialog.current?.open) dialog.current?.showModal();
  }, [drawer, width]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return;
      if (event.key === "/" && drawer !== "details") {
        event.preventDefault();
        if (width < breakpoints.library) setDrawer("library");
        else setPanels((prev) => ({ ...prev, library: true }));
        requestAnimationFrame(() => search.current?.focus());
      }
      if (drawer === "details") return;
      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        step(event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1);
        if (event.target instanceof Element && event.target.closest(".asset")) {
          requestAnimationFrame(() =>
            document.querySelector<HTMLButtonElement>('.asset[aria-current="true"]')?.focus(),
          );
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [step, drawer, width]);

  const resetFilters = () => {
    setCategory("all");
    setQuery("");
  };
  const library = (
    <Sidebar
      catalog={catalog}
      assets={filtered}
      selectedId={selected?.id}
      category={category}
      query={query}
      loading={loading}
      search={search}
      compact={compact}
      setCompact={setCompact}
      onSelect={(entry) => {
        setSelectedId(entry.id);
        dialog.current?.close();
      }}
      onCategoryChange={setCategory}
      onQueryChange={setQuery}
      onRefresh={() => void loadCatalog()}
      onReset={resetFilters}
    />
  );
  const details = <Inspector key={selected?.id} asset={selected} />;

  return (
    <MessagesContext.Provider value={t}>
      <div className="workspace">
        <header className="appbar">
          <div className="brand">
            <Boxes className="mark" size={26} />
            <span>Kaji Assets</span>
            <button
              className="icon"
              title={t.assetLibrary}
              aria-expanded={visible("library") || drawer === "library"}
              onClick={() => toggle("library")}
            >
              <PanelLeft />
            </button>
          </div>
          <div className="breadcrumb">
            {selected && (
              <>
                <span className="capitalize">{t[selected.category]}</span>
                <ChevronRight />
                <strong className="truncate">{filename}</strong>
              </>
            )}
          </div>
          <label className="language" title={t.language}>
            <Languages />
            <span>{languages[language]}</span>
            <select
              aria-label={t.language}
              value={language}
              onChange={(event) => changeLanguage(event.target.value as Language)}
            >
              {Object.entries(languages).map(([code, name]) => (
                <option key={code} lang={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <a
              className="download"
              title={t.original}
              download={filename}
              href={assetUrl(selected)}
            >
              <Download />
              <span>{t.download}</span>
            </a>
          )}
          <button
            className="icon"
            title={t.details}
            aria-expanded={visible("details") || drawer === "details"}
            onClick={() => toggle("details")}
          >
            <PanelRight />
          </button>
        </header>

        <div className="workarea">
          {visible("library") && library}
          <main>
            <div className="stage">
              {error !== null ? (
                <div className="empty" role="alert">
                  {t.loadFailed}
                  {error && <small>{error}</small>}
                  <button onClick={() => void loadCatalog()}>{t.retry}</button>
                </div>
              ) : !selected ? (
                <div className="empty" role="status">
                  {loading ? (
                    t.loading
                  ) : (
                    <>
                      <SearchX size={28} />
                      {catalog?.assets.length ? t.noMatch : t.empty}
                      {category !== "all" || query ? (
                        <button onClick={resetFilters}>{t.clear}</button>
                      ) : (
                        <button onClick={() => void loadCatalog()}>{t.rescan}</button>
                      )}
                    </>
                  )}
                </div>
              ) : selected.kind === "glb" ? (
                <Suspense fallback={<span>{t.initializing}</span>}>
                  <GlbViewport asset={selected} />
                </Suspense>
              ) : (
                <ArtViewport key={selected.id} asset={selected} />
              )}
            </div>
            {selected && (
              <footer className="navigation">
                <span className="gestures">
                  <Mouse />
                  {selected.kind === "glb" ? t.orbit : t.pan}
                </span>
                <span className="touch-hint">
                  {selected.kind === "glb" ? t.touchOrbit : t.touchPan}
                </span>
                <button
                  className="icon"
                  title={t.previous}
                  disabled={filtered.length < 2}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </button>
                <span className="position" aria-live="polite">
                  {index + 1} <span>/</span> {filtered.length}
                </span>
                <button
                  className="icon"
                  title={t.next}
                  disabled={filtered.length < 2}
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </button>
              </footer>
            )}
          </main>
          {visible("details") && details}
        </div>

        <dialog
          ref={dialog}
          aria-label={drawer === "library" ? t.assetLibrary : t.details}
          className={drawer ?? ""}
          onClose={() => setDrawer(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) e.currentTarget.close();
          }}
        >
          {drawer && (
            <>
              <button
                className="icon dismiss"
                title={t.close}
                onClick={() => dialog.current?.close()}
              >
                <X />
              </button>
              {drawer === "library" ? library : details}
            </>
          )}
        </dialog>
      </div>
    </MessagesContext.Provider>
  );
}
