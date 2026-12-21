import { createReadStream } from "node:fs";
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveAssetFile, scanCatalog } from "@kaji-assets/catalog/scan";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "../..");
const isStaticExport = process.env.KAJI_STATIC_EXPORT === "1";
const pagesOutDir = path.resolve(appDir, "dist-pages");

const MIME_TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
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

function kajiAssetsPlugin(): Plugin {
  const middleware = createAssetMiddleware();
  return {
    name: "kaji-assets-server",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    async closeBundle() {
      if (!isStaticExport) return;
      const snapshot = await scanCatalog(repoRoot);
      await mkdir(pagesOutDir, { recursive: true });
      await writeFile(path.join(pagesOutDir, "catalog.json"), JSON.stringify(snapshot));
      await writeFile(path.join(pagesOutDir, ".nojekyll"), "");
      for (const entry of snapshot.assets) {
        const src = resolveAssetFile(repoRoot, entry.relativePath);
        if (!src) continue;
        const dest = path.join(pagesOutDir, "files", ...entry.relativePath.split("/"));
        await mkdir(path.dirname(dest), { recursive: true });
        await copyFile(src, dest);
      }
      console.log(`Exported ${snapshot.assets.length} static assets to ${pagesOutDir}`);
    },
  };
}

export default defineConfig({
  base: isStaticExport ? (process.env.VIEWER_BASE ?? "./") : "/",
  plugins: [react(), tailwindcss(), kajiAssetsPlugin()],
  build: isStaticExport
    ? {
        outDir: "dist-pages",
        emptyOutDir: true,
      }
    : undefined,
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
