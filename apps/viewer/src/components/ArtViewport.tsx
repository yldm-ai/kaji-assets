import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Grid2x2, Minus, Plus, Scan } from "lucide-react";
import { useRef, useState } from "react";
import { assetUrl } from "../api.ts";

export function ArtViewport({ asset }: { asset: AssetEntry }) {
  const [zoom, setZoom] = useState(1);
  const [checker, setChecker] = useState(true);
  const [dimensions, setDimensions] = useState("");
  const [failed, setFailed] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const scale = (delta: number) => {
    const next = Math.min(6, Math.max(0.25, zoom + delta));
    setZoom(next);
    if (next <= 1) setOffset({ x: 0, y: 0 });
  };

  if (failed) return <p role="alert">Failed to load {asset.name}</p>;
  return (
    <div className="art-view">
      <div
        className="art-canvas"
        onWheel={(e) => scale(e.deltaY > 0 ? -0.25 : 0.25)}
        onPointerDown={(e) => {
          if (!e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX - offset.x, y: e.clientY - offset.y, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || start.id !== e.pointerId) return;
          setOffset({ x: e.clientX - start.x, y: e.clientY - start.y });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <img
          src={assetUrl(asset)}
          alt={asset.name}
          draggable={false}
          onError={() => setFailed(true)}
          onLoad={(e) =>
            setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)
          }
          className={checker ? "checker" : ""}
          style={{ transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom})` }}
        />
      </div>
      <span className="dimensions">{dimensions}</span>
      <div className="tools">
        <button title="Zoom out" disabled={zoom <= 0.25} onClick={() => scale(-0.25)}>
          <Minus />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button title="Zoom in" disabled={zoom >= 6} onClick={() => scale(0.25)}>
          <Plus />
        </button>
        <i />
        <button
          title="Fit image"
          onClick={() => {
            setZoom(1);
            setOffset({ x: 0, y: 0 });
          }}
        >
          <Scan />
        </button>
        <button
          title="Transparency grid"
          aria-pressed={checker}
          onClick={() => setChecker(!checker)}
        >
          <Grid2x2 />
        </button>
      </div>
    </div>
  );
}
