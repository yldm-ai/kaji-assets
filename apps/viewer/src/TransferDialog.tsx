import type { AssetEntry } from "@kaji-assets/catalog/types";
import { useEffect, useState, useRef } from "react";
import { Download, Upload, X, Star } from "lucide-react";
import { useMessages } from "./i18n.ts";
import { filterAssets } from "./library.ts";

export function TransferDialog({
  assets,
  current,
  favorites,
  onImport,
  close,
}: {
  assets: AssetEntry[];
  current?: string;
  favorites: string[];
  onImport: (files: File[], signal: AbortSignal) => Promise<unknown>;
  close: () => void;
}) {
  const t = useMessages();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [edited, setEdited] = useState(true);
  const [scenes, setScenes] = useState(false);
  const [selected, setSelected] = useState(new Set(current ? [current] : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const task = useRef<AbortController | null>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      task.current?.abort();
      dialog.close();
    };
  }, []);
  const matches = filterAssets(assets, "all", query).filter(
    (a) => !only || favorites.includes(a.id),
  );
  const all = matches.length > 0 && matches.every((a) => selected.has(a.id));
  function select(items: AssetEntry[], add: boolean) {
    const ids = new Set(selected);
    for (const { id } of items)
      if (add) ids.add(id);
      else ids.delete(id);
    setSelected(ids);
  }
  async function run(files?: File[]) {
    if (busy) return;
    setError("");
    setBusy(true);
    task.current = new AbortController();
    const { signal } = task.current;
    try {
      if (files) await onImport(files, signal);
      else
        await (
          await import("./transfer.ts")
        ).exportAssets(
          assets.filter((a) => selected.has(a.id)),
          edited,
          scenes,
          signal,
        );
    } catch (e) {
      if (!signal.aborted)
        setError(
          e instanceof Error && e.message === "No files to export"
            ? t.editor.emptyZip
            : t.editor.invalidFile,
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog className="transfer" ref={ref} aria-labelledby="transfer-title" onCancel={close}>
      <header>
        <h2 id="transfer-title">{t.editor.archive}</h2>
        <button className="icon" title={t.editor.closeTransfer} onClick={close}>
          <X />
        </button>
      </header>
      <div className="transfer-input">
        <input
          type="file"
          multiple
          hidden
          ref={input}
          accept=".zip,.glb,.png,.jpg,.jpeg,.webp,.svg,.json,.yaml,.yml,.txt,.md"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void run(files);
          }}
        />
        <button disabled={busy} onClick={() => input.current?.click()}>
          <Upload />
          {t.editor.importFiles}
        </button>
        <small>{t.editor.inTab}</small>
      </div>
      <div className="transfer-filter">
        <input
          type="search"
          aria-label={t.search}
          placeholder={t.search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          className="icon"
          title={t.favorites}
          aria-pressed={only}
          onClick={() => setOnly(!only)}
        >
          <Star />
        </button>
        <button disabled={!matches.length} onClick={() => select(matches, !all)}>
          {all ? t.editor.unselect : t.all} · {matches.length}
        </button>
      </div>
      <div className="transfer-list">
        {matches.map((a) => (
          <label key={a.id} title={a.relativePath}>
            <input
              type="checkbox"
              checked={selected.has(a.id)}
              onChange={(e) => select([a], e.target.checked)}
            />
            <span className="truncate" dir="rtl">
              <bdi>{a.relativePath}</bdi>
            </span>
          </label>
        ))}
        {!matches.length && t.noMatch}
      </div>
      <div className="transfer-options">
        <label>
          <input type="checkbox" checked={edited} onChange={(e) => setEdited(e.target.checked)} />
          {t.editor.includeDrafts}
        </label>
        <label>
          <input type="checkbox" checked={scenes} onChange={(e) => setScenes(e.target.checked)} />
          {t.editor.includeScenes}
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <button
        className="transfer-save"
        disabled={busy || (!scenes && !selected.size)}
        aria-busy={busy}
        onClick={() => void run()}
      >
        <Download />
        {t.editor.pack} · {selected.size} {busy ? "…" : "ZIP"}
      </button>
    </dialog>
  );
}
