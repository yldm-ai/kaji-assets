export type AssetCategory = "cast" | "props" | "build" | "art" | "documents" | "runtime";

export type AssetKind = "glb" | "image" | "text";

export interface MaterialSummary {
  name: string;
  hasBaseColorTexture: boolean;
  hasNormalTexture: boolean;
  hasMetallicRoughnessTexture: boolean;
  hasEmissive: boolean;
  doubleSided: boolean;
  unlit: boolean;
}

export interface ImageSummary {
  name: string;
  mimeType: string;
}

export interface BoundsSummary {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface GlbStats {
  generator: string;
  triangles: number;
  vertices: number;
  drawCalls: number;
  meshCount: number;
  materialCount: number;
  textureCount: number;
  imageCount: number;
  skinCount: number;
  animationCount: number;
  nodeNames: string[];
  materials: MaterialSummary[];
  images: ImageSummary[];
  bounds: BoundsSummary | null;
}

export interface ManifestRecord {
  key: string;
  registered: boolean;
  expectedBytes?: number;
  sha256?: string;
  sizeMatches?: boolean;
}

export interface AssetEntry {
  id: string;
  name: string;
  category: AssetCategory;
  kind: AssetKind;
  relativePath: string;
  bytes: number;
  previewBytes?: number;
  modifiedAt: string;
  /** SHA-256 of the scanned file. The manifest digest is the expected value. */
  contentHash?: string;
  manifest?: ManifestRecord;
  glb?: GlbStats;
}

export interface CatalogSnapshot {
  generatedAt: string;
  tools: Record<string, string>;
  hasBuildDir: boolean;
  counts: Record<AssetCategory, number>;
  totalBytes: number;
  assets: AssetEntry[];
}
