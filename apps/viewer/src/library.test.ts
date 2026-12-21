import { describe, expect, it } from "vite-plus/test";
import { displayName, filterAssets, selectionIndex } from "./library.ts";

const assets = (
  [
    { id: "a", category: "cast", name: "ceo", relativePath: "cast/06-Moon.glb", kind: "glb" },
    { id: "b", category: "art", name: "ceo", relativePath: "art/ceo.png", kind: "image" },
    {
      id: "c",
      category: "props",
      name: "round_table",
      relativePath: "props/round_table-ai.glb",
      kind: "glb",
    },
  ] as const
).map((asset) => ({ ...asset, bytes: 1, modifiedAt: "" }) as const);

describe("asset library", () => {
  it("matches category, filename and display words together", () => {
    expect(filterAssets(assets, "all", " CEO  moon ")).toEqual([assets[0]]);
    expect(filterAssets(assets, "art", "ceo")).toEqual([assets[1]]);
    expect(filterAssets(assets, "all", displayName("round_table"))).toEqual([assets[2]]);
  });

  it("only selects visible results, even after a rescan", () => {
    expect(selectionIndex(assets, "b")).toBe(1);
    expect(selectionIndex(assets.slice(1), "a")).toBe(0);
    expect(selectionIndex([], "a")).toBe(-1);
  });
});
