import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Check, CheckCircle2, Copy, Download, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { assetUrl, formatBytes, formatNumber } from "../api.ts";

interface InspectorProps {
  asset: AssetEntry | null;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-hairline bg-surface-2 px-2.5 py-2">
      <div className="text-[10.5px] text-ink-subtle">{label}</div>
      <div className="mt-0.5 font-mono text-[12.5px] font-medium text-ink tabular-nums">
        {value}
      </div>
    </div>
  );
}

export function Inspector({ asset }: InspectorProps) {
  const [copied, setCopied] = useState<string | null>(null);

  if (!asset) {
    return (
      <aside className="flex h-full w-80 shrink-0 items-center justify-center border-l border-hairline bg-surface-1 p-6 text-[12px] text-ink-tertiary">
        Select an asset
      </aside>
    );
  }

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    window.setTimeout(() => setCopied((prev) => (prev === key ? null : prev)), 1500);
  };

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-hairline bg-surface-1">
      <div className="flex items-start justify-between gap-2 border-b border-hairline px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[14px] font-semibold tracking-tight text-ink">
              {asset.name}
            </h2>
            <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-ink-subtle">
              {asset.category}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="truncate font-mono text-[11px] text-ink-subtle">
              {asset.relativePath}
            </span>
            <button
              type="button"
              onClick={() => copyText("path", asset.relativePath)}
              title="Copy path"
              className="shrink-0 text-ink-tertiary hover:text-ink"
            >
              {copied === "path" ? (
                <Check className="h-3 w-3 text-success" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>
        <a
          href={assetUrl(asset)}
          download={asset.relativePath.split("/").pop()}
          title="Download asset"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-2 text-ink-subtle transition-colors hover:border-hairline-strong hover:text-ink"
        >
          <Download className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Manifest verification */}
        {asset.manifest && (
          <section className="space-y-2">
            <div className="text-[11px] font-medium tracking-wider uppercase text-ink-subtle">
              Manifest
            </div>
            <div className="rounded-md border border-hairline bg-surface-2 p-2.5 text-[11.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  {asset.manifest.registered && asset.manifest.sizeMatches !== false ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                      <span>Registered</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                      <span>{asset.manifest.registered ? "Size mismatch" : "Unregistered"}</span>
                    </>
                  )}
                </span>
                <span className="font-mono text-[11px] text-ink-subtle">{asset.manifest.key}</span>
              </div>
              {asset.manifest.sha256 && (
                <button
                  type="button"
                  onClick={() => copyText("sha", asset.manifest?.sha256 ?? "")}
                  className="mt-2 flex w-full items-center justify-between rounded bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink-subtle hover:text-ink"
                >
                  <span className="truncate">{asset.manifest.sha256.slice(0, 24)}…</span>
                  {copied === "sha" ? (
                    <Check className="h-3 w-3 shrink-0 text-success" />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0" />
                  )}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Core metrics */}
        <section className="space-y-2">
          <div className="text-[11px] font-medium tracking-wider uppercase text-ink-subtle">
            Geometry
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Metric label="File Size" value={formatBytes(asset.bytes)} />
            {asset.glb && (
              <>
                <Metric label="Triangles" value={formatNumber(asset.glb.triangles)} />
                <Metric label="Vertices" value={formatNumber(asset.glb.vertices)} />
                <Metric label="Draw Calls" value={String(asset.glb.drawCalls)} />
                <Metric label="Textures" value={String(asset.glb.imageCount)} />
                <Metric label="Skins" value={String(asset.glb.skinCount)} />
              </>
            )}
          </div>
          {asset.glb?.bounds && (
            <div className="rounded-md border border-hairline bg-surface-2 px-2.5 py-2">
              <div className="text-[10.5px] text-ink-subtle">Bounds (W × H × D)</div>
              <div className="mt-0.5 font-mono text-[12px] text-ink tabular-nums">
                {asset.glb.bounds.size.map((v) => v.toFixed(3)).join(" × ")} m
              </div>
              <div className="mt-1 font-mono text-[10.5px] text-ink-tertiary tabular-nums">
                Y [{asset.glb.bounds.min[1].toFixed(3)}, {asset.glb.bounds.max[1].toFixed(3)}]
              </div>
            </div>
          )}
        </section>

        {/* Materials */}
        {asset.glb && asset.glb.materials.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium tracking-wider uppercase text-ink-subtle">
                Materials
              </span>
              <span className="font-mono text-[10.5px] text-ink-tertiary">
                {asset.glb.materials.length}
              </span>
            </div>
            <div className="space-y-1.5">
              {asset.glb.materials.map((mat) => (
                <div
                  key={mat.name}
                  className="rounded-md border border-hairline bg-surface-2 px-2.5 py-2"
                >
                  <div className="truncate font-mono text-[11.5px] text-ink">{mat.name}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {mat.hasBaseColorTexture && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        Albedo
                      </span>
                    )}
                    {mat.hasNormalTexture && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        Normal
                      </span>
                    )}
                    {mat.hasMetallicRoughnessTexture && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        ORM
                      </span>
                    )}
                    {mat.hasEmissive && (
                      <span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] text-primary-hover">
                        Emissive
                      </span>
                    )}
                    {mat.unlit && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle">
                        Unlit
                      </span>
                    )}
                    {mat.doubleSided && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle">
                        2-Sided
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Scene nodes */}
        {asset.glb && asset.glb.nodeNames.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium tracking-wider uppercase text-ink-subtle">
                Nodes
              </span>
              <span className="font-mono text-[10.5px] text-ink-tertiary">
                {asset.glb.nodeNames.length}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {asset.glb.nodeNames.slice(0, 48).map((node, index) => (
                <span
                  key={`${node}-${index}`}
                  className="rounded border border-hairline bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted"
                >
                  {node}
                </span>
              ))}
              {asset.glb.nodeNames.length > 48 && (
                <span className="px-1.5 py-0.5 font-mono text-[10.5px] text-ink-tertiary">
                  +{asset.glb.nodeNames.length - 48}
                </span>
              )}
            </div>
          </section>
        )}

        {asset.glb && (
          <section className="space-y-1">
            <div className="text-[11px] font-medium tracking-wider uppercase text-ink-subtle">
              Generator
            </div>
            <div className="truncate font-mono text-[11px] text-ink-subtle">
              {asset.glb.generator}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
