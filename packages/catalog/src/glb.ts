import { open } from "node:fs/promises";
import type { GlbStats } from "./types.ts";
import { GLB_MAGIC, JSON_CHUNK_TYPE, parseGlbStats } from "./stats.ts";
export { parseGlbJsonChunk, parseGlbStats, extractGlbStats } from "./stats.ts";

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
