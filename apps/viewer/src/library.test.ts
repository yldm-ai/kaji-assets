import { describe, expect, it } from "vite-plus/test";
import { resolveLanguage } from "./i18n.ts";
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

  it("matches translated category names without changing the search when switching languages", () => {
    expect(filterAssets(assets, "all", "角色 CEO")).toEqual([assets[0]]);
    expect(filterAssets(assets, "all", "小物")).toEqual([assets[2]]);
    expect(filterAssets(assets, "all", "美术")).toEqual([assets[1]]);
  });

  it("only selects visible results, even after a rescan", () => {
    expect(selectionIndex(assets, "b")).toBe(1);
    expect(selectionIndex(assets.slice(1), "a")).toBe(0);
    expect(selectionIndex([], "a")).toBe(-1);
  });
});

describe("viewer language", () => {
  it("prefers a supported manual choice", () => {
    expect(resolveLanguage("ja", ["en-US"])).toBe("ja");
    expect(resolveLanguage("zh-CN", ["ja"])).toBe("zh-CN");
  });
  it("uses the first supported browser preference including regional tags", () => {
    expect(resolveLanguage(null, ["fr", "ja-JP", "zh-CN"])).toBe("ja");
    expect(resolveLanguage("unknown", ["zh-Hans-CN"])).toBe("zh-CN");
    expect(resolveLanguage(null, ["en-GB", "ja"])).toBe("en");
  });
  it("falls back to English for unsupported or missing preferences", () => {
    expect(resolveLanguage(null, [])).toBe("en");
    expect(resolveLanguage("constructor", ["de-DE"])).toBe("en");
  });
});
