import { useState } from "react";
import { useMessages } from "../i18n.ts";
import { useWebTools, type MeshInput, type TimelineInput } from "../webmcp.ts";
import { blankGeometry, readGeometry, vertexData, validGeometry } from "./geometry.ts";
import { validTimeline, type Joint, type ModelEdit, type Timeline } from "./model.ts";
export function ModelTools({
  bytes,
  edit,
  id,
  update,
  nodes,
  joint,
  choose,
  seek,
  cursor,
}: {
  bytes: ArrayBuffer;
  edit: ModelEdit;
  id: string;
  update: (v: ModelEdit) => void;
  nodes: Joint[];
  joint?: Joint;
  choose: (id: number) => void;
  seek: (n?: number) => void;
  cursor?: number;
}) {
  const t = useMessages().editor;
  const [primitive, pick] = useState(0),
    [vertex, select] = useState(0);
  const [data, set] = useState<ReturnType<typeof vertexData>>();
  const [fields, fill] = useState<MeshInput>({});
  const [failed, fail] = useState(false);
  const [time, at] = useState(0),
    [name, title] = useState(edit.timeline?.name ?? "Animation");
  const [angles, turn] = useState({ x: 0, y: 0, z: 0 });
  const [interpolation, mode] = useState<"LINEAR" | "STEP">(
    edit.timeline?.interpolation ?? "LINEAR",
  );
  const timeline: Timeline = edit.timeline ?? { name, interpolation, frames: [] };
  const g = edit.geometry ?? blankGeometry;
  async function mesh(
    { id: target, primitive: p = 0, vertex: v = 0, action, ...patch }: MeshInput,
    signal?: AbortSignal,
  ) {
    if (target !== id) throw new Error("Wrong model");
    const { doc } = await readGeometry(bytes, g);
    signal?.throwIfAborted();
    const before = vertexData(doc, p, v);
    if (!action) return before;
    const next =
      action === "bind"
        ? { ...g, bindings: [...g.bindings, before.mesh] }
        : { ...g, edits: [...g.edits, { primitive: p, vertex: v, ...patch }] };
    if (!validGeometry(next)) throw new Error("Invalid geometry");
    const after = vertexData((await readGeometry(bytes, next)).doc, p, v);
    signal?.throwIfAborted();
    update({ ...edit, geometry: next });
    return after;
  }
  function frame(input: TimelineInput) {
    if (input.id !== id) throw new Error("Wrong model");
    if (input.action === "read") return { ...timeline, cursor };
    if (input.action === "play" || input.action === "seek") {
      seek(input.action === "play" ? undefined : (input.time ?? 0));
      return { playing: input.action === "play" };
    }
    const n = input.node,
      sec = input.time;
    if (n === undefined || sec === undefined || !nodes.some((o) => o.id === n))
      throw new Error("Expected node and time");
    const frames = timeline.frames.filter((f) => f.node !== n || f.time !== sec);
    if (input.action === "set")
      frames.push({ node: n, time: sec, x: input.x ?? 0, y: input.y ?? 0, z: input.z ?? 0 });
    else if (frames.length === timeline.frames.length) throw new Error("Missing keyframe");
    const next = {
      name: input.name ?? timeline.name,
      interpolation: input.interpolation ?? timeline.interpolation,
      frames: frames.sort((a, b) => a.time - b.time),
    };
    if (!validTimeline(next)) throw new Error("Invalid timeline");
    update({ ...edit, timeline: next });
    seek(sec);
    at(sec);
    choose(n);
    title(next.name);
    mode(next.interpolation);
    return next;
  }
  useWebTools({ mesh, edit_mesh: mesh, timeline: frame });
  async function apply(action?: MeshInput["action"]) {
    try {
      const value = await mesh({ ...fields, id, primitive, vertex, action });
      set(value);
      fill({});
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <>
      <details className="author-fold">
        <summary>{t.geometry}</summary>
        <div className="author-controls">
          <div className="fields">
            {[t.primitive, t.vertex].map((key, i) => (
              <label key={key}>
                {key}
                <input
                  type="number"
                  min={0}
                  value={i ? vertex : primitive}
                  onChange={(e) => {
                    (i ? select : pick)(+e.target.value);
                    set(undefined);
                    fill({});
                  }}
                />
              </label>
            ))}
          </div>
          <button onClick={() => void apply()}>
            {t.vertex} · {vertex}
          </button>
          {data && (
            <>
              <small>
                {data.name} · {primitive + 1}/{data.total} · {vertex + 1}/{data.count}
              </small>
              <div className="fields">
                {(["x", "y", "z", "u", "v"] as const).map((k, i) => (
                  <label key={k}>
                    {k.toUpperCase()}
                    <input
                      type="number"
                      step=".01"
                      value={fields[k] ?? (i < 3 ? data.position[i] : (data.uv?.[i - 3] ?? 0))}
                      onChange={(e) => fill({ ...fields, [k]: +e.target.value })}
                    />
                  </label>
                ))}
              </div>
              {data.bones.length ? (
                <>
                  <label>
                    {t.skin}
                    <select
                      value={fields.joint ?? ""}
                      onChange={(e) =>
                        fill({ ...fields, joint: +e.target.value, weight: fields.weight ?? 1 })
                      }
                    >
                      <option disabled value="">
                        —
                      </option>
                      {data.bones.map((b, i) => (
                        <option value={i} key={i}>
                          {b} · {i}
                        </option>
                      ))}
                    </select>
                  </label>
                  <input
                    type="range"
                    aria-label={t.skin}
                    min={0}
                    max={1}
                    step={0.01}
                    disabled={fields.joint === undefined}
                    value={fields.weight ?? 1}
                    onChange={(e) => fill({ ...fields, weight: +e.target.value })}
                  />
                  <small>
                    {data.weights
                      ?.map((w, i) => data.joints?.[i] + " · " + w.toFixed(2))
                      .join(" / ")}
                  </small>
                </>
              ) : (
                <button onClick={() => void apply("bind")}>{t.bind}</button>
              )}
              <button onClick={() => void apply("update")}>{t.apply}</button>
            </>
          )}
          {failed && <p role="alert">{t.invalidFile}</p>}
        </div>
      </details>
      {joint && (
        <details className="author-fold">
          <summary>
            {t.timeline} · {timeline.frames.length}
          </summary>
          <div className="author-controls">
            <input
              aria-label={t.animation}
              value={name}
              maxLength={80}
              onChange={(e) => title(e.target.value)}
            />
            <select aria-label={t.joint} value={joint.id} onChange={(e) => choose(+e.target.value)}>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
            <div className="fields">
              <label>
                {t.seconds}
                <input
                  type="number"
                  min={0}
                  max={600}
                  step={0.1}
                  value={time}
                  onChange={(e) => at(+e.target.value)}
                />
              </label>
              {(["x", "y", "z"] as const).map((k) => (
                <label key={k}>
                  {k.toUpperCase()} °
                  <input
                    type="number"
                    min={-180}
                    max={180}
                    value={angles[k]}
                    onChange={(e) => turn({ ...angles, [k]: +e.target.value })}
                  />
                </label>
              ))}
            </div>
            <select
              aria-label={t.timeline}
              value={interpolation}
              onChange={(e) => mode(e.target.value as "LINEAR" | "STEP")}
            >
              <option>LINEAR</option>
              <option>STEP</option>
            </select>
            <button
              disabled={
                !name.trim() ||
                time < 0 ||
                time > 600 ||
                Object.values(angles).some((a) => Math.abs(a) > 180)
              }
              onClick={() =>
                frame({ id, action: "set", name, time, node: joint.id, interpolation, ...angles })
              }
            >
              + {t.keyframe}
            </button>
            <input
              aria-label={t.seconds}
              type="range"
              min={0}
              max={timeline.frames.at(-1)?.time || 1}
              step={0.01}
              value={cursor ?? 0}
              onChange={(e) => {
                seek(+e.target.value);
                at(+e.target.value);
              }}
            />
            <button onClick={() => seek(cursor === undefined ? time : undefined)}>
              {cursor === undefined ? t.pause : t.play}
            </button>
            {timeline.frames.map((f) => (
              <div className="edit-row" key={f.node + "-" + f.time}>
                <button
                  onClick={() => {
                    choose(f.node);
                    at(f.time);
                    seek(f.time);
                    turn({ x: f.x, y: f.y, z: f.z });
                  }}
                >
                  {f.time}s · {nodes.find((n) => n.id === f.node)?.name}
                </button>
                <button onClick={() => frame({ id, action: "remove", node: f.node, time: f.time })}>
                  {t.removeItem}
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
