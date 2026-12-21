import { describe, expect, it } from "vite-plus/test";
import { parseGlbStats } from "./glb.ts";

function makeGlb(doc: Record<string, unknown>): Uint8Array {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(doc));
  const paddedLen = Math.ceil(jsonRaw.byteLength / 4) * 4;
  const totalLen = 12 + 8 + paddedLen;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);
  view.setUint32(12, paddedLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  out.fill(0x20, 20 + jsonRaw.byteLength, 20 + paddedLen);
  return out;
}

describe("parseGlbStats", () => {
  it("extracts geometry, bounds, materials, images, and node names", () => {
    const glb = makeGlb({
      asset: { version: "2.0", generator: "test-builder" },
      accessors: [{ count: 24, min: [-0.25, 0, -0.2], max: [0.25, 1.5, 0.2] }, { count: 36 }],
      meshes: [
        {
          primitives: [{ attributes: { POSITION: 0 }, indices: 1 }],
        },
      ],
      materials: [
        {
          name: "body",
          pbrMetallicRoughness: {
            baseColorTexture: { index: 0 },
            metallicRoughnessTexture: { index: 1 },
          },
          normalTexture: { index: 2 },
        },
        {
          name: "screen",
          emissiveFactor: [0.4, 0.7, 0.8],
          extensions: { KHR_materials_unlit: {} },
        },
      ],
      textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
      images: [
        { name: "albedo", mimeType: "image/jpeg" },
        { name: "orm", mimeType: "image/jpeg" },
        { name: "normal", mimeType: "image/jpeg" },
      ],
      nodes: [{ name: "kiosk" }, { name: "screen" }, { name: "fittings" }],
    });

    const stats = parseGlbStats(glb);
    expect(stats.generator).toBe("test-builder");
    expect(stats.triangles).toBe(12);
    expect(stats.vertices).toBe(24);
    expect(stats.drawCalls).toBe(1);
    expect(stats.materialCount).toBe(2);
    expect(stats.imageCount).toBe(3);
    expect(stats.nodeNames).toEqual(["kiosk", "screen", "fittings"]);
    expect(stats.bounds).toEqual({
      min: [-0.25, 0, -0.2],
      max: [0.25, 1.5, 0.2],
      size: [0.5, 1.5, 0.4],
    });
    expect(stats.materials[0]).toMatchObject({
      name: "body",
      hasBaseColorTexture: true,
      hasNormalTexture: true,
      hasMetallicRoughnessTexture: true,
      hasEmissive: false,
      unlit: false,
    });
    expect(stats.materials[1]).toMatchObject({
      name: "screen",
      hasEmissive: true,
      unlit: true,
    });
  });

  it("rejects non-GLB payloads", () => {
    expect(() => parseGlbStats(new Uint8Array(20))).toThrow(/Invalid GLB magic/);
  });
});
