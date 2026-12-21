import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Grid2x2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useState } from "react";
import { assetUrl } from "../api.ts";

interface ArtViewportProps {
  asset: AssetEntry;
}

export function ArtViewport({ asset }: ArtViewportProps) {
  const [zoom, setZoom] = useState(1);
  const [checker, setChecker] = useState(true);
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);

  return (
    <div className="relative flex h-full w-full flex-col bg-canvas">
      <div className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-lg border border-hairline bg-surface-1/90 p-1 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))}
          title="Zoom out"
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-subtle hover:bg-surface-3 hover:text-ink"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-10 text-center font-mono text-[11px] text-ink-muted tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
          title="Zoom in"
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-subtle hover:bg-surface-3 hover:text-ink"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          title="Reset zoom"
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-subtle hover:bg-surface-3 hover:text-ink"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-3.5 w-px bg-hairline" />
        <button
          type="button"
          onClick={() => setChecker((v) => !v)}
          title="Toggle transparency grid"
          className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
            checker ? "bg-surface-3 text-ink" : "text-ink-subtle hover:bg-surface-3 hover:text-ink"
          }`}
        >
          <Grid2x2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-auto p-8">
        <div
          className="rounded-lg border border-hairline p-4"
          style={
            checker
              ? {
                  backgroundImage:
                    "linear-gradient(45deg, #16181d 25%, transparent 25%), linear-gradient(-45deg, #16181d 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #16181d 75%), linear-gradient(-45deg, transparent 75%, #16181d 75%)",
                  backgroundSize: "20px 20px",
                  backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
                  backgroundColor: "#0e1014",
                }
              : { backgroundColor: "#0f1011" }
          }
        >
          <img
            key={asset.id}
            src={assetUrl(asset)}
            alt={asset.name}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDimensions({ w: img.naturalWidth, h: img.naturalHeight });
            }}
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: "center",
            }}
            className="max-h-[70vh] max-w-[65vw] object-contain transition-transform duration-150"
          />
        </div>
      </div>

      {dimensions && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-hairline bg-surface-1/85 px-2.5 py-1 font-mono text-[10.5px] text-ink-subtle backdrop-blur-md tabular-nums">
          {dimensions.w} × {dimensions.h} px
        </div>
      )}
    </div>
  );
}
