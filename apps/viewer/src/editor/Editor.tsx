import { useCallback, useEffect, useState } from "react";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Box, Palette, FileText } from "lucide-react";
import { displayName } from "../library.ts";
import { assetUrl } from "../api.ts";
import { GlbViewport } from "../components/GlbViewport.tsx";
import { useMessages } from "../i18n.ts";
import { EditorBar, Slider, TransformControls, useDraft } from "./Controls.tsx";
import { initialModel, validModel, writeModel, type Finish, type Surface } from "./model.ts";
import type { MapRoute } from "../maps/mapScene.ts";
import { OfficeEditor } from "./OfficeEditor.tsx";
import "./editor.css";

interface AssetProps {
  asset: AssetEntry;
  onClose: () => void;
}
function draftKey(asset: AssetEntry) {
  return asset.id + "." + (asset.contentHash ?? asset.modifiedAt);
}

function ModelEditor({ asset, onClose }: AssetProps) {
  const t = useMessages().editor;
  const [source, setSource] = useState<{ bytes: ArrayBuffer; surfaces: Surface[] }>();
  const onSource = useCallback(
    (bytes: ArrayBuffer, surfaces: Surface[]) => setSource({ bytes, surfaces }),
    [],
  );
  const { current, change, controls } = useDraft(draftKey(asset), initialModel, validModel);
  const [material, setMaterial] = useState<number>();
  const surface = source?.surfaces.find((s) => s.id === material) ?? source?.surfaces[0];
  const finish = surface && { ...surface, ...current.materials[surface.id] };
  function update(patch: Finish) {
    if (!surface) return;
    const id = surface.id;
    change(
      {
        ...current,
        materials: { ...current.materials, [id]: { ...current.materials[id], ...patch } },
      },
      "mat." + id + "." + Object.keys(patch)[0],
    );
  }
  return (
    <>
      <EditorBar
        title={t.modelTitle}
        filename={asset.relativePath.split("/").pop()!}
        onClose={onClose}
        controls={controls}
        disabled={!source}
        exportFile={async () =>
          new Blob([await writeModel(new Uint8Array(source!.bytes), current)], {
            type: "model/gltf-binary",
          })
        }
      />
      <div className="edit-workarea">
        <div className="edit-stage preview">
          <GlbViewport asset={asset} edit={current} onSource={onSource} />
        </div>
        <aside className="edit-panel">
          <h2>
            <Box />
            {displayName(asset.name)}
          </h2>
          <TransformControls
            value={current}
            update={(patch, key) => change({ ...current, ...patch }, key)}
          />
          {surface && finish && (
            <fieldset>
              <legend>
                <Palette />
                {t.material}
              </legend>
              <select
                value={surface.id}
                aria-label={t.material}
                onChange={(e) => setMaterial(Number(e.target.value))}
              >
                {source?.surfaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id + 1} · {s.name || t.material}
                  </option>
                ))}
              </select>
              <label className="tint">
                {t.tint}
                <code>{finish.color}</code>
                <input
                  type="color"
                  value={finish.color}
                  onChange={(e) => update({ color: e.target.value })}
                />
              </label>
              {finish.roughness !== undefined && (
                <Slider
                  label={t.roughness}
                  value={finish.roughness}
                  change={(roughness) => update({ roughness })}
                />
              )}
              {finish.metalness !== undefined && (
                <Slider
                  label={t.metallic}
                  value={finish.metalness}
                  change={(metalness) => update({ metalness })}
                />
              )}
            </fieldset>
          )}
          <p>{t.original}</p>
        </aside>
      </div>
    </>
  );
}

function DocumentEditor({ asset, onClose, text }: AssetProps & { text: string }) {
  const t = useMessages().editor;
  const { current, change, controls } = useDraft(
    draftKey(asset),
    text,
    (v) => typeof v === "string",
  );
  const filename = asset.relativePath.split("/").pop()!;
  let error = "";
  if (filename.endsWith(".json")) {
    try {
      JSON.parse(current);
    } catch {
      error = t.invalid;
    }
  }
  return (
    <>
      <EditorBar
        title={t.fileTitle}
        filename={filename}
        controls={controls}
        onClose={onClose}
        disabled={!!error || !current.trim()}
        exportFile={() => new Blob([current], { type: "text/plain;charset=utf-8" })}
      />
      <textarea
        className="edit-document"
        aria-label={filename}
        spellCheck={false}
        autoCapitalize="off"
        value={current}
        onChange={(e) => change(e.target.value, "typing")}
      />
      <footer className="edit-status">
        <FileText />
        {filename}
        {error && <span role="alert">{error}</span>}
      </footer>
    </>
  );
}

function FileEditor(props: AssetProps) {
  const t = useMessages();
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetch(assetUrl(props.asset), { signal })
      .then((r) => {
        if (!r.ok) throw new Error(r.statusText);
        return r.text();
      })
      .then((value) => {
        if (!signal.aborted) setText(value);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [props.asset, attempt]);
  if (text === undefined)
    return (
      <div className="empty">
        <button onClick={props.onClose}>{t.editor.back}</button>
        {failed ? (
          <button
            onClick={() => {
              setFailed(false);
              retry((n) => n + 1);
            }}
          >
            {t.retry}
          </button>
        ) : (
          t.loading
        )}
      </div>
    );
  return <DocumentEditor {...props} text={text} />;
}

export default function Editor({
  asset,
  map,
  onClose,
}: {
  asset?: AssetEntry;
  map: MapRoute | null;
  onClose: () => void;
}) {
  if (map) return <OfficeEditor map={map} onClose={onClose} />;
  if (!asset) return null;
  return asset.kind === "text" ? (
    <FileEditor asset={asset} onClose={onClose} />
  ) : (
    <ModelEditor asset={asset} onClose={onClose} />
  );
}
