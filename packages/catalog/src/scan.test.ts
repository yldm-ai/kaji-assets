import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { resolveAssetFile, scanCatalog } from "./scan.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("scanCatalog", () => {
  it("indexes all registered source assets in kaji-assets", async () => {
    const snapshot = await scanCatalog(repoRoot);
    expect(snapshot.counts.cast).toBe(7);
    expect(snapshot.counts.props).toBe(14);
    expect(snapshot.counts.art).toBe(13);

    const award = snapshot.assets.find((item) => item.relativePath === "studio/props/award-ai.glb");
    expect(award).toBeDefined();
    expect(award?.manifest?.registered).toBe(true);
    expect(award?.manifest?.sizeMatches).toBe(true);
    expect(award?.glb?.triangles).toBeGreaterThan(4000);
    expect(award?.glb?.imageCount).toBe(3);

    const ceo = snapshot.assets.find((item) => item.relativePath === "studio/cast/06-Moon.glb");
    expect(ceo?.name).toBe("ceo");
    expect(ceo?.manifest?.sizeMatches).toBe(true);
  });

  it("rejects path traversal and non-asset prefixes", () => {
    expect(resolveAssetFile(repoRoot, "studio/props/award-ai.glb")).toBe(
      path.join(repoRoot, "studio/props/award-ai.glb"),
    );
    expect(resolveAssetFile(repoRoot, "../kaji/README.md")).toBeNull();
    expect(resolveAssetFile(repoRoot, "studio/../../etc/passwd")).toBeNull();
    expect(resolveAssetFile(repoRoot, "package.json")).toBeNull();
  });
});
