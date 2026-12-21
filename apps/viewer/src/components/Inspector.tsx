import { useMessages } from "../i18n.ts";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import {
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileImage,
  FileText,
  Layers,
  Network,
  ShieldAlert,
  Triangle,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { formatBytes, formatNumber } from "../api.ts";
import { displayName, manifestStatus } from "../library.ts";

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
  const t = useMessages();
  const [result, setResult] = useState<"copied" | "copyFailed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("copied");
    } catch {
      setResult("copyFailed");
    }
  }
  return (
    <button className="copy-value" title={label} onClick={() => void copy()}>
      <span className="truncate" aria-live="polite">
        {result ? t[result] : value}
      </span>
      {result === "copied" ? <Check className="text-success" /> : <Copy />}
    </button>
  );
}

export function Inspector({ asset }: { asset?: AssetEntry }) {
  const t = useMessages();
  if (!asset) return null;
  const { manifest, glb } = asset;
  const status = manifestStatus(asset);
  const matches = status === "verified" || status === "registered";
  return (
    <aside className="details-panel">
      <div className="panel-heading">
        <h2>{t.inspector}</h2>
      </div>
      <div className="properties">
        <section className="identity">
          <h3>
            {glb ? <Box /> : asset.kind === "text" ? <FileText /> : <FileImage />}
            {displayName(asset.name)}
            <span className="extension">{asset.relativePath.split(".").pop()}</span>
          </h3>
          <CopyValue value={asset.relativePath} label={t.copyPath} />
          <dl>
            <dt>{t.category}</dt>
            <dd className="capitalize">{t[asset.category]}</dd>
            <dt>{t.fileSize}</dt>
            <dd>{formatBytes(asset.bytes)}</dd>
            {manifest && (
              <>
                <dt title={manifest.key}>{t.manifest}</dt>
                <dd title={manifest.key}>
                  {matches ? <CheckCircle2 className="text-success" /> : <ShieldAlert />}
                  {t[status]}
                </dd>
              </>
            )}
          </dl>
          {manifest?.sha256 && (
            <CopyValue value={manifest.sha256} label={matches ? t.copyHash : t.expected} />
          )}
          {asset.contentHash && !matches && (
            <CopyValue value={asset.contentHash} label={t.actual} />
          )}
        </section>
        {glb && (
          <>
            <Section title={t.geometry} icon={<Triangle />}>
              <dl>
                <dt>{t.triangles}</dt>
                <dd>{formatNumber(glb.triangles)}</dd>
                <dt>{t.vertices}</dt>
                <dd>{formatNumber(glb.vertices)}</dd>
                <dt>{t.drawCalls}</dt>
                <dd>{glb.drawCalls}</dd>
                <dt>{t.textures}</dt>
                <dd>{glb.imageCount}</dd>
                <dt>{t.skins}</dt>
                <dd>{glb.skinCount}</dd>
              </dl>
              {glb.bounds && (
                <div className="bounds">
                  <div>
                    {t.bounds} <span>{t.dimensions}</span>
                  </div>
                  <strong>{glb.bounds.size.map((v) => v.toFixed(3)).join(" × ")} m</strong>
                  <span>
                    Y [{glb.bounds.min[1].toFixed(3)}, {glb.bounds.max[1].toFixed(3)}]
                  </span>
                </div>
              )}
            </Section>
            {!!glb.materials.length && (
              <Section title={t.materials} count={glb.materials.length} icon={<Layers />}>
                {glb.materials.map((m, i) => (
                  <div className="material" key={i}>
                    {m.name}
                    <div className="tags">
                      {[
                        m.hasBaseColorTexture && t.albedo,
                        m.hasNormalTexture && t.normal,
                        m.hasMetallicRoughnessTexture && "ORM",
                        m.hasEmissive && t.emissive,
                        m.unlit && t.unlit,
                        m.doubleSided && t.doubleSided,
                      ].map((tag) => tag && <span key={tag}>{tag}</span>)}
                    </div>
                  </div>
                ))}
              </Section>
            )}
            {!!glb.nodeNames.length && (
              <Section title={t.nodes} count={glb.nodeNames.length} icon={<Network />}>
                <div className="tags">
                  {glb.nodeNames.map((name, i) => (
                    <span key={i}>{name}</span>
                  ))}
                </div>
              </Section>
            )}
            {glb.generator && (
              <section className="generator">
                {t.generator}
                <div>{glb.generator}</div>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
