import { checkFields, useWebTools } from "../webmcp.ts";
import { useMessages } from "../i18n.ts";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Grid2x2, Minus, Plus, Scan } from "lucide-react";
import { useRef, useState } from "react";
import { assetUrl } from "../api.ts";

type Point = { x: number; y: number };
const initialView = { x: 0, y: 0, zoom: 1 };

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!b) return { ...a, distance: 0 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
}

export function ArtViewport({ asset }: { asset: AssetEntry }) {
  const t = useMessages();
  const [view, setView] = useState(initialView);
  const { zoom } = view;
  const [attempt, retry] = useState(0);
  const image = useRef<HTMLImageElement>(null);
  const [checker, setChecker] = useState(true);
  const [dimensions, setDimensions] = useState("");
  const [failed, setFailed] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const src = assetUrl(asset);

  function transform(factor: number, from?: Point, to = from) {
    const img = image.current;
    const canvas = img?.offsetParent;
    if (!img || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + img.offsetLeft + img.offsetWidth / 2;
    const cy = rect.top + img.offsetTop + img.offsetHeight / 2;
    // Both touch points can move before React commits a frame. Apply each delta to the pending view.
    setView((prev) => {
      const zoom = Math.min(6, Math.max(0.25, prev.zoom * factor));
      const ratio = zoom / prev.zoom;
      if (!from || !to) return { ...prev, zoom };
      return {
        zoom,
        x: to.x - cx - (from.x - cx - prev.x) * ratio,
        y: to.y - cy - (from.y - cy - prev.y) * ratio,
      };
    });
  }

  useWebTools(
    {
      view_state: () => ({
        id: asset.id,
        ready: !!dimensions,
        failed,
        dimensions,
        ...view,
        checker,
      }),
      viewport: (input) => {
        checkFields(input, ["id", "panX", "panY", "zoom", "checker", "reset", "retry"]);
        if (input.zoom !== undefined && (input.zoom < 0.25 || input.zoom > 6))
          throw new Error("Image zoom must be 0.25 to 6");
        if (input.retry) {
          setFailed(false);
          retry((n) => n + 1);
        }
        const base = input.reset ? initialView : view;
        const next = {
          zoom: input.zoom ?? base.zoom,
          x: input.panX ?? base.x,
          y: input.panY ?? base.y,
        };
        setView(next);
        setChecker(input.checker ?? (input.reset ? true : checker));
        return next;
      },
    },
    asset.id,
  );
  if (failed)
    return (
      <div className="preview-error" role="alert">
        {t.imageFailed} · {asset.name}
        <button
          onClick={() => {
            setFailed(false);
            retry((n) => n + 1);
          }}
        >
          {t.retry}
        </button>
      </div>
    );
  return (
    <div className="art-view">
      <div
        className="art-canvas"
        onWheel={(e) => transform(Math.exp(-e.deltaY * 0.002), { x: e.clientX, y: e.clientY })}
        onDoubleClick={() => setView(initialView)}
        onPointerDown={(e) => {
          if (e.button !== 0 || pointers.current.size >= 2) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={(e) => {
          const points = pointers.current;
          if (!points.has(e.pointerId)) return;
          const start = gesture(points);
          points.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const end = gesture(points);
          transform(start.distance > 0 ? end.distance / start.distance : 1, start, end);
        }}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
      >
        <img
          ref={image}
          src={attempt ? `${src}${src.includes("?") ? "&" : "?"}retry=${attempt}` : src}
          alt={asset.name}
          draggable={false}
          onError={() => setFailed(true)}
          onLoad={(e) =>
            setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)
          }
          className={checker ? "checker" : ""}
          style={{ transform: `translate(${view.x}px,${view.y}px) scale(${zoom})` }}
        />
      </div>
      <span className="dimensions">{dimensions}</span>
      <div className="tools">
        <button
          title={t.zoomOut}
          disabled={zoom <= 0.25}
          onClick={() => transform((zoom - 0.25) / zoom)}
        >
          <Minus />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          title={t.zoomIn}
          disabled={zoom >= 6}
          onClick={() => transform((zoom + 0.25) / zoom)}
        >
          <Plus />
        </button>
        <i />
        <button
          title={t.fit}
          onClick={() => {
            setView(initialView);
          }}
        >
          <Scan />
        </button>
        <button title={t.checker} aria-pressed={checker} onClick={() => setChecker(!checker)}>
          <Grid2x2 />
        </button>
      </div>
    </div>
  );
}
