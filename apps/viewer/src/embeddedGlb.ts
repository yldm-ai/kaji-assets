import { parseGlbJsonChunk, extractGlbStats } from "@kaji-assets/catalog/stats";

export function embeddedGlb(data: Uint8Array) {
  const doc = parseGlbJsonChunk(data);
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const json = doc as {
    asset?: { version?: string };
    buffers?: { uri?: string }[];
    images?: { uri?: string }[];
  };
  if (
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== data.length ||
    json.asset?.version !== "2.0" ||
    !doc.meshes?.length
  )
    throw new Error("Invalid GLB 2.0 model");
  if (
    [...(json.buffers ?? []), ...(json.images ?? [])].some(
      (v) => v.uri !== undefined && !v.uri.startsWith("data:"),
    )
  )
    throw new Error("Only embedded GLB resources are allowed");
  return extractGlbStats(doc);
}
