import { storageKey } from "../drafts.ts";
import {
  Upload,
  ArrowLeft,
  Download,
  Undo2,
  Redo2,
  RotateCcw,
  HardDrive,
  Check,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { useMessages } from "../i18n.ts";
import { useWebTools } from "../webmcp.ts";
import type { Transform } from "./model.ts";

export function useDraft<T>(id: string, initial: T, valid: (value: T) => boolean) {
  const key = storageKey(id);
  const [saved, setSaved] = useState(true);
  const [history, set] = useState(() => {
    let current = initial;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const data = JSON.parse(raw);
        if (valid(data)) current = data;
      }
    } catch {
      /* Browser storage is optional. */
    }
    return { past: [] as T[], current, future: [] as T[], group: "", at: 0 };
  });
  const { past, current, future } = history;
  useEffect(() => {
    try {
      if (current === initial) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(current));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }, [key, current, initial]);
  function change(next: T, group = "") {
    const now = Date.now();
    set((h) => ({
      past:
        group && h.group === group && now - h.at < 650 ? h.past : [...h.past.slice(-59), h.current],
      current: next,
      future: [],
      group,
      at: now,
    }));
  }
  function undo() {
    set((h) =>
      !h.past.length
        ? h
        : {
            past: h.past.slice(0, -1),
            current: h.past.at(-1)!,
            future: [h.current, ...h.future],
            group: "",
            at: 0,
          },
    );
  }
  function redo() {
    set((h) =>
      !h.future.length
        ? h
        : {
            past: [...h.past, h.current],
            current: h.future[0],
            future: h.future.slice(1),
            group: "",
            at: 0,
          },
    );
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  return {
    current,
    change,
    controls: {
      draftId: id,
      undo,
      redo,
      hasUndo: past.length > 0,
      hasRedo: future.length > 0,
      reset: () => change(initial),
      changed: current !== initial,
      saved,
    },
  };
}
export function EditorBar({
  title,
  filename,
  onClose,
  controls,
  exportFile,
  importFile,
  disabled = false,
}: {
  title: string;
  filename: string;
  onClose: () => void;
  controls: ReturnType<typeof useDraft>["controls"];
  importFile?: (data: unknown) => void;
  exportFile: () => Promise<Blob> | Blob;
  disabled?: boolean;
}) {
  const t = useMessages().editor;
  const [state, setState] = useState<"idle" | "busy" | "failed" | "done" | "invalid">("idle");
  useEffect(() => {
    if (state === "done") {
      const id = setTimeout(() => setState("idle"), 1600);
      return () => clearTimeout(id);
    }
  }, [state]);
  const fileInput = useRef<HTMLInputElement>(null);
  function restore(text: string) {
    if (!importFile || text.length > 4 * 1024 * 1024) throw new Error("Invalid map input");
    importFile(JSON.parse(text));
    setState("idle");
    return { draftId: controls.draftId, restored: true };
  }
  useWebTools(
    importFile
      ? {
          import_scene: ({ draftId, text }) => {
            if (draftId !== controls.draftId) throw new Error("Check the active draft ID");
            return restore(text!);
          },
        }
      : {},
  );
  async function download(signal?: AbortSignal) {
    setState("busy");
    try {
      const data = await exportFile();
      if (signal?.aborted) {
        setState("idle");
        return false;
      }
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setState("done");
      return true;
    } catch {
      setState("failed");
      return false;
    }
  }
  useWebTools({
    draft: () => ({
      draftId: controls.draftId,
      filename,
      changed: controls.changed,
      saved: controls.saved,
      canUndo: controls.hasUndo,
      canRedo: controls.hasRedo,
      canExport: !disabled && state !== "busy",
    }),
    history: ({ draftId, action }) => {
      if (draftId !== controls.draftId || !action) throw new Error("Check the active draft ID");
      if (
        action === "undo"
          ? !controls.hasUndo
          : action === "redo"
            ? !controls.hasRedo
            : !controls.changed
      )
        throw new Error("No edit to " + action);
      controls[action]();
      return { filename, action };
    },
    export: async ({ draftId }, signal) => {
      if (draftId !== controls.draftId || disabled || state === "busy")
        throw new Error("Check kaji_draft for the draft ID and export readiness");
      if (!(await download(signal))) throw new Error("Export canceled or failed");
      return { filename, downloadRequested: true };
    },
  });
  return (
    <header className="edit-bar">
      <button className="icon" title={t.back} onClick={onClose}>
        <ArrowLeft />
      </button>
      <strong>{title}</strong>
      <span className="edit-filename truncate">{filename}</span>
      {controls.changed && (
        <span
          className={controls.saved ? "draft" : "draft alert"}
          title={controls.saved ? t.local : t.unsaved}
        >
          <HardDrive />
          {controls.saved ? t.draft : t.unsaved}
        </span>
      )}
      <div className="edit-actions">
        {importFile && (
          <>
            <input
              hidden
              ref={fileInput}
              type="file"
              accept=".json,.yaml"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  if (file.size > 4 * 1024 * 1024) throw new Error();
                  restore(await file.text());
                } catch {
                  setState("invalid");
                }
              }}
            />
            <button
              title={t.importFiles}
              className="icon"
              onClick={() => fileInput.current?.click()}
            >
              <Upload />
            </button>
          </>
        )}
        <button
          className="icon"
          title={t.undo}
          onClick={controls.undo}
          disabled={!controls.hasUndo}
        >
          <Undo2 />
        </button>
        <button
          className="icon"
          title={t.redo}
          onClick={controls.redo}
          disabled={!controls.hasRedo}
        >
          <Redo2 />
        </button>
        <button
          className="icon"
          title={t.reset}
          onClick={controls.reset}
          disabled={!controls.changed}
        >
          <RotateCcw />
        </button>
        <button
          className="download"
          title={t.copy}
          disabled={disabled || state === "busy"}
          onClick={() => void download()}
        >
          {state === "done" ? <Check /> : <Download />}
          {t.export}
        </button>
      </div>
      {state === "invalid" && <span role="alert">{t.invalidFile}</span>}
      {state === "failed" && <span role="alert">{t.failed}</span>}
    </header>
  );
}

function Numeric({
  label,
  value,
  min,
  max,
  step,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  change: (v: number) => void;
}) {
  const formatted = String(Number(value.toFixed(4)));
  const [text, setText] = useState(formatted);
  useEffect(() => setText(formatted), [formatted]);
  return (
    <input
      aria-label={label}
      type="number"
      step={step}
      min={min}
      max={max}
      value={text}
      onBlur={() => setText(formatted)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onChange={(e) => {
        const v = e.currentTarget.valueAsNumber;
        setText(e.currentTarget.value);
        if (Number.isFinite(v) && v >= min && v <= max) change(v);
      }}
    />
  );
}
export function Slider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  change,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  change: (v: number) => void;
}) {
  return (
    <div className="edit-slider">
      <span>{label}</span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
      <Numeric {...{ label, value, min, max, step, change }} />
    </div>
  );
}
export function TransformControls({
  value,
  update,
  disabled = false,
}: {
  value: Transform;
  update: (patch: Partial<Transform>, key: string) => void;
  disabled?: boolean;
}) {
  const t = useMessages().editor;
  return (
    <fieldset disabled={disabled}>
      <legend>{t.transform}</legend>
      <div className="axis-label">{t.position}</div>
      <div className="edit-axes">
        {(["x", "y", "z"] as const).map((axis) => (
          <label key={axis}>
            <b>{axis.toUpperCase()}</b>
            <Numeric
              label={axis.toUpperCase()}
              value={value[axis]}
              min={-100}
              max={100}
              step={0.05}
              change={(v) => update({ [axis]: v }, axis)}
            />
          </label>
        ))}
      </div>
      <Slider
        label={t.rotation + " Y (°)"}
        min={-360}
        max={360}
        step={1}
        value={(value.yaw * 180) / Math.PI}
        change={(v) => update({ yaw: (v * Math.PI) / 180 }, "yaw")}
      />
      <Slider
        label={t.scale}
        min={0.01}
        max={5}
        value={value.scale}
        change={(scale) => update({ scale }, "scale")}
      />
    </fieldset>
  );
}
