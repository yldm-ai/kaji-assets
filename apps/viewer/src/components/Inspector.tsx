import type { AssetEntry } from "@kaji-assets/catalog/types";
import {
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileImage,
  Layers,
  Network,
  ShieldAlert,
  Triangle,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { formatBytes, formatNumber } from "../api.ts";
import { displayName } from "../library.ts";

function Section({
  title,
  children,
  icon,
  count,
}: {
  title: string;
  children: ReactNode;
  icon: ReactNode;
  count?: number;
}) {
  return (
    <details open>
      <summary>
        {icon}
        {title}
        {count !== undefined && <span className="count">{count}</span>}
        <ChevronDown className="ml-auto" />
      </summary>
      {children}
    </details>
  );
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(""), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("Copied");
    } catch {
      setResult("Copy failed");
    }
  }
  return (
    <button className="copy-value" title={`Copy ${label}`} onClick={() => void copy()}>
      <span className="truncate" aria-live="polite">
        {result || value}
      </span>
      {result === "Copied" ? <Check className="text-success" /> : <Copy />}
    </button>
  );
}

export function Inspector({ asset }: { asset?: AssetEntry }) {
  if (!asset) return null;
  const { manifest, glb } = asset;
  const registered = manifest?.registered && manifest.sizeMatches !== false;
  return (
    <aside className="details-panel">
      <div className="panel-heading">
        <h2>Inspector</h2>
      </div>
      <div className="properties">
        <section className="identity">
          <h3>
            {glb ? <Box /> : <FileImage />}
            {displayName(asset.name)}
            <span className="extension">{asset.relativePath.split(".").pop()}</span>
          </h3>
          <CopyValue value={asset.relativePath} label="path" />
          <dl>
            <dt>Category</dt>
            <dd className="capitalize">{asset.category}</dd>
            <dt>File size</dt>
            <dd>{formatBytes(asset.bytes)}</dd>
            {manifest && (
              <>
                <dt title={manifest.key}>Manifest</dt>
                <dd title={manifest.key}>
                  {registered ? <CheckCircle2 className="text-success" /> : <ShieldAlert />}
                  {registered
                    ? "Registered"
                    : manifest.registered
                      ? "Size mismatch"
                      : "Unregistered"}
                </dd>
              </>
            )}
          </dl>
          {manifest?.sha256 && <CopyValue value={manifest.sha256} label="SHA-256" />}
        </section>
        {glb && (
          <>
            <Section title="Geometry" icon={<Triangle />}>
              <dl>
                <dt>Triangles</dt>
                <dd>{formatNumber(glb.triangles)}</dd>
                <dt>Vertices</dt>
                <dd>{formatNumber(glb.vertices)}</dd>
                <dt>Draw calls</dt>
                <dd>{glb.drawCalls}</dd>
                <dt>Textures</dt>
                <dd>{glb.imageCount}</dd>
                <dt>Skins</dt>
                <dd>{glb.skinCount}</dd>
              </dl>
              {glb.bounds && (
                <div className="bounds">
                  <div>
                    Bounds <span>W × H × D</span>
                  </div>
                  <strong>{glb.bounds.size.map((v) => v.toFixed(3)).join(" × ")} m</strong>
                  <span>
                    Y [{glb.bounds.min[1].toFixed(3)}, {glb.bounds.max[1].toFixed(3)}]
                  </span>
                </div>
              )}
            </Section>
            {!!glb.materials.length && (
              <Section title="Materials" count={glb.materials.length} icon={<Layers />}>
                {glb.materials.map((m, i) => (
                  <div className="material" key={i}>
                    {m.name}
                    <div className="tags">
                      {[
                        m.hasBaseColorTexture && "Albedo",
                        m.hasNormalTexture && "Normal",
                        m.hasMetallicRoughnessTexture && "ORM",
                        m.hasEmissive && "Emissive",
                        m.unlit && "Unlit",
                        m.doubleSided && "2-Sided",
                      ].map((t) => t && <span key={t}>{t}</span>)}
                    </div>
                  </div>
                ))}
              </Section>
            )}
            {!!glb.nodeNames.length && (
              <Section title="Nodes" count={glb.nodeNames.length} icon={<Network />}>
                <div className="tags">
                  {glb.nodeNames.map((name, i) => (
                    <span key={i}>{name}</span>
                  ))}
                </div>
              </Section>
            )}
            {glb.generator && (
              <section className="generator">
                Generator<div>{glb.generator}</div>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
