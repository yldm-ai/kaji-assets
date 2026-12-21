import { open } from "node:fs/promises";
import type { BoundsSummary, GlbStats, ImageSummary, MaterialSummary } from "./types.ts";

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK_TYPE = 0x4e4f534a;

interface GltfAccessor {
  count?: number;
  min?: number[];
  max?: number[];
}

interface GltfPrimitive {
  indices?: number;
  attributes?: Record<string, number>;
  mode?: number;
}

interface GltfMesh {
  primitives?: GltfPrimitive[];
}

interface GltfMaterial {
  name?: string;
  doubleSided?: boolean;
  normalTexture?: unknown;
  emissiveFactor?: number[];
  emissiveTexture?: unknown;
  pbrMetallicRoughness?: {
    baseColorTexture?: unknown;
    metallicRoughnessTexture?: unknown;
  };
  extensions?: Record<string, unknown>;
}

interface GltfImage {
  name?: string;
  mimeType?: string;
}

interface GltfNode {
  name?: string;
}

interface GltfDoc {
  asset?: { generator?: string };
  accessors?: GltfAccessor[];
  meshes?: GltfMesh[];
  materials?: GltfMaterial[];
  textures?: unknown[];
  images?: GltfImage[];
  skins?: unknown[];
  animations?: unknown[];
  nodes?: GltfNode[];
}

export function parseGlbJsonChunk(bytes: Uint8Array): GltfDoc {
  if (bytes.byteLength < 20) {
    throw new Error("GLB buffer too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new Error(`Invalid GLB magic: 0x${magic.toString(16)}`);
  }
  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== JSON_CHUNK_TYPE) {
    throw new Error(`Expected JSON chunk first, got 0x${chunkType.toString(16)}`);
  }
  if (20 + chunkLength > bytes.byteLength) {
    throw new Error("GLB JSON chunk truncated");
  }
  const jsonText = new TextDecoder("utf-8").decode(bytes.subarray(20, 20 + chunkLength));
  return JSON.parse(jsonText) as GltfDoc;
}

export function extractGlbStats(doc: GltfDoc): GlbStats {
  const accessors = doc.accessors ?? [];
  const meshes = doc.meshes ?? [];
  let triangles = 0;
  let vertices = 0;
  let drawCalls = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let hasBounds = false;

  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      drawCalls += 1;
      const mode = prim.mode ?? 4;
      const posIdx = prim.attributes?.POSITION;
      const posAcc = posIdx !== undefined ? accessors[posIdx] : undefined;
      if (posAcc?.count) {
        vertices += posAcc.count;
      }
      if (posAcc?.min && posAcc.min.length >= 3 && posAcc.max && posAcc.max.length >= 3) {
        hasBounds = true;
        for (let axis = 0; axis < 3; axis += 1) {
          min[axis] = Math.min(min[axis], posAcc.min[axis]);
          max[axis] = Math.max(max[axis], posAcc.max[axis]);
        }
      }
      if (mode === 4) {
        if (prim.indices !== undefined) {
          const count = accessors[prim.indices]?.count ?? 0;
          triangles += Math.floor(count / 3);
        } else if (posAcc?.count) {
          triangles += Math.floor(posAcc.count / 3);
        }
      }
    }
  }

  let bounds: BoundsSummary | null = null;
  if (hasBounds) {
    const round = (n: number) => Math.round(n * 1000) / 1000;
    bounds = {
      min: [round(min[0]), round(min[1]), round(min[2])],
      max: [round(max[0]), round(max[1]), round(max[2])],
      size: [round(max[0] - min[0]), round(max[1] - min[1]), round(max[2] - min[2])],
    };
  }

  const materials: MaterialSummary[] = (doc.materials ?? []).map((mat, index) => {
    const emissiveFactor = mat.emissiveFactor ?? [0, 0, 0];
    const hasEmissive =
      Boolean(mat.emissiveTexture) || emissiveFactor.some((channel) => channel > 0);
    return {
      name: mat.name || `material_${index}`,
      hasBaseColorTexture: Boolean(mat.pbrMetallicRoughness?.baseColorTexture),
      hasNormalTexture: Boolean(mat.normalTexture),
      hasMetallicRoughnessTexture: Boolean(mat.pbrMetallicRoughness?.metallicRoughnessTexture),
      hasEmissive,
      doubleSided: Boolean(mat.doubleSided),
      unlit: Boolean(mat.extensions && "KHR_materials_unlit" in mat.extensions),
    };
  });

  const images: ImageSummary[] = (doc.images ?? []).map((img, index) => ({
    name: img.name || `image_${index}`,
    mimeType: img.mimeType || "application/octet-stream",
  }));

  const nodeNames = (doc.nodes ?? [])
    .map((node) => node.name?.trim() ?? "")
    .filter((name) => name.length > 0);

  return {
    generator: doc.asset?.generator ?? "unknown",
    triangles,
    vertices,
    drawCalls,
    meshCount: meshes.length,
    materialCount: materials.length,
    textureCount: (doc.textures ?? []).length,
    imageCount: images.length,
    skinCount: (doc.skins ?? []).length,
    animationCount: (doc.animations ?? []).length,
    nodeNames,
    materials,
    images,
    bounds,
  };
}

export function parseGlbStats(bytes: Uint8Array): GlbStats {
  return extractGlbStats(parseGlbJsonChunk(bytes));
}

/** Read only the GLB header and JSON chunk from disk so large embedded textures are never buffered. */
export async function readGlbStatsFromFile(filePath: string): Promise<GlbStats> {
  const handle = await open(filePath, "r");
  try {
    const header = Buffer.alloc(20);
    const { bytesRead } = await handle.read(header, 0, 20, 0);
    if (bytesRead < 20) {
      throw new Error(`GLB file too short: ${filePath}`);
    }
    const magic = header.readUInt32LE(0);
    if (magic !== GLB_MAGIC) {
      throw new Error(`Invalid GLB header in ${filePath}`);
    }
    const chunkLength = header.readUInt32LE(12);
    const chunkType = header.readUInt32LE(16);
    if (chunkType !== JSON_CHUNK_TYPE) {
      throw new Error(`Unexpected first chunk type in ${filePath}`);
    }
    const chunk = Buffer.alloc(20 + chunkLength);
    header.copy(chunk, 0, 0, 20);
    const body = await handle.read(chunk, 20, chunkLength, 20);
    if (body.bytesRead < chunkLength) {
      throw new Error(`Truncated JSON chunk in ${filePath}`);
    }
    return parseGlbStats(chunk);
  } finally {
    await handle.close();
  }
}
