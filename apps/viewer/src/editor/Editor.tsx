import { ModelTools } from "./ModelTools.tsx";
import { ImageEditor } from "./ImageEditor.tsx";
import { LayoutEditor } from "./LayoutEditor.tsx";
import { validateText } from "./validate.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Box, Palette, FileText } from "lucide-react";
import { useWebTools, transformPatch } from "../webmcp.ts";
import { displayName } from "../library.ts";
import { draftKey } from "../drafts.ts";
import { assetUrl } from "../api.ts";
import { GlbViewport } from "../components/GlbViewport.tsx";
import { useMessages } from "../i18n.ts";
import { EditorBar, Slider, TransformControls, useDraft } from "./Controls.tsx";
import {
  initialModel,
  validModel,
  writeModel,
  checkTexture,
  type Joint,
  type Finish,
  type Surface,
} from "./model.ts";
import type { MapRoute } from "../maps/mapScene.ts";
import { OfficeEditor } from "./OfficeEditor.tsx";
import "./editor.css";

interface AssetProps {
  asset: AssetEntry;
  onClose: () => void;
}

function ModelEditor({ asset, onClose }: AssetProps) {
  const t = useMessages().editor;
  const [source, setSource] = useState<{
    bytes: ArrayBuffer;
    surfaces: Surface[];
    nodes: Joint[];
  }>();
  const onSource = useCallback(
    (bytes: ArrayBuffer, surfaces: Surface[], nodes: Joint[]) =>
      setSource({ bytes, surfaces, nodes }),
    [],
  );
  const { current, change, controls } = useDraft(draftKey(asset), initialModel, validModel);
  const [cursor, seek] = useState<number>();
  const [nodeId, setNodeId] = useState<number>();
  const [imageError, setImageError] = useState(false);
  const latest = useRef(current);
  latest.current = current;
  const joint = source?.nodes.find((n) => n.id === nodeId) ?? source?.nodes[0];
  const angle = (joint && current.pose?.[joint.id]) || { x: 0, y: 0, z: 0 };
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
  function setPose(
    id: number,
    axes: Partial<typeof angle>,
    duration = current.duration,
    clear = false,
    group = "",
  ) {
    if (!source?.nodes.some((n) => n.id === id)) throw new Error("Unknown node");
    const pose = { ...current.pose };
    if (clear) delete pose[id];
    else pose[id] = { ...(pose[id] ?? { x: 0, y: 0, z: 0 }), ...axes };
    const next = {
      ...current,
      pose,
      duration: Object.keys(pose).length && duration ? duration : undefined,
    };
    if (!validModel(next)) throw new Error("Invalid rotation or duration");
    setNodeId(id);
    change(next, group);
    return { pose, duration: next.duration };
  }
  async function setTexture(id: number, data?: string, signal?: AbortSignal) {
    if (!source?.surfaces.some((m) => m.id === id)) throw new Error("Unknown material");
    if (data !== undefined) await checkTexture(data);
    signal?.throwIfAborted();
    if (latest.current !== current) throw new Error("Draft changed during import");
    setMaterial(id);
    change({
      ...current,
      materials: { ...current.materials, [id]: { ...current.materials[id], texture: data } },
    });
    setImageError(false);
    return { materialId: id, replaced: !!data };
  }
  useWebTools({
    pose: ({ id, node, duration, clear, ...axes }) => {
      if (id !== asset.id || node === undefined) throw new Error("Incorrect model or node");
      return setPose(node, axes, duration, clear);
    },
    texture: ({ id, materialId, data }, signal) => {
      if (id !== asset.id || materialId === undefined)
        throw new Error("Incorrect model or material");
      return setTexture(materialId, data, signal);
    },
    model: () => ({
      id: asset.id,
      ready: !!source,
      nodes: source?.nodes,
      pose: current.pose,
      duration: current.duration,
      transform: {
        x: current.x,
        y: current.y,
        z: current.z,
        yaw: current.yaw,
        scale: current.scale,
      },
      surfaces: source?.surfaces.map((s) => ({
        ...s,
        ...current.materials[s.id],
        texture: !!current.materials[s.id]?.texture,
      })),
    }),
    edit_model: ({ id, materialId, color, roughness, metalness, ...fields }) => {
      if (!source || id !== asset.id)
        throw new Error("Open the requested model and wait for kaji_model readiness");
      const patch = transformPatch(fields);
      let materials = current.materials;
      if (color !== undefined || roughness !== undefined || metalness !== undefined) {
        const target = source.surfaces.find((s) => s.id === materialId);
        if (
          !target ||
          (roughness !== undefined && target.roughness === undefined) ||
          (metalness !== undefined && target.metalness === undefined)
        )
          throw new Error("Unknown material or unsupported property");
        if (color !== undefined && !/^#[\da-f]{6}$/i.test(color))
          throw new Error("Expected #RRGGBB");
        const finish = { ...materials[target.id] };
        if (color !== undefined) finish.color = color;
        if (roughness !== undefined) finish.roughness = roughness;
        if (metalness !== undefined) finish.metalness = metalness;
        materials = { ...materials, [target.id]: finish };
        setMaterial(target.id);
      } else if (materialId !== undefined || !Object.keys(patch).length)
        throw new Error("Supply a transform or material changes");
      change({ ...current, ...patch, materials });
      return {
        id,
        patch,
        material: materialId === undefined ? undefined : materials[materialId],
      };
    },
  });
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
          <GlbViewport asset={asset} edit={{ ...current, cursor }} onSource={onSource} />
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
          {surface && (
            <details className="advanced">
              <summary>{t.texture}</summary>
              <fieldset>
                <input
                  type="file"
                  aria-label={t.texture}
                  accept="image/png,image/jpeg"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    if (f.size > 3145728) {
                      setImageError(true);
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () =>
                      void setTexture(surface.id, reader.result as string).catch(() =>
                        setImageError(true),
                      );
                    reader.onerror = () => setImageError(true);
                    reader.readAsDataURL(f);
                  }}
                />
                {finish?.texture && (
                  <button className="add-item" onClick={() => void setTexture(surface.id)}>
                    {t.reset}
                  </button>
                )}
                {imageError && <p role="alert">{t.invalidFile}</p>}
              </fieldset>
            </details>
          )}
          {joint && (
            <details className="advanced">
              <summary>
                {t.joint} · {t.animation}
              </summary>
              <fieldset>
                <select
                  aria-label={t.joint}
                  value={joint.id}
                  onChange={(e) => setNodeId(Number(e.target.value))}
                >
                  {source?.nodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.bone ? "◇ " : ""}
                      {node.name} · {node.id}
                    </option>
                  ))}
                </select>
                {(["x", "y", "z"] as const).map((k) => (
                  <Slider
                    key={joint.id + k}
                    label={k.toUpperCase() + " (°)"}
                    min={-180}
                    max={180}
                    step={1}
                    value={angle[k]}
                    change={(v) =>
                      setPose(joint.id, { [k]: v }, current.duration, false, "pose" + joint.id + k)
                    }
                  />
                ))}
                <label className="snap-toggle">
                  <input
                    type="checkbox"
                    checked={!!current.duration}
                    onChange={(e) => setPose(joint.id, {}, e.target.checked ? 2 : 0)}
                  />
                  {t.animation}
                </label>
                {current.duration && (
                  <Slider
                    label={t.duration}
                    min={0.1}
                    max={60}
                    step={0.1}
                    value={current.duration}
                    change={(v) => setPose(joint.id, {}, v, false, "duration")}
                  />
                )}
                {current.pose?.[joint.id] && (
                  <button
                    className="add-item"
                    onClick={() => setPose(joint.id, {}, current.duration, true)}
                  >
                    {t.reset}
                  </button>
                )}
              </fieldset>
            </details>
          )}
          {source && (
            <ModelTools
              id={asset.id}
              edit={current}
              update={change}
              bytes={source.bytes}
              nodes={source.nodes}
              joint={joint}
              choose={setNodeId}
              cursor={cursor}
              seek={seek}
            />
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
  useWebTools({
    read_text: ({ offset = 0, length = 4000 }) => ({
      id: asset.id,
      length: current.length,
      offset,
      text: current.slice(offset, offset + length),
    }),
    edit_text: ({ id, find, replacement }) => {
      if (id !== asset.id || !find || replacement === undefined || replacement.length > 64000)
        throw new Error("Expected active ID, nonempty find and replacement up to 64000 characters");
      const at = current.indexOf(find);
      if (at < 0 || at !== current.lastIndexOf(find))
        throw new Error("Text must match exactly once");
      const next = current.slice(0, at) + replacement + current.slice(at + find.length);
      if (!next.trim() || next === current)
        throw new Error("Edit must change the file and leave content");
      const problem = validateText(filename, next);
      if (problem) throw new Error(t[problem]);
      change(next);
      return { id, offset: at, length: next.length };
    },
  });
  const problem = validateText(filename, current);
  const error = problem ? t[problem] : "";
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
  onLayout,
  onClose,
}: {
  asset?: AssetEntry;
  map: MapRoute | null;
  onLayout: (map: MapRoute) => void;
  onClose: () => void;
}) {
  if (map)
    return map.layout || map.level === "skyport" ? (
      <LayoutEditor map={map} onLayout={onLayout} onClose={onClose} />
    ) : (
      <OfficeEditor map={map} onLayout={onLayout} onClose={onClose} />
    );
  if (!asset) return null;
  if (asset.kind === "image") return <ImageEditor asset={asset} onClose={onClose} />;
  return asset.kind === "text" ? (
    <FileEditor asset={asset} onClose={onClose} />
  ) : (
    <ModelEditor asset={asset} onClose={onClose} />
  );
}
