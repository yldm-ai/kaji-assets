import { officeDraft, layoutDraft, restoreDraft } from "../drafts.ts";
import { useEffect, useRef, useState } from "react";
import { Armchair, Copy, Grid2x2, Lock, Orbit, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMessages } from "../i18n.ts";
import { useWebTools, transformPatch, type BatchInput } from "../webmcp.ts";
import { displayName } from "../library.ts";
import { createMapRenderer } from "../maps/mapRenderer.ts";
import { levels, type Level, type MapRoute } from "../maps/mapScene.ts";
import { initialLayout, roomCenters, validLayout } from "./layout.ts";
import {
  batchFurniture,
  initialOffice,
  exportOffice,
  readOffice,
  isLocked,
  propModels,
  roomIds,
  validOffice,
  type Furniture,
} from "./office.ts";
import { bindFurniture } from "./picking.ts";
import { EditorBar, TransformControls, useDraft } from "./Controls.tsx";

type Floor = Exclude<Level, "skyport">;
const firstIn = (list: Furniture[], room: string) =>
  list.find((p) => p.room === room && !isLocked(p)) ?? list.find((p) => p.room === room);

export function OfficeEditor({
  map,
  onLayout,
  onClose,
}: {
  map: MapRoute;
  onLayout: (map: MapRoute) => void;
  onClose: () => void;
}) {
  const t = useMessages();
  const m = t.editor;
  const name = (model: string) =>
    m.props[model as keyof typeof m.props] ?? displayName(model.replace(/^prop_/, ""));
  const [layout] = useState(() => restoreDraft(layoutDraft, initialLayout, validLayout));
  const { current, change, controls } = useDraft(officeDraft, initialOffice, validOffice);
  const [level, setLevel] = useState<Floor>(map.level === "skyport" ? "office" : map.level);
  const [room, setRoom] = useState(map.room || "floor");
  const [id, select] = useState(() => firstIn(current, room)?.id ?? "");
  const [view, setView] = useState<"plan" | "overview">(
    map.view === "overview" ? "overview" : "plan",
  );
  const [model, choose] = useState("prop_plant");
  const [snap, setSnap] = useState(true);
  const [attempt, retry] = useState(0);
  const [generation, rendered] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<ReturnType<typeof createMapRenderer> | null>(null);
  const picker = useRef<ReturnType<typeof bindFurniture> | null>(null);
  const selected = current.find((p) => p.id === id) ?? firstIn(current, room);
  const locked = !!selected && isLocked(selected);
  const latest = useRef({ current, change, snap });
  latest.current = { current, change, snap };
  const [focusRoom, focus] = useState(map.room || "");
  const lastRoute = useRef(map);
  useEffect(() => {
    if (lastRoute.current === map || map.level === "skyport") return;
    lastRoute.current = map;
    setLevel(map.level);
    setView(map.view === "overview" ? "overview" : "plan");
    const next = map.room || "floor";
    setRoom(next);
    focus(map.room);
    select(firstIn(latest.current.current, next)?.id ?? "");
  }, [map]);
  const topology = current.map((p) => p.id + ":" + p.model).join(",");
  useEffect(() => {
    try {
      engine.current = createMapRenderer(canvas.current!);
    } catch {
      setStatus("failed");
      return;
    }
    engine.current.visibility(true, false, false, false);
    picker.current = bindFurniture(
      canvas.current!,
      engine.current,
      (key) => {
        const obj = latest.current.current.find((p) => p.id === key);
        if (!obj) return;
        setRoom(obj.room);
        select(key);
      },
      (key, x, z) => {
        const { current, change, snap } = latest.current;
        const step = snap ? 10 : 1000;
        const clamp = (n: number) => Math.min(100, Math.max(-100, Math.round(n * step) / step));
        change(current.map((p) => (p.id === key ? { ...p, x: clamp(x), z: clamp(z) } : p)));
      },
    );
    return () => {
      picker.current?.dispose();
      picker.current = null;
      engine.current?.dispose();
      engine.current = null;
    };
  }, [attempt]);
  useEffect(() => {
    const renderer = engine.current;
    if (!renderer) return;
    let live = true;
    setStatus("loading");
    void renderer.show(level, "", "game", latest.current.current, layout).then(
      () => {
        if (live) {
          rendered((n) => n + 1);
          setStatus("ready");
        }
      },
      () => {
        if (live) setStatus("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [level, topology, attempt, layout]);
  useEffect(() => {
    engine.current?.focus({ level, room: focusRoom }, view, layout);
  }, [level, focusRoom, view, attempt, layout]);
  useEffect(() => {
    if (status === "ready")
      picker.current?.sync(
        current,
        selected?.id ?? "",
        new Map(roomCenters(layout, level).map((r) => [r.id, r])),
      );
  }, [level, current, selected, status, generation, layout]);

  function openRoom(next: string) {
    setRoom(next);
    focus(next === "floor" ? "" : next);
    select(firstIn(current, next)?.id ?? "");
  }
  const activeRoom = selected?.room ?? room;
  function add(
    copy?: Furniture,
    target = copy?.room ?? activeRoom,
    asset = model,
    patch: ReturnType<typeof transformPatch> = {},
  ) {
    if (current.length >= 1000) return;
    let index = 0;
    while (current.some((item) => item.id === "prop_" + target + "_" + index)) index++;
    const item = {
      ...(copy
        ? { ...copy, x: copy.x + 0.4, z: copy.z + 0.4 }
        : { x: 0, y: 0, z: 0, yaw: 0, scale: 1, model: asset }),
      ...patch,
      room: target,
      id: "prop_" + target + "_" + index,
    };
    change([...current, item]);
    select(item.id);
    return item;
  }
  function remove(item = selected) {
    if (!item || isLocked(item)) return;
    const list = current.filter((p) => p !== item);
    change(list);
    select(firstIn(list, item.room)?.id ?? "");
  }
  const [checked, check] = useState<string[]>([]);
  const [destination, setDestination] = useState("floor");
  const ids = checked.filter((id) => current.some((item) => item.id === id && !isLocked(item)));
  function batch(input: BatchInput) {
    const result = batchFurniture(current, input);
    change(result.items);
    const first = result.changed[0];
    if (first) {
      openRoom(first.room);
      select(first.id);
    }
    check(result.changed.map((item) => item.id));
    return { affected: input.ids?.length, items: result.changed };
  }
  useWebTools({
    furniture_selection: (input) => {
      if (input.room !== undefined && !roomIds.includes(input.room))
        throw new Error("Unknown room");
      if (input.ids?.some((id) => !current.some((item) => item.id === id && !isLocked(item))))
        throw new Error("Unknown or game-controlled placement");
      if (input.room !== undefined) openRoom(input.room);
      if (input.ids) check(input.ids);
      if (input.snap !== undefined) setSnap(input.snap);
      return {
        checked: input.ids ?? ids,
        snap: input.snap ?? snap,
        room: input.room ?? activeRoom,
      };
    },
    batch_furniture: batch,
    map_camera: (input) => {
      if (input.retry) {
        retry((n) => n + 1);
        return { retrying: true };
      }
      if (!engine.current) throw new Error("Map unavailable");
      if (input.reset) engine.current.focus({ level, room: focusRoom }, view, layout);
      return { level, view, status, ...engine.current.cameraControl(input) };
    },
    furniture: ({ room = activeRoom }) => {
      if (!roomIds.includes(room)) throw new Error("Unknown room");
      return {
        level,
        view,
        status,
        room,
        rooms: roomIds,
        checked: ids,
        snap,
        center: roomCenters(layout, level).find((r) => r.id === room),
        walls: layout.walls.filter((w) => w.room === room),
        models: propModels,
        selected: selected?.id,
        items: current.filter((p) => p.room === room).map((p) => ({ ...p, locked: isLocked(p) })),
      };
    },
    add_furniture: ({ room, model, ...args }) => {
      if (
        !room ||
        !model ||
        !roomIds.includes(room) ||
        !propModels.includes(model) ||
        current.length >= 1000
      )
        throw new Error("Use a room and model from kaji_furniture, with at most 1000 items");
      openRoom(room);
      choose(model);
      return add(undefined, room, model, transformPatch(args));
    },
    edit_furniture: ({ id, action, ...args }) => {
      const item = current.find((p) => p.id === id);
      if (!item || !action) throw new Error("Unknown furniture");
      if (action !== "select" && isLocked(item)) throw new Error("Game-controlled placement");
      if ((action === "update") !== !!Object.keys(args).length)
        throw new Error("Provide transform fields only for update");
      if (action === "duplicate" && current.length >= 1000)
        throw new Error("Furniture limit reached");
      openRoom(item.room);
      if (action === "delete") {
        remove(item);
        return { deleted: id };
      }
      if (action === "duplicate") return add(item);
      select(item.id);
      if (action === "select") return item;
      const next = { ...item, ...transformPatch(args) };
      change(current.map((p) => (p === item ? next : p)));
      return next;
    },
  });
  const roomLabel = (key: string) =>
    key === "floor" ? m.common : (t.map[key as keyof typeof t.map] ?? key);
  return (
    <>
      <EditorBar
        title={m.officeTitle}
        filename="office.scene.yaml"
        importFile={(data) => {
          const items = readOffice(data);
          change(items);
          select(firstIn(items, room)?.id ?? "");
        }}
        onClose={onClose}
        controls={controls}
        exportFile={() => new Blob([exportOffice(current)], { type: "application/yaml" })}
      />
      <div className="edit-workarea">
        <div className="edit-stage edit-plan">
          <canvas ref={canvas} aria-label={m.officeTitle} />
          <div className="edit-camera">
            <select
              aria-label={t.map.maps}
              value={level}
              onChange={(e) => setLevel(e.target.value as Floor)}
            >
              {levels
                .filter((key) => key !== "skyport")
                .map((key) => (
                  <option key={key} value={key}>
                    {t.map[key]}
                  </option>
                ))}
            </select>
            <button
              className="icon"
              title={t.map.plan}
              aria-pressed={view === "plan"}
              onClick={() => setView("plan")}
            >
              <Grid2x2 />
            </button>
            <button
              className="icon"
              title={t.map.overview}
              aria-pressed={view === "overview"}
              onClick={() => setView("overview")}
            >
              <Orbit />
            </button>
            <button
              className="icon"
              title={t.reset}
              onClick={() =>
                engine.current?.focus({ level, room: room === "floor" ? "" : room }, view, layout)
              }
            >
              <RotateCcw />
            </button>
          </div>
          <div className="edit-guide">
            <span className="mouse">{m.drag}</span>
            <span className="touch">{m.dragTouch}</span>
          </div>
          {status !== "ready" && (
            <div className="edit-loading" role="status">
              {status === "loading" ? (
                t.loading
              ) : (
                <button onClick={() => retry((n) => n + 1)}>
                  {t.modelFailed} · {t.retry}
                </button>
              )}
            </div>
          )}
        </div>
        <aside className="edit-panel">
          <div className="scene-tabs">
            <button aria-pressed="true">{m.furniture}</button>
            <button
              onClick={() =>
                onLayout({
                  level,
                  room: activeRoom === "floor" ? "" : activeRoom,
                  view,
                  layout: true,
                })
              }
            >
              {m.roomEdit}
            </button>
          </div>
          <h2>
            <Armchair />
            {m.furniture}
            <span className="count">{current.length}</span>
          </h2>
          <fieldset>
            <legend>{m.room}</legend>
            <select
              value={activeRoom}
              aria-label={m.room}
              onChange={(e) => openRoom(e.target.value)}
            >
              {roomIds.map((key) => (
                <option key={key} value={key}>
                  {roomLabel(key)}
                </option>
              ))}
            </select>
            <div className="edit-row">
              <select aria-label={m.add} value={model} onChange={(e) => choose(e.target.value)}>
                {propModels.map((key) => (
                  <option key={key} value={key}>
                    {name(key)}
                  </option>
                ))}
              </select>
              <button className="add-item" disabled={current.length >= 1000} onClick={() => add()}>
                <Plus />
                {m.add}
              </button>
            </div>
          </fieldset>
          {selected && (
            <>
              <fieldset>
                <legend>{m.object}</legend>
                <div className="edit-row">
                  <select
                    aria-label={m.object}
                    value={selected.id}
                    onChange={(e) => select(e.target.value)}
                  >
                    {current
                      .filter((p) => p.room === activeRoom)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {name(p.model)} · {p.id.split("_").pop()}
                        </option>
                      ))}
                  </select>
                  <button
                    className="icon"
                    title={m.duplicate}
                    onClick={() => add(selected)}
                    disabled={locked || current.length >= 1000}
                  >
                    <Copy />
                  </button>
                  <button
                    className="icon delete-item"
                    title={m.remove}
                    onClick={() => remove()}
                    disabled={locked}
                  >
                    <Trash2 />
                  </button>
                </div>
                {locked && (
                  <p>
                    <Lock />
                    {m.locked}
                  </p>
                )}
              </fieldset>
              <TransformControls
                key={selected.id}
                disabled={locked}
                value={selected}
                update={(patch, key) =>
                  change(
                    current.map((p) => (p === selected ? { ...p, ...patch } : p)),
                    selected.id + key,
                  )
                }
              />
            </>
          )}
          <details className="advanced">
            <summary>
              {m.batch} · {ids.length}
            </summary>
            <fieldset>
              <div className="batch-list">
                {current
                  .filter((p) => p.room === activeRoom && !isLocked(p))
                  .map((p) => (
                    <label key={p.id}>
                      <input
                        type="checkbox"
                        checked={ids.includes(p.id)}
                        onChange={(event) =>
                          check(
                            event.target.checked ? [...ids, p.id] : ids.filter((k) => k !== p.id),
                          )
                        }
                      />
                      {name(p.model)} · {p.id.split("_").pop()}
                    </label>
                  ))}
              </div>
              <div className="edit-row">
                <select
                  aria-label={m.moveTo}
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                >
                  {roomIds.map((id) => (
                    <option key={id} value={id}>
                      {roomLabel(id)}
                    </option>
                  ))}
                </select>
                <button
                  className="add-item"
                  disabled={!ids.length}
                  onClick={() => batch({ ids, action: "update", room: destination })}
                >
                  {m.moveTo}
                </button>
                <button
                  className="icon"
                  disabled={!ids.length || ids.length + current.length > 1000}
                  title={m.duplicate}
                  onClick={() => batch({ ids, action: "duplicate" })}
                >
                  <Copy />
                </button>
                <button
                  className="icon delete-item"
                  disabled={!ids.length}
                  title={m.remove}
                  onClick={() => batch({ ids, action: "delete" })}
                >
                  <Trash2 />
                </button>
              </div>
            </fieldset>
          </details>
          <label className="snap-toggle">
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
            {m.snap} · 0.1 m
          </label>
          <p>{m.shared}</p>
        </aside>
      </div>
    </>
  );
}
