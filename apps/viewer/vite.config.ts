import { studioServer } from "./scripts/studio-server.ts";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AssetEntry } from "@kaji-assets/catalog/types";
// Bundle the scanner with the config so Vite restarts the middleware when the catalog code changes.
import { resolveAssetFile, scanCatalog } from "../../packages/catalog/src/scan.ts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "../..");
const isStaticExport = process.env.KAJI_STATIC_EXPORT === "1";
// Keep the preload and the viewer on the same catalog schema after upgrades.
const catalogPath = "catalog.json?v=3";
const pagesOutDir = path.resolve(appDir, "dist-pages");

const MIME_TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".yaml": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function createAssetMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rawUrl = req.url ?? "/";
    const parsed = new URL(rawUrl, "http://127.0.0.1");

    if (parsed.pathname === "/api/catalog" && req.method === "GET") {
      try {
        const snapshot = await scanCatalog(repoRoot);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify(snapshot));
      } catch (err) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (parsed.pathname.startsWith("/assets/") && (req.method === "GET" || req.method === "HEAD")) {
      const rel = decodeURIComponent(parsed.pathname.slice("/assets/".length));
      const target = resolveAssetFile(repoRoot, rel);
      if (!target) {
        res.statusCode = 403;
        res.end("Forbidden");
        return;
      }
      try {
        const info = await stat(target);
        if (!info.isFile()) {
          res.statusCode = 404;
          res.end("Not Found");
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.statusCode = 200;
        res.setHeader("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
        res.setHeader("Content-Length", String(info.size));
        res.setHeader("Cache-Control", "no-cache");
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = createReadStream(target);
        stream.on("error", () => {
          if (!res.headersSent) {
            res.statusCode = 500;
          }
          res.end();
        });
        stream.pipe(res);
      } catch {
        res.statusCode = 404;
        res.end("Not Found");
      }
      return;
    }

    next();
  };
}

async function exportStaticPages(): Promise<void> {
  const snapshot = await scanCatalog(repoRoot);
  await mkdir(pagesOutDir, { recursive: true });
  await writeFile(path.join(pagesOutDir, ".nojekyll"), "");

  const [
    { NodeIO },
    { ALL_EXTENSIONS },
    { meshopt, textureCompress },
    { MeshoptEncoder },
    { default: sharp },
  ] = await Promise.all([
    import("@gltf-transform/core"),
    import("@gltf-transform/extensions"),
    import("@gltf-transform/functions"),
    import("meshoptimizer"),
    import("sharp"),
  ]);

  await MeshoptEncoder.ready;

  const glbEntries: AssetEntry[] = [];
  for (const entry of snapshot.assets) {
    const src = resolveAssetFile(repoRoot, entry.relativePath);
    if (!src) continue;
    const dest = path.join(pagesOutDir, "files", ...entry.relativePath.split("/"));
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(src, dest);
    if (entry.kind === "glb") {
      glbEntries.push(entry);
    }
  }

  let totalRawGlb = 0;
  let totalPreviewGlb = 0;
  const concurrency = 4;
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, glbEntries.length) }, async () => {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      "meshopt.encoder": MeshoptEncoder,
    });
    while (cursor < glbEntries.length) {
      const entry = glbEntries[cursor++];
      if (!entry) break;
      const src = resolveAssetFile(repoRoot, entry.relativePath);
      if (!src) continue;
      totalRawGlb += entry.bytes;
      try {
        const doc = await io.read(src);
        const isCast = entry.category === "cast";
        const maxTex = isCast ? 2048 : 1536;
        await doc.transform(
          textureCompress({
            encoder: sharp,
            targetFormat: "webp",
            resize: [maxTex, maxTex],
            quality: isCast ? 88 : 86,
          }),
          meshopt({
            encoder: MeshoptEncoder,
            level: "medium",
          }),
        );
        const compressed = await io.writeBinary(doc);
        if (compressed.byteLength < entry.bytes) {
          const previewDest = path.join(pagesOutDir, "preview", ...entry.relativePath.split("/"));
          await mkdir(path.dirname(previewDest), { recursive: true });
          await writeFile(previewDest, compressed);
          entry.previewBytes = compressed.byteLength;
          totalPreviewGlb += compressed.byteLength;
        } else {
          totalPreviewGlb += entry.bytes;
        }
      } catch (err) {
        totalPreviewGlb += entry.bytes;
        console.warn(`Preview optimization skipped for ${entry.relativePath}:`, err);
      }
    }
  });

  await Promise.all(workers);
  await writeFile(path.join(pagesOutDir, "catalog.json"), JSON.stringify(snapshot));

  const rawMb = (totalRawGlb / (1024 * 1024)).toFixed(1);
  const previewMb = (totalPreviewGlb / (1024 * 1024)).toFixed(1);
  console.log(
    `Exported ${snapshot.assets.length} static assets to ${pagesOutDir} (GLB preview: ${rawMb} MB -> ${previewMb} MB)`,
  );
}

function kajiAssetsPlugin(): Plugin {
  const middleware = createAssetMiddleware();
  return {
    name: "kaji-assets-server",
    transformIndexHtml() {
      if (!isStaticExport) return;
      return [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: `./${catalogPath}`,
            as: "fetch",
            crossorigin: "anonymous",
          },
          injectTo: "head",
        },
      ];
    },
    configureServer(server) {
      if (process.env.KAJI_STUDIO === "1") server.middlewares.use(studioServer(repoRoot));
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    async closeBundle() {
      if (!isStaticExport) return;
      await exportStaticPages();
    },
  };
}

export default defineConfig({
  define: {
    "import.meta.env.KAJI_STUDIO": JSON.stringify(
      !isStaticExport && process.env.KAJI_STUDIO === "1",
    ),
    "import.meta.env.VITE_CATALOG_PATH": JSON.stringify(catalogPath),
  },
  base: isStaticExport ? (process.env.VIEWER_BASE ?? "./") : "/",
  plugins: [react(), tailwindcss(), kajiAssetsPlugin()],
  build: isStaticExport
    ? {
        outDir: "dist-pages",
        emptyOutDir: true,
      }
    : undefined,
  server: {
    // Let the Studio handler validate the hosted origin and answer its own preflights.
    ...(process.env.KAJI_STUDIO === "1" ? { cors: false } : {}),
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
