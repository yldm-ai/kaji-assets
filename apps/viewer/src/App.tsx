import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";
import {
  ArrowLeftRight,
  Boxes,
  Check,
  Columns2,
  Link2,
  Unlink2,
  ChevronLeft,
  ChevronRight,
  Download,
  Languages,
  Map as MapIcon,
  Mouse,
  PanelLeft,
  PanelRight,
  SearchX,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Language,
  languages,
  messages,
  MessagesContext,
  useLanguage,
  useMessages,
} from "./i18n.ts";
import { assetUrl, fetchCatalog } from "./api.ts";
import {
  type CategoryFilter,
  type SortOrder,
  comparisonFor,
  filterAssets,
  readView,
  selectionIndex,
  sortAssets,
  viewHash,
} from "./library.ts";
import { ArtViewport } from "./components/ArtViewport.tsx";
import type { CameraLink } from "./components/GlbViewport.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { mapHash, readMap } from "./maps/mapScene.ts";

const MapExplorer = lazy(() => import("./maps/MapExplorer.tsx"));

const GlbViewport = lazy(() =>
  import("./components/GlbViewport.tsx").then((mod) => ({ default: mod.GlbViewport })),
);

function TextPreview({ asset }: { asset: AssetEntry }) {
  const t = useMessages();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(assetUrl(asset), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(response.statusText);
        return response.text();
      })
      .then((data) => {
        if (!controller.signal.aborted) setText(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [asset, attempt]);
  if (failed)
    return (
      <div role="alert">
        {t.textFailed}{" "}
        <button
          onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          {t.retry}
        </button>
      </div>
    );
  if (text === null) return <div role="status">{t.scanning}</div>;
  return (
    <pre className="file-text" tabIndex={0} aria-label={asset.name}>
      {text}
    </pre>
  );
}

function Preview({ asset, link }: { asset: AssetEntry; link?: CameraLink }) {
  const { initializing } = useMessages();
  return (
    <div className="preview">
      {asset.kind === "glb" ? (
        <Suspense fallback={<span>{initializing}</span>}>
          <GlbViewport asset={asset} link={link} />
        </Suspense>
      ) : asset.kind === "text" ? (
        <TextPreview key={asset.contentHash ?? asset.id} asset={asset} />
      ) : (
        <ArtViewport key={asset.id} asset={asset} />
      )}
    </div>
  );
}

function ShareLink({ hash }: { hash: string }) {
  const t = useMessages();
  const [result, setResult] = useState<"copied" | "copyFailed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    const url = new URL(window.location.href);
    url.hash = hash;
    try {
      await navigator.clipboard.writeText(url.href);
      setResult("copied");
    } catch {
      setResult("copyFailed");
    }
  }
  return (
    <button className="icon share" title={t.share} onClick={() => void copy()}>
      {result === "copied" ? <Check /> : <Link2 />}
      {result && <span role="status">{t[result]}</span>}
    </button>
  );
}

type Panel = "library" | "details";
const breakpoints = { library: 800, details: 1120 };

export function App() {
  const { language, changeLanguage } = useLanguage();
  const t = messages[language];
  const [map, setMap] = useState(() => readMap(window.location.hash));
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  const [runtime, setRuntime] = useState(
    () => readView(window.location.hash).asset?.startsWith("runtime/") ?? false,
  );
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<SortOrder>("catalog");
  const [selectedId, setSelectedId] = useState(() => readView(window.location.hash).asset);
  const [referenceId, setReferenceId] = useState(() => readView(window.location.hash).compare);
  const [missing, setMissing] = useState(false);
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
    const openLink = () => {
      const nextMap = readMap(window.location.hash);
      setMap(nextMap);
      setDrawer(null);
      if (nextMap) return;
      const view = readView(window.location.hash);
      setCategory("all");
      setQuery("");
      setRuntime(view.asset?.startsWith("runtime/") ?? false);
      setSelectedId(view.asset);
      setReferenceId(view.compare);
      setMissing(false);
    };
    window.addEventListener("hashchange", openLink);
    window.addEventListener("resize", resize);
    return () => {
      controller.abort();
      window.removeEventListener("resize", resize);
      window.removeEventListener("hashchange", openLink);
    };
  }, [loadCatalog]);

  const scope = useMemo(
    () => catalog?.assets.filter((item) => (item.category === "runtime") === runtime) ?? [],
    [catalog, runtime],
  );
  const filtered = useMemo(
    () => sortAssets(filterAssets(scope, category, query), order),
    [scope, category, query, order],
  );
  const index = selectionIndex(filtered, selectedId);
  const selected = filtered[index];
  const activeId = selected?.id;
  const reference = catalog?.assets.find((item) => item.id === referenceId);
  const other =
    reference &&
    selected &&
    (reference.id === activeId ? comparisonFor(selected, catalog?.assets ?? []) : reference);
  const [linked, setLinked] = useState(true);
  const bothModels = selected?.kind === "glb" && other?.kind === "glb";
  const link = useMemo<CameraLink | undefined>(
    () => (bothModels && linked ? { listeners: new Set() } : undefined),
    [bothModels, linked],
  );
  const hash = map ? mapHash(map) : activeId ? viewHash(activeId, other?.id) : "";
  useEffect(() => {
    if (hash && window.location.hash !== hash)
      window.history.replaceState(window.history.state, "", hash);
    if (map || !catalog) return;
    if (
      (selectedId && !catalog.assets.some((item) => item.id === selectedId)) ||
      (referenceId && !reference)
    ) {
      setMissing(true);
    }
    if (activeId && activeId !== selectedId) setSelectedId(activeId);
    if (activeId && referenceId && other?.id !== referenceId) setReferenceId(other?.id ?? null);
  }, [map, activeId, catalog, hash, selectedId, referenceId, reference, other]);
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
    if (map) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (
        event.target instanceof HTMLPreElement ||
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
  }, [map, step, drawer, width]);

  const resetFilters = () => {
    setCategory("all");
    setQuery("");
  };
  const library = (
    <Sidebar
      catalog={catalog}
      scope={scope}
      runtime={runtime}
      onRuntimeChange={(value) => {
        setRuntime(value);
        resetFilters();
      }}
      assets={filtered}
      selectedId={selected?.id}
      category={category}
      query={query}
      loading={loading}
      search={search}
      order={order}
      setOrder={setOrder}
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
            {!map && (
              <button
                className="icon"
                title={t.assetLibrary}
                aria-expanded={visible("library") || drawer === "library"}
                onClick={() => toggle("library")}
              >
                <PanelLeft />
              </button>
            )}
          </div>
          <div className="breadcrumb">
            {map ? (
              <>
                <span>{t.map.maps}</span>
                <ChevronRight />
                <strong className="truncate">{t.map[map.level]}</strong>
              </>
            ) : (
              selected && (
                <>
                  <span className="capitalize">{t[selected.category]}</span>
                  <ChevronRight />
                  <strong className="truncate">{filename}</strong>
                </>
              )
            )}
          </div>
          <button
            className="map-switch"
            onClick={() => {
              const next = map ? null : readMap("#map=office");
              window.history.pushState(
                null,
                "",
                next ? mapHash(next) : activeId ? viewHash(activeId, other?.id) : "#",
              );
              setMap(next);
            }}
          >
            {map ? <Boxes /> : <MapIcon />}
            {map ? t.map.assets : t.map.maps}
          </button>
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
          {map ? (
            <ShareLink key={hash} hash={hash} />
          ) : (
            <>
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
            </>
          )}
        </header>

        {map ? (
          <Suspense fallback={<div role="status">{t.initializing}</div>}>
            <MapExplorer route={map} navigate={setMap} />
          </Suspense>
        ) : (
          <div className="workarea">
            {visible("library") && library}
            <main>
              {missing && (
                <div className="missing" role="alert">
                  {t.linkUnavailable}
                  <button className="icon" title={t.dismiss} onClick={() => setMissing(false)}>
                    <X />
                  </button>
                </div>
              )}
              <div className={other ? "stage comparing" : "stage"}>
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
                ) : (
                  <>
                    <section className="pane">
                      {other && (
                        <div className="pane-bar">
                          <b>A</b>
                          <span className="truncate" title={selected.relativePath}>
                            {filename}
                          </span>
                          {bothModels && (
                            <button
                              className="icon link-camera"
                              title={linked ? t.unlink : t.link}
                              aria-pressed={linked}
                              onClick={() => setLinked(!linked)}
                            >
                              {linked ? <Link2 /> : <Unlink2 />}
                            </button>
                          )}
                          <button
                            className="icon"
                            title={t.swap}
                            onClick={() => {
                              if (!filtered.includes(other)) resetFilters();
                              setRuntime(other.category === "runtime");
                              setSelectedId(other.id);
                              setReferenceId(selected.id);
                            }}
                          >
                            <ArrowLeftRight />
                          </button>
                        </div>
                      )}
                      <Preview asset={selected} link={link} />
                    </section>
                    {other && (
                      <section className="pane">
                        <div className="pane-bar">
                          <b>B</b>
                          <select
                            aria-label={t.reference}
                            title={other.relativePath}
                            value={other.id}
                            onChange={(e) => setReferenceId(e.target.value)}
                          >
                            {catalog?.assets
                              .filter((item) => item.id !== selected.id)
                              .map((item) => (
                                <option key={item.id} value={item.id}>
                                  {t[item.category]} · {item.relativePath.split("/").pop()}
                                </option>
                              ))}
                          </select>
                          <button
                            className="icon"
                            title={t.stopCompare}
                            onClick={() => setReferenceId(null)}
                          >
                            <X />
                          </button>
                        </div>
                        <Preview asset={other} link={link} />
                      </section>
                    )}
                  </>
                )}
              </div>
              {selected && (
                <footer className="navigation">
                  <button
                    className="compare"
                    title={t.compare}
                    aria-pressed={!!other}
                    disabled={!catalog || catalog.assets.length < 2}
                    onClick={() =>
                      setReferenceId(
                        other ? null : (comparisonFor(selected, catalog?.assets ?? [])?.id ?? null),
                      )
                    }
                  >
                    <Columns2 />
                    {t.compare}
                  </button>
                  <ShareLink key={hash} hash={hash} />
                  <span className="gestures">
                    <Mouse />
                    {selected.kind === "text"
                      ? t.scrollText
                      : selected.kind === "glb"
                        ? t.orbit
                        : t.pan}
                  </span>
                  <span className="touch-hint">
                    {selected.kind === "text"
                      ? t.scrollText
                      : selected.kind === "glb"
                        ? t.touchOrbit
                        : t.touchPan}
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
        )}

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
