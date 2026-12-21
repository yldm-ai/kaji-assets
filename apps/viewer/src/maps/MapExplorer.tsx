import { useWebTools } from "../webmcp.ts";
import { useEffect, useRef, useState } from "react";
import {
  PawPrint,
  Sparkles,
  Armchair,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  Check,
  Footprints,
  Grid2X2,
  Orbit,
  RotateCcw,
  Users,
  Cloud,
  MapPin,
} from "lucide-react";
import { useMessages } from "../i18n.ts";
import {
  companies,
  type Company,
  levels,
  locations,
  type MapRoute,
  type View,
  type Level,
} from "./mapScene.ts";
import { createMapRenderer } from "./mapRenderer.ts";
import "./maps.css";

const modes = { overview: Orbit, plan: Grid2X2, walk: Footprints };
const pad = { forward: ArrowUp, left: ArrowLeft, backward: ArrowDown, right: ArrowRight };

export default function MapExplorer({
  route,
  navigate,
}: {
  route: MapRoute;
  navigate: (route: MapRoute) => void;
}) {
  const t = useMessages();
  const m = t.map;
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createMapRenderer> | null>(null);
  const { view = "overview", furniture = true, pet = true, effects = false, actors = true } = route;
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, retry] = useState(0);
  const { level, room, company = "game" } = route;
  const outside = level === "skyport";
  const district = outside ? room : "";
  const rooms = locations(level);
  const label = (id: string) => m[id as keyof typeof m] ?? id;
  useWebTools({
    map_camera: (input) => {
      if (input.retry) {
        retry((n) => n + 1);
        return { retrying: true };
      }
      const engine = renderer.current;
      if (!engine) throw new Error("Map unavailable");
      if (input.reset) engine.focus(route, view);
      return { level, room, view, status, ...engine.cameraControl(input) };
    },
  });
  const choose = (key: Level) =>
    navigate({ ...route, level: key, room: key === "skyport" ? locations(key)[0].id : "" });
  const roomTitle = outside ? m.districts : m.rooms;
  useEffect(() => {
    try {
      renderer.current = createMapRenderer(canvas.current!);
    } catch {
      setStatus("failed");
      return;
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [attempt]);
  useEffect(() => {
    let live = true;
    const engine = renderer.current;
    if (!engine) return;
    setStatus("loading");
    void engine.show(level, district, company).then(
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
  }, [attempt, level, district, company]);
  useEffect(() => {
    renderer.current?.focus({ level, room }, view);
  }, [attempt, level, room, view]);
  useEffect(() => {
    renderer.current?.visibility(furniture, actors, pet, effects);
  }, [attempt, furniture, actors, pet, effects]);

  function companyPicker(mobile: boolean) {
    return outside ? null : (
      <select
        className={mobile ? "company-choice mobile-company" : "company-choice"}
        aria-label={t.company}
        value={company}
        onChange={(e) => navigate({ ...route, company: e.target.value as Company })}
      >
        {companies.map((key) => (
          <option key={key} value={key}>
            {t[key]}
          </option>
        ))}
      </select>
    );
  }
  const picks = outside ? rooms : [{ id: "" }, ...rooms];
  return (
    <div className="map-explorer">
      <div className="map-browser">
        <div className="map-label">
          {m.maps}
          <span>{levels.length}</span>
        </div>
        {companyPicker(false)}
        {levels.map((key, i) => (
          <button key={key} aria-pressed={key === level} onClick={() => choose(key)}>
            <span className="floor-number">{i ? i + "F" : <Cloud />}</span>
            {m[key]}
            {key === level && <Check />}
          </button>
        ))}
        <div className="map-label">
          {roomTitle}
          <span>{rooms.length}</span>
        </div>
        <div className="room-grid">
          {picks.map(({ id }) => (
            <button
              key={id}
              aria-pressed={id === room}
              onClick={() => navigate({ ...route, room: id })}
            >
              {!id && <MapPin />}
              {id ? label(id) : m.entire}
            </button>
          ))}
        </div>
      </div>
      <div className="map-mobile">
        <select aria-label={m.maps} value={level} onChange={(e) => choose(e.target.value as Level)}>
          {levels.map((key, i) => (
            <option key={key} value={key}>
              {i ? i + "F · " : ""}
              {m[key]}
            </option>
          ))}
        </select>
        <select
          aria-label={roomTitle}
          value={room}
          onChange={(e) => {
            navigate({ ...route, room: e.target.value });
            e.target.blur();
          }}
        >
          {picks.map(({ id }) => (
            <option key={id} value={id}>
              {id ? label(id) : m.entire}
            </option>
          ))}
        </select>
      </div>
      <div className="map-stage">
        <canvas tabIndex={0} aria-label={m[level]} ref={canvas} />
        <div className="map-bar">
          <div className="map-toolbar">
            {(Object.keys(modes) as View[]).map((key) => {
              const Icon = modes[key];
              return (
                <button
                  key={key}
                  aria-pressed={view === key}
                  onClick={() => navigate({ ...route, view: key })}
                >
                  <Icon />
                  {m[key]}
                </button>
              );
            })}
            <button title={t.reset} onClick={() => renderer.current?.focus(route, view)}>
              <RotateCcw />
            </button>
          </div>
          <div className="map-toolbar">
            {!outside && (
              <button
                title={m.furniture}
                aria-pressed={furniture}
                onClick={() => navigate({ ...route, furniture: !furniture })}
              >
                <Armchair />
                <span>{m.furniture}</span>
              </button>
            )}
            <button
              title={t.pet}
              aria-pressed={pet}
              onClick={() => navigate({ ...route, pet: !pet })}
            >
              <PawPrint />
              <span>{t.pet}</span>
            </button>
            {outside && (
              <button
                title={t.effects}
                aria-pressed={effects}
                onClick={() => navigate({ ...route, effects: !effects })}
              >
                <Sparkles />
                <span>{t.effects}</span>
              </button>
            )}
            <button
              title={t.cast}
              aria-pressed={actors}
              onClick={() => navigate({ ...route, actors: !actors })}
            >
              <Users />
              <span>{t.cast}</span>
            </button>
          </div>
        </div>
        {companyPicker(true)}
        {status !== "ready" && (
          <div role="status" className="map-status">
            {status === "loading" ? (
              t.initializing
            ) : (
              <>
                {t.modelFailed}
                <button onClick={() => retry(attempt + 1)}>{t.retry}</button>
              </>
            )}
          </div>
        )}
        {view === "walk" && (
          <div className="map-pad">
            {Object.entries(pad).map(([key, Icon]) => (
              <button
                key={key}
                title={label(key)}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  renderer.current?.move(key, key);
                }}
                onLostPointerCapture={() => renderer.current?.move(key)}
              >
                <Icon />
              </button>
            ))}
          </div>
        )}
        <div className="map-guide">
          <span>{view === "walk" ? m.walkHint : view === "plan" ? t.pan : t.orbit}</span>
          <span>{view === "walk" ? m.touchWalk : view === "plan" ? t.touchPan : t.touchOrbit}</span>
        </div>
      </div>
    </div>
  );
}
