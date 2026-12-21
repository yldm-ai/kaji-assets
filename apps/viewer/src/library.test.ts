import { describe, expect, it } from "vite-plus/test";
import { resolveLanguage } from "./i18n.ts";
import {
  displayName,
  readPreferences,
  manifestStatus,
  modelThumbnailKey,
  filterAssets,
  selectionIndex,
  sortAssets,
  comparisonFor,
  readView,
  openingView,
  viewHash,
} from "./library.ts";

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
  it("opens an animated runtime actor by default and respects source and comparison links", () => {
    expect(openingView("").asset).toBe("runtime/studio/models/ceo.glb");
    const source = "studio/cast/06-Moon.glb";
    expect(openingView(viewHash(source))).toEqual({ asset: source, compare: null });
    expect(openingView(viewHash(source, "other"))).toEqual({ asset: source, compare: "other" });
  });
  it("ignores invalid library preferences and preserves favorite paths", () => {
    expect(readPreferences("bad json")).toEqual(readPreferences(null));
    expect(
      readPreferences('{"compact":"true","order":"oops","favorites":[null,"a","a",42]}'),
    ).toEqual({ compact: false, order: "catalog", favorites: ["a"] });
    expect(
      readPreferences('{"compact":true,"order":"size","favorites":["runtime/studio/x.glb"]}'),
    ).toEqual({ compact: true, order: "size", favorites: ["runtime/studio/x.glb"] });
  });
  it("searches displayed names, normalized filenames and favorite ids together", () => {
    expect(filterAssets(assets, "all", "ｒｏｕｎｄ table")).toEqual([assets[2]]);
    expect(filterAssets(assets, "all", "CEO", ["b"])).toEqual([assets[1]]);
    expect(filterAssets(assets, "all", "", [])).toEqual([]);
  });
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

describe("inspection workflow", () => {
  it("distinguishes a registered legacy entry from verified or modified content", () => {
    const item = { ...assets[0], manifest: { key: "ceo", registered: true, sha256: "expected" } };
    expect(manifestStatus(item)).toBe("registered");
    expect(manifestStatus({ ...item, contentHash: "expected" })).toBe("verified");
    expect(manifestStatus({ ...item, contentHash: "different" })).toBe("hashMismatch");
    expect(manifestStatus({ ...item, manifest: { ...item.manifest, sizeMatches: false } })).toBe(
      "mismatch",
    );
  });
  it("uses a size-matched legacy thumbnail without claiming hash verification", () => {
    const manifest = {
      key: "ceo",
      registered: true,
      sha256: "9b109c5e24582fb4",
      sizeMatches: true,
    };
    const item = { ...assets[0], manifest };
    expect(modelThumbnailKey(item)).toBe("ceo-9b109c5e2458");
    expect(manifestStatus(item)).toBe("registered");
    expect(modelThumbnailKey({ ...item, contentHash: manifest.sha256 })).toBe("ceo-9b109c5e2458");
    expect(modelThumbnailKey({ ...item, contentHash: "changed" })).toBeUndefined();
    expect(
      modelThumbnailKey({ ...item, manifest: { ...manifest, sizeMatches: false } }),
    ).toBeUndefined();
    expect(
      modelThumbnailKey({ ...item, manifest: { ...manifest, sizeMatches: undefined } }),
    ).toBeUndefined();
    expect(
      modelThumbnailKey({ ...item, manifest: { ...manifest, registered: false } }),
    ).toBeUndefined();
    expect(
      modelThumbnailKey({ ...item, manifest: { ...manifest, sha256: undefined } }),
    ).toBeUndefined();
  });
  it("keeps runtime thumbnails separate from same-name sources", () => {
    const item = { ...assets[0], category: "runtime" as const };
    expect(modelThumbnailKey(item)).toBeUndefined();
    expect(modelThumbnailKey({ ...item, contentHash: "9b109c5e24582fb4" })).toBe(
      "runtime-ceo-9b109c5e2458",
    );
  });
  it("prefers matching runtime models and otherwise pairs portraits by name", () => {
    const model = {
      ...assets[2],
      id: "runtime",
      category: "build" as const,
      name: "prop_round_table",
    };
    const all = [...assets, model];
    expect(comparisonFor(assets[2], all)).toBe(model);
    expect(comparisonFor(model, all)).toBe(assets[2]);
    expect(comparisonFor(assets[0], all)).toBe(assets[1]);
    expect(comparisonFor(assets[0], [assets[0]])).toBeUndefined();
  });
  it("sorts filtered assets without changing the catalog order", () => {
    const items = [assets[0], { ...assets[1], bytes: 55 }, assets[2]];
    expect(sortAssets(items, "size")[0].id).toBe("b");
    expect(sortAssets(items, "catalog")[0].id).toBe("a");
  });
  it("round-trips paths in comparison links and omits duplicate IDs", () => {
    const a = "some/米 + #&.glb",
      b = "motion/art/ken.png";
    expect(readView(viewHash(a, b))).toEqual({ asset: a, compare: b });
    expect(readView(viewHash(b, b))).toEqual({ asset: b, compare: null });
    expect(readView("")).toEqual({ asset: null, compare: null });
  });
});

describe("runtime assets", () => {
  it("finds the matching exhibit and groups files for translated searches", () => {
    const award = { ...assets[2], name: "award" };
    const output = {
      ...award,
      id: "runtime/studio/models/exhibit_award.glb",
      category: "runtime" as const,
      name: "exhibit_award",
    };
    const layout = {
      ...output,
      id: "runtime/studio/models/office.layout.json",
      name: "office.layout",
      kind: "text" as const,
    };
    expect(comparisonFor(award, [award, output])).toBe(output);
    expect(comparisonFor(output, [award, output])).toBe(award);
    expect(filterAssets([output, layout], "documents", "文件")).toEqual([layout]);
    expect(filterAssets([output, layout], "props", "award")).toEqual([output]);
  });
});
