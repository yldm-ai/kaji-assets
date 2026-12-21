import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import { maxArchiveBytes } from "../src/archive.ts";

export function studioServer(root: string) {
  const token = randomUUID();
  let busy = false;
  console.info(
    "Kaji local publishing enabled. Pair the hosted viewer with this session code:",
    token,
  );
  console.info("KAJI_LIVE_ASSETS=" + (process.env.KAJI_LIVE_ASSETS || join(root, "build/live")));
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith("/api/studio/")) return next();
    const action = req.url.slice(12);
    const origin = req.headers.origin;
    const local = origin === "http://127.0.0.1:5269";
    const hosted = origin === "https://kaji.yldm.ai";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    function end(status: number, result: unknown) {
      res.statusCode = status;
      res.end(JSON.stringify(result));
    }
    if (
      req.headers.host !== "127.0.0.1:5269" ||
      (!local && !hosted) ||
      req.socket.remoteAddress !== "127.0.0.1"
    )
      return end(403, { error: "Local Studio only" });
    if (hosted) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,X-Kaji-Studio");
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      if (req.method === "OPTIONS") return end(204, {});
    }
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/zip" ||
      req.headers["x-kaji-studio"] !== (local ? "local" : token)
    )
      return end(403, { error: "Invalid session" });
    if (!["check", "save", "publish"].includes(action))
      return end(400, { error: "Unknown command" });
    if (busy) return end(409, { error: "Another studio task is running" });
    busy = true;
    let work = "";
    try {
      const size = Number(req.headers["content-length"]);
      if (!Number.isSafeInteger(size) || size < 1 || size > maxArchiveBytes)
        return end(413, { error: "Invalid size" });
      work = await mkdtemp(join(tmpdir(), "kaji-upload-"));
      const file = join(work, "input.zip");
      await writeFile(file, req);
      if (req.aborted) return;
      const args = [join(root, "apps/viewer/scripts/apply-edits.mjs"), file];
      if (action === "save") args.push("--write");
      if (action === "publish") args.push("--live");
      const { stdout } = await promisify(execFile)(process.execPath, args, {
        cwd: root,
        maxBuffer: 16 * 1024 * 1024,
      });
      const lines = stdout.split("\n");
      end(200, {
        action,
        files: lines
          .filter((l) => /^(studio|motion)\//.test(l))
          .map((l) => l.replace(/ \d+ [a-f0-9]{64}$/, "")),
        revision: lines.find((l) => l.startsWith("Published "))?.slice(10),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const reason = message.includes("clean feature branch")
        ? "branch"
        : message.includes("replacement target")
          ? "target"
          : "invalid";
      console.error("Studio " + action + " failed", message.slice(-1500));
      end(422, { error: reason });
    } finally {
      busy = false;
      if (work) await rm(work, { recursive: true, force: true });
    }
  };
}
