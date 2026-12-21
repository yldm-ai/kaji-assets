import layout from "../../../studio/models/layout-edits.json";
import { mkdtemp, mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { resolveAssetFile, scanCatalog } from "./scan.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("scanCatalog", () => {
  it("indexes all registered source assets in kaji-assets", async () => {
    const snapshot = await scanCatalog(repoRoot);
    const custom = snapshot.assets.filter((a) => a.id.startsWith("studio/library/files/"));
    expect(snapshot.counts.cast).toBe(7);
    expect(snapshot.counts.props).toBe(14 + custom.filter((a) => a.kind === "glb").length);
    expect(snapshot.counts.art).toBe(13 + custom.filter((a) => a.kind === "image").length);
    const documents = snapshot.assets.filter(
      (item) => item.category === "documents" && !custom.includes(item),
    );
    expect(snapshot.counts.documents).toBe(6 + custom.filter((a) => a.kind === "text").length);
    expect(documents.map((item) => item.relativePath).sort()).toEqual([
      "studio/models/props/board.cad.yaml",
      "studio/models/props/desk.cad.yaml",
      "studio/models/props/monitor.cad.yaml",
      "studio/models/props/shelf.cad.yaml",
      "studio/office.scene.yaml",
      "studio/sources.json",
    ]);
    expect(
      documents.every((item) => item.kind === "text" && item.contentHash && !item.manifest),
    ).toBe(true);
    const runtime = snapshot.assets.filter((a) => a.category === "runtime");
    const walls = layout.walls as { id: string }[];
    expect(
      runtime
        .filter((a) => a.kind === "glb" && /^wall_\d+$/.test(a.name))
        .map((a) => a.name)
        .sort(),
    ).toEqual(walls.map((w) => w.id).sort());
    expect(snapshot.counts.runtime).toBe(120 + walls.length);
    expect(runtime.filter((a) => a.kind === "glb")).toHaveLength(74 + walls.length);
    expect(runtime.filter((a) => a.kind === "image")).toHaveLength(40);
    expect(runtime.filter((a) => a.kind === "text")).toHaveLength(6);
    expect(runtime.every((a) => a.contentHash && resolveAssetFile(repoRoot, a.relativePath))).toBe(
      true,
    );
    expect(runtime.find((a) => a.name === "office_floor")?.glb?.triangles).toBeGreaterThan(0);

    const award = snapshot.assets.find((item) => item.relativePath === "studio/props/award-ai.glb");
    expect(award).toBeDefined();
    expect(award?.manifest?.registered).toBe(true);
    expect(award?.manifest?.sizeMatches).toBe(true);
    expect(
      snapshot.assets
        .filter((a) => a.manifest?.registered)
        .every((a) => a.manifest?.sha256 === a.contentHash),
    ).toBe(true);
    expect(award?.glb?.triangles).toBeGreaterThan(4000);
    expect(award?.glb?.imageCount).toBe(3);

    const ceo = snapshot.assets.find((item) => item.relativePath === "studio/cast/06-Moon.glb");
    expect(ceo?.name).toBe("ceo");
    expect(ceo?.manifest?.sizeMatches).toBe(true);
  }, 30_000);

  it("indexes saved library files with paths the viewer can load", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "kaji-library-"));
    try {
      const folder = "studio/library/files";
      await mkdir(path.join(root, folder), { recursive: true });
      await copyFile(
        path.join(repoRoot, "studio/sources.json"),
        path.join(root, "studio/sources.json"),
      );
      await copyFile(
        path.join(repoRoot, "motion/art/ceo.png"),
        path.join(root, folder, "profile.png"),
      );
      await writeFile(path.join(root, folder, "notes.md"), "Release notes");
      await writeFile(path.join(root, folder, "unsupported.bin"), "skip");
      const snapshot = await scanCatalog(root);
      const saved = snapshot.assets.filter((a) => a.id.startsWith(folder + "/"));
      expect(saved.map((a) => [a.name, a.category])).toEqual([
        ["profile", "art"],
        ["notes", "documents"],
      ]);
      for (const asset of saved) {
        expect(asset.contentHash).toBeTruthy();
        expect(resolveAssetFile(root, asset.relativePath)).toBe(path.join(root, asset.id));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("detects changes to artwork even when the file size is unchanged", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "kaji-catalog-"));
    try {
      await mkdir(path.join(root, "studio"));
      await copyFile(
        path.join(repoRoot, "studio/sources.json"),
        path.join(root, "studio/sources.json"),
      );
      await mkdir(path.join(root, "motion/art"), { recursive: true });
      const file = path.join(root, "motion/art/ceo.png");
      await copyFile(path.join(repoRoot, "motion/art/ceo.png"), file);
      await writeFile(path.join(root, "studio/private.yaml"), "");
      const snapshot = await scanCatalog(root);
      expect(snapshot.assets.some((a) => a.name === "private")).toBe(false);
      const [original] = snapshot.assets;
      expect(original.contentHash).toBe(original.manifest?.sha256);
      await writeFile(file, Buffer.alloc(original.bytes));
      const [changed] = (await scanCatalog(root)).assets;
      expect(changed.bytes).toBe(original.bytes);
      expect(changed.contentHash).toBeDefined();
      expect(changed.contentHash).not.toBe(changed.manifest?.sha256);
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it("rejects path traversal and non-asset prefixes", () => {
    expect(resolveAssetFile(repoRoot, "studio/props/award-ai.glb")).toBe(
      path.join(repoRoot, "studio/props/award-ai.glb"),
    );
    expect(resolveAssetFile(repoRoot, "../kaji/README.md")).toBeNull();
    expect(resolveAssetFile(repoRoot, "studio/../../etc/passwd")).toBeNull();
    expect(resolveAssetFile(repoRoot, "runtime/go.mod")).toBeNull();
    expect(resolveAssetFile(repoRoot, "runtime/studio/files.go")).toBeNull();
    expect(resolveAssetFile(repoRoot, "runtime/studio/models/../../../package.json")).toBeNull();
    expect(resolveAssetFile(repoRoot, "package.json")).toBeNull();
  });
});
