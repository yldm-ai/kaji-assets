import { studioCode } from "./pairing.ts";
import { persist, listLocal, versions, checkpoint, restore, blankFile } from "./vault.ts";
import type { AssetEntry, CatalogSnapshot } from "@kaji-assets/catalog/types";
import {
  ArrowLeftRight,
  Boxes,
  Check,
  Columns2,
  Copy,
  WrapText,
  ChevronUp,
  ChevronDown,
  Link2,
  Unlink2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderInput,
  Languages,
  Map as MapIcon,
  Mouse,
  PanelLeft,
  PanelRight,
  Pencil,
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
import { TransferDialog } from "./TransferDialog.tsx";
import { assetUrl, attachFiles, clearFiles, fetchCatalog } from "./api.ts";
import {
  type CategoryFilter,
  comparisonFor,
  filterAssets,
  readView,
  readPreferences,
  selectionIndex,
  sortAssets,
  viewHash,
} from "./library.ts";
import { ArtViewport } from "./components/ArtViewport.tsx";
import type { CameraLink } from "./components/GlbViewport.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { useWebTools, activeToolNames, checkFields } from "./webmcp.ts";
import {
  levels,
  locations,
  mapHash,
  readMap,
  mapForAsset,
  type MapRoute,
} from "./maps/mapScene.ts";

const Editor = lazy(() => import("./editor/Editor.tsx"));
const MapExplorer = lazy(() => import("./maps/MapExplorer.tsx"));

const GlbViewport = lazy(() =>
  import("./components/GlbViewport.tsx").then((mod) => ({ default: mod.GlbViewport })),
);

function TextPreview({ asset }: { asset: AssetEntry }) {
  const t = useMessages();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [wrap, setWrap] = useState(true);
  const match = useRef<HTMLElement>(null);
  const positions = useMemo(() => {
    if (!text || !query) return [];
    const haystack = text.toLowerCase();
    const needle = query.toLowerCase();
    const offsets: number[] = [];
    let offset = haystack.indexOf(needle);
    while (offset >= 0) {
      offsets.push(offset);
      offset = haystack.indexOf(needle, offset + needle.length);
    }
    return offsets;
  }, [text, query]);
  useWebTools(
    {
      view_state: () => ({
        id: asset.id,
        ready: text !== null,
        failed,
        wrap,
        query,
        matches: positions.length,
        match: positions.length ? index + 1 : null,
      }),
      viewport: (input) => {
        checkFields(input, ["id", "query", "match", "wrap", "reset", "retry"]);
        const q = input.query ?? (input.reset ? "" : query);
        if (
          input.match !== undefined &&
          (!text || !q || input.match > text.toLowerCase().split(q.toLowerCase()).length - 1)
        )
          throw new Error("Match out of range");
        if (input.retry) {
          setFailed(false);
          setAttempt((n) => n + 1);
        }
        setQuery(q);
        setIndex(input.match ? input.match - 1 : q !== query ? 0 : index);
        setWrap(input.wrap ?? (input.reset ? true : wrap));
        return { id: asset.id };
      },
    },
    asset.id,
  );
  const position = positions[index];
  useEffect(() => {
    match.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [position, query, wrap]);
  function advance(delta: number) {
    if (positions.length) setIndex((i) => (i + delta + positions.length) % positions.length);
  }
  useEffect(() => {
    const controller = new AbortController();
    void fetch(assetUrl(asset), {
      signal: controller.signal,
      cache: attempt ? "reload" : "default",
    })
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
      <div className="preview-error" role="alert">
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
    <div className="document-preview">
      <div className="text-tools">
        <input
          type="search"
          value={query}
          aria-label={t.findText}
          placeholder={t.findText}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) advance(e.shiftKey ? -1 : 1);
          }}
        />
        {query && (
          <>
            <span role="status">
              {positions.length ? index + 1 : 0}/{positions.length}
            </span>
            <button
              className="icon"
              title={t.previousMatch}
              disabled={positions.length < 2}
              onClick={() => advance(-1)}
            >
              <ChevronUp />
            </button>
            <button
              className="icon"
              title={t.nextMatch}
              disabled={positions.length < 2}
              onClick={() => advance(1)}
            >
              <ChevronDown />
            </button>
          </>
        )}
        <button
          className="icon"
          title={t.wrapText}
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText />
        </button>
        <CopyButton text={text} />
      </div>
      <pre
        className={wrap ? "file-text wrapped" : "file-text"}
        tabIndex={0}
        aria-label={asset.name}
      >
        {position === undefined ? (
          text
        ) : (
          <>
            {text.slice(0, position)}
            <mark ref={match}>{text.slice(position, position + query.length)}</mark>
            {text.slice(position + query.length)}
          </>
        )}
      </pre>
    </div>
  );
}

function Preview({
  asset,
  link,
  onGame,
}: {
  asset: AssetEntry;
  link?: CameraLink;
  onGame?: () => void;
}) {
  const { initializing } = useMessages();
  return (
    <div className="preview">
      {asset.kind === "glb" ? (
        <Suspense fallback={<span>{initializing}</span>}>
          <GlbViewport asset={asset} link={link} onGame={onGame} />
        </Suspense>
      ) : asset.kind === "text" ? (
        <TextPreview key={asset.contentHash ?? asset.id} asset={asset} />
      ) : (
        <ArtViewport key={asset.contentHash ?? asset.id} asset={asset} />
      )}
    </div>
  );
}

function CopyButton({
  hash,
  text,
}: { hash: string; text?: never } | { text: string; hash?: never }) {
  const t = useMessages();
  const [result, setResult] = useState<"copied" | "copyFailed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    const url = new URL(window.location.href);
    if (hash) url.hash = hash;
    try {
      await navigator.clipboard.writeText(text ?? url.href);
      setResult("copied");
    } catch {
      setResult("copyFailed");
    }
  }
  return (
    <button
      className="icon share"
      title={text === undefined ? t.share : t.copyText}
      onClick={() => void copy()}
    >
      {result === "copied" ? <Check /> : text === undefined ? <Link2 /> : <Copy />}
      {result && <span role="status">{t[result]}</span>}
    </button>
  );
}

type Panel = "library" | "details";
const preferencesKey = "kaji.viewer.library";
function loadPreferences() {
  try {
    return readPreferences(localStorage.getItem(preferencesKey));
  } catch {
    return readPreferences(null);
  }
}

const breakpoints = { library: 800, details: 1120 };

export function App() {
  const { language, changeLanguage } = useLanguage();
  const t = messages[language];
  const [editing, setEditing] = useState(false);
  const [map, setMap] = useState(() => readMap(window.location.hash));
  const [baseCatalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [imports, setImports] = useState<AssetEntry[]>([]);
  const [transfer, setTransfer] = useState(false);
  useEffect(() => clearFiles, []);
  const catalog = useMemo(() => {
    if (!baseCatalog || !imports.length) return baseCatalog;
    const counts = { ...baseCatalog.counts };
    let totalBytes = baseCatalog.totalBytes;
    for (const item of imports) {
      counts[item.category]++;
      totalBytes += item.bytes;
    }
    return { ...baseCatalog, assets: [...baseCatalog.assets, ...imports], counts, totalBytes };
  }, [baseCatalog, imports]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState(loadPreferences);
  const { favorites, compact, order } = preferences;
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const lastMap = useRef<{ asset?: string; route: MapRoute } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(preferencesKey, JSON.stringify(preferences));
    } catch {
      // Keep preferences in memory when storage is disabled or full.
    }
  }, [preferences]);
  const [runtime, setRuntime] = useState(
    () => readView(window.location.hash).asset?.startsWith("runtime/") ?? false,
  );
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(() => readView(window.location.hash).asset);
  const [referenceId, setReferenceId] = useState(() => readView(window.location.hash).compare);
  const [missing, setMissing] = useState(false);
  const [width, setWidth] = useState(window.innerWidth);
  const [panels, setPanels] = useState({ library: true, details: true });
  const [drawer, setDrawer] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const loadCatalog = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError(null);
    try {
      const [next, local] = await Promise.all([
        fetchCatalog(signal),
        listLocal().catch(() => null),
      ]);
      if (!signal.aborted) {
        if (local) {
          attachFiles(local);
          setImports(local.map((f) => f.entry));
        }
        setCatalog(next);
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    const resize = () => setWidth(window.innerWidth);
    const openLink = () => {
      setEditing(false);
      const nextMap = readMap(window.location.hash);
      setMap(nextMap);
      dialog.current?.close();
      setDrawer(null);
      if (nextMap) return;
      const view = readView(window.location.hash);
      setCategory("all");
      setFavoritesOnly(false);
      setQuery("");
      setRuntime(view.asset?.startsWith("runtime/") ?? false);
      setSelectedId(view.asset);
      setReferenceId(view.compare);
      setMissing(false);
    };
    window.addEventListener("hashchange", openLink);
    window.addEventListener("resize", resize);
    return () => {
      request.current?.abort();
      window.removeEventListener("resize", resize);
      window.removeEventListener("hashchange", openLink);
    };
  }, [loadCatalog]);

  const scope = useMemo(
    () => catalog?.assets.filter((item) => (item.category === "runtime") === runtime) ?? [],
    [catalog, runtime],
  );
  const filtered = useMemo(
    () =>
      sortAssets(
        filterAssets(scope, category, query, favoritesOnly ? favorites : undefined),
        order,
      ),
    [scope, category, query, order, favoritesOnly, favorites],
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
  const runtimeActor =
    !other && selected?.category === "cast"
      ? catalog?.assets.find(
          (a) => a.category === "runtime" && a.kind === "glb" && a.name === selected.name,
        )
      : undefined;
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
  const targetMap = selected && mapForAsset(selected.relativePath);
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
    if (map || editing || transfer) return;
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
  }, [map, step, drawer, width, editing, transfer]);

  const resetFilters = () => {
    setFavoritesOnly(false);
    setCategory("all");
    setQuery("");
  };
  function openToolView(route: MapRoute | null, edit = false) {
    dialog.current?.close();
    setTransfer(false);
    setDrawer(null);
    setMap(route);
    setEditing(edit);
    setMissing(false);
  }
  function swapComparison() {
    if (!other || !selected) throw new Error("No comparison");
    if (!filtered.includes(other)) resetFilters();
    setRuntime(other.category === "runtime");
    setSelectedId(other.id);
    setReferenceId(selected.id);
  }
  function byId(id: string) {
    const result = catalog?.assets.find((a) => a.id === id);
    if (!result) throw new Error("Unknown asset ID");
    return result;
  }
  async function addFiles(files: File[], signal?: AbortSignal) {
    if (!catalog) throw new Error("Catalog unavailable");
    const results = await (await import("./transfer.ts")).readImports(files);
    signal?.throwIfAborted();
    await persist(results);
    attachFiles(results);
    const entries = results.map((r) => r.entry);
    const ids = entries.map((a) => a.id);
    setImports((prev) => [...prev.filter((a) => !ids.includes(a.id)), ...entries]);
    openToolView(null, false);
    resetFilters();
    setRuntime(false);
    setReferenceId(null);
    setSelectedId(ids[0]);
    return { ids };
  }
  async function manageVersion(id: string, action: string, key?: string) {
    const entry = byId(id);
    if (action === "list") return { items: await versions(entry) };
    if (action === "save") return checkpoint(entry);
    if (editing || action !== "restore" || !key)
      throw new Error("Close the editor and select a version");
    const file = await restore(entry, key);
    if (file) {
      attachFiles([file]);
      setImports((list) => list.map((a) => (a.id === id ? file.entry : a)));
    }
    openToolView(null, !entry.relativePath.toLowerCase().endsWith(".svg"));
    resetFilters();
    setRuntime(entry.category === "runtime");
    setReferenceId(null);
    setSelectedId(id);
    return { restored: id };
  }
  async function create(name: string, width?: number, height?: number) {
    if (catalog?.assets.some((a) => a.id === "imports/" + name))
      throw new Error("Name already exists");
    return addFiles([await blankFile(name, width, height)]);
  }
  useWebTools({
    create: ({ name, width, height }) => create(name!, width, height),
    versions: ({ id, action, key }) => manageVersion(id!, action!, key),
    import_assets: async ({ name, data }, signal) => {
      const { decodeData } = await import("./transfer.ts");
      return addFiles([new File([decodeData(data!)], name!)], signal);
    },
    sync: async ({ action, ids = [], edited = true, scenes = false, replace }, signal) => {
      const entries = ids.map(byId);
      if (replace && byId(replace).kind !== entries[0]?.kind)
        throw new Error("Incompatible target");
      return (await import("./transfer.ts")).syncStudio(
        action!,
        entries,
        edited,
        scenes,
        signal,
        replace,
      );
    },
    export_batch: async ({ ids = [], edited = true, scenes = false }, signal) =>
      (await import("./transfer.ts")).exportAssets(ids.map(byId), edited, scenes, signal),
    download: ({ id }) => {
      const asset = byId(id!);
      const link = document.createElement("a");
      link.href = assetUrl(asset);
      link.download = asset.relativePath.split("/").pop()!;
      link.click();
      return { id, downloadRequested: true };
    },
    inspect: ({ id }) => {
      const asset = catalog?.assets.find((a) => a.id === id);
      if (!asset) throw new Error("Unknown asset ID");
      const { manifest, ...metadata } = asset;
      return {
        ...metadata,
        manifest,
        integrity: manifest?.registered
          ? manifest.sha256 === asset.contentHash
            ? "verified"
            : "mismatch"
          : "unregistered",
        favorite: favorites.includes(asset.id),
        map: mapForAsset(asset.relativePath),
      };
    },
    library: ({
      scope,
      query: term,
      category: group,
      sort,
      layout,
      favoritesOnly: only,
      favoriteId,
      favorite,
      language: locale,
      refresh,
      panel,
      step: direction,
    }) => {
      if (favoriteId !== undefined || favorite !== undefined) {
        if (
          !favoriteId ||
          favorite === undefined ||
          !catalog?.assets.some((a) => a.id === favoriteId)
        )
          throw new Error("Supply a known favoriteId and favorite");
      }
      if (
        direction &&
        (editing ||
          map ||
          term !== undefined ||
          group ||
          scope ||
          only !== undefined ||
          sort ||
          favoriteId)
      )
        throw new Error("Navigate separately in asset view");
      if (panel && panel !== "none" && (editing || map))
        throw new Error("Open asset preview first");
      if (locale) changeLanguage(locale);
      if (scope) setRuntime(scope === "runtime");
      if (group || scope) setCategory(group ?? "all");
      if (term !== undefined || scope) setQuery(term ?? "");
      if (only !== undefined) setFavoritesOnly(only);
      if (sort || layout || favoriteId)
        setPreferences((prev) => ({
          ...prev,
          order: sort ?? prev.order,
          compact: layout ? layout === "list" : prev.compact,
          favorites: !favoriteId
            ? prev.favorites
            : favorite
              ? [...new Set([...prev.favorites, favoriteId])]
              : prev.favorites.filter((id) => id !== favoriteId),
        }));
      if (panel) {
        dialog.current?.close();
        setDrawer(null);
        if (panel === "none") setPanels({ library: false, details: false });
        else if (width < breakpoints[panel]) setDrawer(panel);
        else setPanels((prev) => ({ ...prev, [panel]: true }));
      }
      if (direction) step(direction === "next" ? 1 : -1);
      if (refresh) return loadCatalog().then(() => ({ refreshed: true }));
      return { updated: true };
    },
    compare: ({ action }) => {
      if (editing || map || !other) throw new Error("Open two assets first");
      if (action === "close") setReferenceId(null);
      else if (action === "swap") swapComparison();
      else if (!bothModels) throw new Error("Camera linking requires two models");
      else setLinked(action === "link");
      return { action };
    },
    status: () => ({
      loading,
      available: activeToolNames(),
      localStudio: !!studioCode(),
      language,
      library: {
        scope: runtime ? "runtime" : "source",
        query,
        category,
        order,
        compact,
        favorites,
        favoritesOnly,
        count: filtered.length,
        visibleIds: filtered.slice(0, 200).map((a) => a.id),
        panels,
        drawer,
      },
      linked: !!(bothModels && linked),
      error: !!error,
      editing,
      map,
      assetId: map ? undefined : activeId,
      compareId: map ? undefined : other?.id,
      maps: levels.map((level) => ({
        level,
        rooms: locations(level).map((r) => r.id),
        editable: true,
      })),
    }),
    search: ({ query = "", scope, kind, offset = 0, limit = 20 }) => {
      if (!catalog) throw new Error("Catalog unavailable. Check kaji_status.");
      const matches = filterAssets(catalog.assets, "all", query).filter(
        (item) =>
          (!scope || (item.category === "runtime") === (scope === "runtime")) &&
          (!kind || kind === item.kind),
      );
      return {
        total: matches.length,
        assets: matches
          .slice(offset, offset + limit)
          .map(({ id, name, kind, category, bytes }) => ({ id, name, kind, category, bytes })),
      };
    },
    open_asset: ({ id, compareId, edit = false }) => {
      const asset = catalog?.assets.find((a) => a.id === id);
      if (!asset) throw new Error("Unknown asset ID");
      if (
        compareId !== undefined &&
        (edit || compareId === id || !catalog?.assets.some((a) => a.id === compareId))
      )
        throw new Error("Comparison requires a different valid ID in preview mode");
      if (edit && asset.relativePath.toLowerCase().endsWith(".svg"))
        throw new Error("Vector images are read-only");
      resetFilters();
      setRuntime(asset.category === "runtime");
      setSelectedId(asset.id);
      setReferenceId(compareId ?? null);
      openToolView(null, edit);
      return { id, compareId, editing: edit, kind: asset.kind };
    },
    open_map: ({ level, room, view, edit = false, layout = false, ...options }) => {
      if (!level) throw new Error("Missing level");
      if ((layout && !edit) || (edit && (view === "walk" || Object.keys(options).length)))
        throw new Error("Map editing supports room, layout and plan or overview only");
      if (room && !locations(level).some((r) => r.id === room)) throw new Error("Unknown map room");
      const route = {
        level,
        layout,
        room: room ?? (level === "skyport" ? locations(level)[0].id : ""),
        view: view ?? (edit ? "plan" : "overview"),
        ...options,
      };
      openToolView(route, edit);
      return { route, editing: edit };
    },
  });
  const library = (
    <Sidebar
      catalog={catalog}
      scope={scope}
      runtime={runtime}
      onRuntimeChange={(value) => {
        setRuntime(value);
        setCategory("all");
        setQuery("");
      }}
      assets={filtered}
      selectedId={selected?.id}
      category={category}
      query={query}
      loading={loading}
      search={search}
      order={order}
      setOrder={(order) => setPreferences((prev) => ({ ...prev, order }))}
      compact={compact}
      setCompact={(compact) => setPreferences((prev) => ({ ...prev, compact }))}
      favorites={favorites}
      favoritesOnly={favoritesOnly}
      onFavoritesOnly={setFavoritesOnly}
      onFavorite={(id) =>
        setPreferences((prev) => ({
          ...prev,
          favorites: prev.favorites.includes(id)
            ? prev.favorites.filter((key) => key !== id)
            : [...prev.favorites, id],
        }))
      }
      onStep={step}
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
  const canEdit = !!map || !!(selected && !selected.relativePath.toLowerCase().endsWith(".svg"));
  if (editing && canEdit)
    return (
      <MessagesContext.Provider value={t}>
        <div className="workspace">
          <Suspense
            fallback={
              <div className="empty" role="status">
                {t.loading}
              </div>
            }
          >
            <Editor
              key={map ? "office" : activeId}
              asset={selected}
              map={map}
              onLayout={(next) => setMap(next)}
              onClose={() => {
                setEditing(false);
                if (map?.layout) setMap({ ...map, layout: false });
              }}
            />
          </Suspense>
        </div>
      </MessagesContext.Provider>
    );
  const details = <Inspector key={selected?.id} asset={selected} />;

  return (
    <MessagesContext.Provider value={t}>
      <div className="workspace">
        {transfer && catalog && (
          <TransferDialog
            assets={catalog.assets}
            current={activeId}
            favorites={favorites}
            onImport={addFiles}
            onVersion={manageVersion}
            onCreate={create}
            close={() => setTransfer(false)}
          />
        )}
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
            className="icon transfer-button"
            title={t.editor.archive}
            disabled={!catalog}
            onClick={() => setTransfer(true)}
          >
            <FolderInput />
          </button>
          <button
            className="map-switch"
            title={map ? t.map.assets : targetMap ? t.openMap : t.map.maps}
            onClick={() => {
              if (map) lastMap.current = { asset: activeId, route: map };
              const saved = lastMap.current;
              const next = map
                ? null
                : saved && saved.asset === activeId
                  ? saved.route
                  : (targetMap ?? saved?.route ?? readMap("#map=office"));
              window.history.pushState(
                null,
                "",
                next ? mapHash(next) : activeId ? viewHash(activeId, other?.id) : "#",
              );
              setMap(next);
            }}
          >
            {map ? <Boxes /> : <MapIcon />}
            <span>{map ? t.map.assets : targetMap ? t.openMap : t.map.maps}</span>
          </button>
          {canEdit && (
            <button
              className="edit-entry"
              title={t.editor.edit}
              onClick={() => {
                // Manual editing starts in plan view. The preview defaults to overview when omitted.
                if (map?.view === "overview") setMap({ ...map, view: undefined });
                setEditing(true);
              }}
            >
              <Pencil />
              <span>{t.editor.edit}</span>
            </button>
          )}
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
            <CopyButton key={hash} hash={hash} />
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
              {error !== null && catalog && (
                <div className="missing" role="alert">
                  {t.loadFailed}
                  <button onClick={() => void loadCatalog()}>{t.retry}</button>
                  <button className="icon" title={t.keepViewing} onClick={() => setError(null)}>
                    <X />
                  </button>
                </div>
              )}
              {missing && (
                <div className="missing" role="alert">
                  {t.linkUnavailable}
                  <button className="icon" title={t.dismiss} onClick={() => setMissing(false)}>
                    <X />
                  </button>
                </div>
              )}
              <div className={other ? "stage comparing" : "stage"}>
                {error !== null && !catalog ? (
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
                        {favoritesOnly || category !== "all" || query ? (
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
                          <button className="icon" title={t.swap} onClick={swapComparison}>
                            <ArrowLeftRight />
                          </button>
                        </div>
                      )}
                      <Preview
                        asset={selected}
                        link={link}
                        onGame={
                          runtimeActor
                            ? () => {
                                resetFilters();
                                setRuntime(true);
                                setSelectedId(runtimeActor.id);
                              }
                            : undefined
                        }
                      />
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
                  <CopyButton key={hash} hash={hash} />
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
                        : t.touchZoom}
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
