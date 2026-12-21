import { pairStudio, studioCode } from "./pairing.ts";
import { versions } from "./vault.ts";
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
  onVersion,
  onCreate,
  close,
}: {
  assets: AssetEntry[];
  current?: string;
  favorites: string[];
  onImport: (files: File[], signal: AbortSignal) => Promise<unknown>;
  onVersion: (id: string, action: string, key?: string) => Promise<unknown>;
  onCreate: (name: string) => Promise<unknown>;
  close: () => void;
}) {
  const t = useMessages();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<"transfer" | "create" | "versions">("transfer");
  const [name, setName] = useState("Untitled.glb");
  const [items, update] = useState<Awaited<ReturnType<typeof versions>>>([]);
  const entry = assets.find((a) => a.id === current);
  async function manage(action: string, key?: string) {
    setError("");
    setBusy(true);
    try {
      if (action === "new") {
        await onCreate(name);
        return;
      }
      if (!entry) return;
      if (action !== "list") await onVersion(entry.id, action, key);
      if (action !== "restore") {
        update(await versions(entry));
        setTab("versions");
      }
    } catch {
      setError(t.editor.invalidFile);
    } finally {
      setBusy(false);
    }
  }
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [edited, setEdited] = useState(true);
  const [scenes, setScenes] = useState(false);
  const [selected, setSelected] = useState(new Set(current ? [current] : []));
  const [code, setCode] = useState(() => studioCode());
  const [pair, setPair] = useState("");
  const [result, showResult] = useState("");
  const [replace, target] = useState("");
  const single =
    !scenes && selected.size === 1 ? assets.find((a) => selected.has(a.id)) : undefined;
  async function sync(action: "check" | "save" | "publish") {
    setBusy(true);
    setError("");
    showResult("");
    try {
      const plan = await (
        await import("./transfer.ts")
      ).syncStudio(
        action,
        assets.filter((a) => selected.has(a.id)),
        edited,
        scenes,
        undefined,
        (single && replace) || undefined,
      );
      showResult(
        (plan.revision
          ? t.editor.done + " · " + plan.revision.slice(0, 8)
          : t.editor.changedFiles + " · " + plan.files.length) +
          " " +
          plan.files.join(", "),
      );
    } catch (e) {
      setError(
        e instanceof Error && e.message === "branch"
          ? t.editor.branchError
          : e instanceof Error && e.message === "target"
            ? t.editor.replaceFile
            : e instanceof TypeError
              ? t.editor.runLocal
              : t.editor.invalidFile,
      );
    } finally {
      setBusy(false);
    }
  }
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
    target("");
    showResult("");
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
      <div className="transfer-tabs">
        <button aria-pressed={tab === "transfer"} onClick={() => setTab("transfer")}>
          {t.editor.importFiles} / {t.editor.export}
        </button>
        <button aria-pressed={tab === "create"} onClick={() => setTab("create")}>
          {t.editor.create}
        </button>
        <button
          aria-pressed={tab === "versions"}
          disabled={!entry || busy}
          onClick={() => void manage("list")}
        >
          {t.editor.history}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {tab === "create" ? (
        <form
          className="new-asset"
          onSubmit={(e) => {
            e.preventDefault();
            void manage("new");
          }}
        >
          <input
            aria-label={t.editor.create}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="transfer-options">
            {["glb", "png", "json", "yaml", "txt", "md"].map((ext) => (
              <button
                key={ext}
                type="button"
                aria-pressed={name.endsWith("." + ext)}
                onClick={() => setName(name.replace(/\.[^.]+$/, "") + "." + ext)}
              >
                {ext.toUpperCase()}
              </button>
            ))}
          </div>
          <button className="transfer-save" disabled={busy}>
            {t.editor.create}
          </button>
        </form>
      ) : tab === "versions" ? (
        <>
          <strong className="truncate">{entry?.relativePath}</strong>
          <button className="transfer-save" disabled={busy} onClick={() => void manage("save")}>
            {t.editor.saveVersion}
          </button>
          <div className="transfer-list">
            {items.map((v) => (
              <div key={v.key} className="version-row">
                <time>{new Date(v.time).toLocaleString()}</time>
                <button
                  disabled={!v.available || busy}
                  onClick={() => void manage("restore", v.key)}
                >
                  {t.editor.restore}
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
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
            <small>{t.editor.localFile}</small>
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
              <input
                type="checkbox"
                checked={edited}
                onChange={(e) => setEdited(e.target.checked)}
              />
              {t.editor.includeDrafts}
            </label>
            <label>
              <input
                type="checkbox"
                checked={scenes}
                onChange={(e) => setScenes(e.target.checked)}
              />
              {t.editor.includeScenes}
            </label>
          </div>

          <button
            className="transfer-save"
            disabled={busy || (!scenes && !selected.size)}
            aria-busy={busy}
            onClick={() => void run()}
          >
            <Download />
            {t.editor.pack} · {selected.size} {busy ? "…" : "ZIP"}
          </button>
          <details className="studio-sync">
            <summary>Kaji Studio</summary>
            {!code ? (
              <>
                <small>{t.editor.runLocal}</small>
                <div className="transfer-filter">
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={t.editor.pair}
                    aria-label={t.editor.pair}
                    value={pair}
                    onChange={(e) => setPair(e.target.value)}
                  />
                  <button
                    disabled={!pair.trim()}
                    onClick={() => {
                      pairStudio(pair.trim());
                      setCode(pair.trim());
                      setPair("");
                    }}
                  >
                    {t.editor.connect}
                  </button>
                </div>
              </>
            ) : (
              <>
                {single && (
                  <select
                    value={replace}
                    aria-label={t.editor.replaceFile}
                    onChange={(e) => target(e.target.value)}
                  >
                    <option value="">{t.editor.newEntry}</option>
                    {assets
                      .filter(
                        (a) =>
                          a.kind === single.kind &&
                          !a.id.startsWith("imports/") &&
                          a.id !== single.id,
                      )
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.relativePath}
                        </option>
                      ))}
                  </select>
                )}
                <div className="transfer-options">
                  {(["check", "save", "publish"] as const).map((action) => (
                    <button
                      key={action}
                      disabled={busy || (!selected.size && !scenes)}
                      onClick={() => void sync(action)}
                    >
                      {action === "check"
                        ? t.editor.previewWrite
                        : action === "save"
                          ? t.editor.repo
                          : t.editor.publish}
                    </button>
                  ))}
                  {!import.meta.env.KAJI_STUDIO && (
                    <button
                      onClick={() => {
                        pairStudio("");
                        setCode("");
                      }}
                    >
                      {t.editor.disconnect}
                    </button>
                  )}
                </div>
              </>
            )}
            {busy && <small>{t.editor.saving}</small>}
            {result && <p role="status">{result}</p>}
          </details>
        </>
      )}
    </dialog>
  );
}
