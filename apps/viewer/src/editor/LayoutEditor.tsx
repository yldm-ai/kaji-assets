import { useState, useEffect, useRef } from "react";
import { Grid2x2, Orbit, RotateCcw, Trash2, Plus } from "lucide-react";
import { createMapRenderer } from "../maps/mapRenderer.ts";
import { levels, locations, type MapRoute } from "../maps/mapScene.ts";
import { initialOffice, validOffice } from "./office.ts";
import { layoutDraft, officeDraft, restoreDraft } from "../drafts.ts";
import { useMessages } from "../i18n.ts";
import { useWebTools, checkFields, transformPatch, type LayoutInput } from "../webmcp.ts";
import { EditorBar, TransformControls, Slider, useDraft } from "./Controls.tsx";
import {
  initialLayout,
  roomCenters,
  district,
  moveRoom,
  wallId,
  validLayout,
  type Layout,
  type Partition,
} from "./layout.ts";
export function LayoutEditor({
  map,
  onClose,
  onLayout,
}: {
  map: MapRoute;
  onClose: () => void;
  onLayout: (map: MapRoute) => void;
}) {
  const t = useMessages(),
    m = t.editor;
  const { level } = map;
  const room = map.room || locations(level)[0].id;
  const view = map.view === "plan" ? "plan" : "overview";
  const sky = level === "skyport";
  const [furniture] = useState(() => restoreDraft(officeDraft, initialOffice, validOffice));
  const { current, change, controls } = useDraft<Layout>(layoutDraft, initialLayout, validLayout);
  const rooms = sky ? [] : roomCenters(current, level);
  const center = rooms.find((r) => r.id === room);
  const walls = current.walls.filter((w) => w.room === room);
  const [wall, setWall] = useState("");
  const selected = walls.find((w) => w.id === wall) ?? walls[0];
  const [status, setStatus] = useState("loading");
  const [invalid, setInvalid] = useState(false);
  const [attempt, retry] = useState(0);
  const ref = useRef<HTMLCanvasElement>(null);
  const engine = useRef<ReturnType<typeof createMapRenderer> | null>(null);
  function navigate(patch: Partial<MapRoute>) {
    onLayout({ ...map, level, room, view, ...patch, layout: true });
  }
  function focus() {
    engine.current?.focus({ level, room }, view, current);
  }
  useEffect(() => {
    let renderer;
    try {
      renderer = createMapRenderer(ref.current!);
    } catch {
      setStatus("failed");
      return;
    }
    engine.current = renderer;
    renderer.visibility(true, false, false, false);
    return () => {
      engine.current?.dispose();
      engine.current = null;
    };
  }, [attempt]);
  useEffect(() => {
    const renderer = engine.current;
    if (!renderer) return;
    let live = true;
    void renderer.show(level, room, "game", furniture, current).then(
      () => {
        if (live) setStatus("ready");
      },
      () => {
        if (live) setStatus("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, level, room, current, furniture]);
  useEffect(focus, [attempt, level, room, view]);
  function save(next: Layout, key = "", strict = false) {
    if (!validLayout(next)) {
      if (strict)
        throw new Error(
          "Layout violates bounds, intersects another room, or has invalid dimensions",
        );
      setInvalid(true);
      return false;
    }
    setInvalid(false);
    change(next, key);
    return true;
  }
  function edit(input: LayoutInput, strict = false) {
    const { action, room: target, wallId: id, x, z, length, height, axis } = input;
    if (!target || !action || !locations(level).some((o) => o.id === target))
      throw new Error("Unknown room or action");
    const basic = ["action", "room"];
    let next = current;
    let result;
    if (action === "building" && sky) {
      checkFields(input, [...basic, "x", "y", "z", "rotation", "scale"]);
      const obj = { ...district(current, target), ...transformPatch(input) };
      next = { ...current, campus: [...current.campus.filter((o) => o.id !== target), obj] };
      result = obj;
    } else if (!sky && action === "room") {
      checkFields(input, [...basic, "x", "z"]);
      const prev = rooms.find((r) => r.id === target)!;
      next = moveRoom(current, level, target, x ?? prev.x, z ?? prev.z);
      result = next.rooms.at(-1);
    } else if (!sky && action !== "building") {
      const add = action === "add_wall";
      checkFields(input, [
        ...basic,
        ...(add ? [] : ["wallId"]),
        ...(action === "delete_wall" ? [] : ["x", "z", "length", "height", "axis"]),
      ]);
      const prev = current.walls.find((w) => w.id === id && w.room === target);
      if (!add && !prev) throw new Error("Unknown partition");
      const others = current.walls.filter((w) => w !== prev);
      const item: Partition = {
        id: prev?.id ?? wallId(current),
        room: target,
        x: x ?? prev?.x ?? 0,
        z: z ?? prev?.z ?? 0,
        axis: axis ?? prev?.axis ?? "x",
        length: length ?? prev?.length ?? 1.5,
        height: height ?? prev?.height ?? 2.2,
      };
      const remove = action === "delete_wall";
      next = { ...current, walls: remove ? others : [...others, item] };
      result = remove ? { deleted: id } : item;
    } else throw new Error("Wrong map type");
    if (
      save(
        next,
        strict || (action !== "update_wall" && action !== "room")
          ? ""
          : action + target + (id ?? "") + Object.keys(input).join(),
        strict,
      )
    ) {
      if (target !== room) navigate({ room: target });
      if (action === "add_wall" || action === "update_wall") setWall(next.walls.at(-1)!.id);
    }
    return result;
  }
  useWebTools({
    layout: () => ({
      level,
      room,
      view,
      status,
      rooms,
      walls: current.walls,
      furnitureCount: sky ? undefined : furniture.filter((f) => f.room === room).length,
      building: sky ? district(current, room) : undefined,
      available: locations(level).map((l) => l.id),
    }),
    edit_layout: (input) => edit(input, true),
    map_camera: (input) => {
      if (input.retry) {
        retry((n) => n + 1);
        return { retrying: true };
      }
      if (!engine.current) throw new Error("Map unavailable");
      if (input.reset) focus();
      return { level, room, view, status, ...engine.current.cameraControl(input) };
    },
  });
  function wallChange(patch: Partial<Partition>) {
    edit({ action: "update_wall", room, wallId: selected.id, ...patch });
  }
  const title = sky ? m.skyEdit : m.roomEdit;
  const label = (key: string) => t.map[key as keyof typeof t.map] ?? key;
  return (
    <>
      <EditorBar
        title={title}
        filename="layout-edits.json"
        importFile={(data) => {
          if (!validLayout(data as Layout)) throw new Error("Invalid layout");
          change(data as Layout);
          setInvalid(false);
        }}
        onClose={onClose}
        controls={controls}
        exportFile={() =>
          new Blob([JSON.stringify(current, null, 2) + "\n"], { type: "application/json" })
        }
      />
      <div className="edit-workarea">
        <div className="edit-stage edit-plan">
          <canvas ref={ref} aria-label={title} />
          <div className="edit-camera">
            <select
              aria-label={t.map.maps}
              value={level}
              onChange={(e) => {
                const target = e.target.value as typeof level;
                navigate({ level: target, room: locations(target)[0].id });
              }}
            >
              {levels.map((key) => (
                <option key={key} value={key}>
                  {t.map[key]}
                </option>
              ))}
            </select>
            <button
              className="icon"
              title={t.map.plan}
              aria-pressed={view === "plan"}
              onClick={() => navigate({ view: "plan" })}
            >
              <Grid2x2 />
            </button>
            <button
              className="icon"
              title={t.map.overview}
              aria-pressed={view === "overview"}
              onClick={() => navigate({ view: "overview" })}
            >
              <Orbit />
            </button>
            <button className="icon" title={t.reset} onClick={focus}>
              <RotateCcw />
            </button>
          </div>
          {status !== "ready" && (
            <div role="status" className="edit-loading">
              {status === "failed" ? (
                <button onClick={() => retry((n) => n + 1)}>{t.retry}</button>
              ) : (
                t.loading
              )}
            </div>
          )}
        </div>
        <aside className="edit-panel">
          {!sky && (
            <div className="scene-tabs">
              <button onClick={() => onLayout({ ...map, layout: false })}>{m.furniture}</button>
              <button aria-pressed="true">{m.roomEdit}</button>
            </div>
          )}
          <fieldset>
            <legend>{sky ? t.map.districts : m.room}</legend>
            <select
              aria-label={m.room}
              value={room}
              onChange={(e) => navigate({ room: e.target.value })}
            >
              {locations(level).map((o) => (
                <option key={o.id} value={o.id}>
                  {label(o.id)}
                </option>
              ))}
            </select>
            {center &&
              (["x", "z"] as const).map((k) => (
                <Slider
                  key={k}
                  label={k.toUpperCase()}
                  value={center[k]}
                  min={-28}
                  max={28}
                  step={0.05}
                  change={(v) => edit({ room, action: "room", [k]: v })}
                />
              ))}
            {invalid && <p role="alert">{m.invalidLayout}</p>}
          </fieldset>
          {sky ? (
            <TransformControls
              key={room}
              value={district(current, room)}
              update={(patch, key) => {
                const value = { ...district(current, room), ...patch };
                save(
                  { ...current, campus: [...current.campus.filter((o) => o.id !== room), value] },
                  room + key,
                );
              }}
            />
          ) : (
            <fieldset>
              <legend>{m.partition}</legend>
              <div className="edit-row">
                {selected && (
                  <select
                    value={selected.id}
                    aria-label={m.partition}
                    onChange={(e) => setWall(e.target.value)}
                  >
                    {walls.map((w) => (
                      <option key={w.id} value={w.id}>
                        {m.partition} {w.id.slice(5)}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  title={m.add}
                  className="add-item"
                  disabled={current.walls.length >= 120}
                  onClick={() => edit({ action: "add_wall", room })}
                >
                  <Plus />
                  {m.add}
                </button>
                {selected && (
                  <button
                    title={m.remove}
                    className="icon delete-item"
                    onClick={() => edit({ action: "delete_wall", room, wallId: selected.id })}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
              {selected && (
                <>
                  <select
                    aria-label={m.rotation}
                    value={selected.axis}
                    onChange={(e) => wallChange({ axis: e.target.value as "x" | "z" })}
                  >
                    <option value="x">X</option>
                    <option value="z">Z</option>
                  </select>
                  {(["x", "z", "length", "height"] as const).map((k) => (
                    <Slider
                      key={selected.id + k}
                      label={
                        k === "length"
                          ? m.wallLength
                          : k === "height"
                            ? m.wallHeight
                            : k.toUpperCase()
                      }
                      value={selected[k]}
                      step={0.05}
                      min={k === "length" ? 0.2 : k === "height" ? 1.2 : -5}
                      max={k === "height" ? 2.8 : 7}
                      change={(v) => wallChange({ [k]: v })}
                    />
                  ))}
                  <p>{m.shared}</p>
                </>
              )}
            </fieldset>
          )}
        </aside>
      </div>
    </>
  );
}
