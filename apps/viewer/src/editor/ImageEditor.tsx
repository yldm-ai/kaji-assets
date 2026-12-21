import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import { draftKey } from "../drafts.ts";
import { useWebTools } from "../webmcp.ts";
import { useMessages } from "../i18n.ts";
import { EditorBar, useDraft } from "./Controls.tsx";
import {
  loadImage,
  encodeRaster,
  paint,
  stroke,
  validRaster,
  type RasterOp,
  type Stroke,
} from "./raster.ts";

const empty: RasterOp[] = [];
export function ImageEditor({ asset, onClose }: { asset: AssetEntry; onClose: () => void }) {
  const t = useMessages().editor;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, set] = useState<HTMLImageElement>();
  const [failed, fail] = useState(false);
  const [mode, modeSet] = useState<"brush" | "erase">("brush");
  const [color, tint] = useState("#828fff"),
    [size, sizing] = useState(18);
  const [rect, box] = useState({ x: 0, y: 0, width: 1, height: 1 });
  const [dims, measure] = useState([0, 0]);
  const { current, controls, change } = useDraft(draftKey(asset), empty, validRaster);
  const drag = useRef<Stroke | null>(null);
  useEffect(() => {
    let live = true;
    void loadImage(asset).then(
      (i) => {
        if (live) set(i);
      },
      () => {
        if (live) fail(true);
      },
    );
    return () => {
      live = false;
    };
  }, [asset]);
  useEffect(() => {
    if (!image) return;
    try {
      const { width, height } = paint(image, current, canvas.current!);
      measure([width, height]);
      box({ x: 0, y: 0, width, height });
      fail(false);
    } catch {
      fail(true);
    }
  }, [image, current]);
  function edit(op: RasterOp) {
    const c = canvas.current!;
    if (
      !image ||
      !validRaster([...current, op]) ||
      ("points" in op
        ? op.points.some((n, i) => n > (i % 2 ? c.height : c.width))
        : op.action === "crop" && (op.x + op.width > c.width || op.y + op.height > c.height))
    )
      throw new Error("Invalid edit or outside image");
    change([...current, op]);
    fail(false);
    return { operations: current.length + 1 };
  }
  useWebTools({
    image: () => ({
      id: asset.id,
      width: dims[0],
      height: dims[1],
      ready: !!image && !failed,
      operations: current.length,
    }),
    edit_image: ({
      id,
      action,
      x = 0,
      y = 0,
      width,
      height,
      color = "#828fff",
      size = 18,
      points,
    }) => {
      if (id !== asset.id || !action) throw new Error("Wrong image");
      if (action === "crop" || action === "resize")
        return edit({ action, x, y, width: width!, height: height! });
      return edit({ action, size, color, points: JSON.parse(points ?? "[]") });
    },
  });
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const op = drag.current;
    if (!op || op.points.length >= 40000) return;
    const c = e.currentTarget,
      b = c.getBoundingClientRect();
    const x = Math.round(c.width * Math.min(1, Math.max(0, (e.clientX - b.left) / b.width))),
      y = Math.round(c.height * Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)));
    op.points.push(x, y);
    stroke(c, { ...op, points: op.points.slice(-4) });
  }
  return (
    <>
      <EditorBar
        title={asset.name}
        filename={asset.relativePath.split("/").pop()!}
        controls={controls}
        onClose={onClose}
        disabled={!image || failed}
        exportFile={() => encodeRaster(asset, canvas.current!)}
      />
      <div className="edit-workarea">
        <div className="edit-stage raster-stage">
          <canvas
            className="checker"
            ref={canvas}
            onPointerDown={(e) => {
              if (!image || !e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { action: mode, size, color, points: [] };
              move(e);
            }}
            onPointerMove={move}
            onPointerUp={(e) => {
              if (!drag.current || !e.isPrimary) return;
              const op = drag.current;
              drag.current = null;
              edit(op);
            }}
            onPointerCancel={() => {
              drag.current = null;
              if (image) paint(image, current, canvas.current!);
            }}
          />
          <span className="edit-status">{dims.join(" × ")} px</span>
        </div>
        <aside className="edit-panel">
          <section className="author-controls">
            <h2>{t.brush}</h2>
            <div className="edit-row">
              {(["brush", "erase"] as const).map((k) => (
                <button key={k} aria-pressed={k === mode} onClick={() => modeSet(k)}>
                  {t[k]}
                </button>
              ))}
              <input
                type="color"
                aria-label={t.brush}
                value={color}
                onChange={(e) => tint(e.target.value)}
              />
            </div>
            <label>
              {t.radius} · {size} px
              <input
                type="range"
                min="1"
                max="256"
                value={size}
                onChange={(e) => sizing(+e.target.value)}
              />
            </label>
          </section>
          <section className="author-controls">
            <h2>
              {t.crop} / {t.resize}
            </h2>
            <div className="fields">
              {(["x", "y", "width", "height"] as const).map((k) => (
                <label key={k}>
                  {k === "x" || k === "y" ? k.toUpperCase() : t[k]}
                  <input
                    type="number"
                    min={k.length === 1 ? 0 : 1}
                    max="8192"
                    value={rect[k]}
                    onChange={(e) => box({ ...rect, [k]: +e.target.value })}
                  />
                </label>
              ))}
            </div>
            <div className="edit-row">
              {(["crop", "resize"] as const).map((action) => (
                <button
                  key={action}
                  onClick={() => {
                    try {
                      edit({ action, ...rect });
                    } catch {
                      fail(true);
                    }
                  }}
                >
                  {t[action]}
                </button>
              ))}
            </div>
            {failed && <p role="alert">{t.invalidFile}</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
