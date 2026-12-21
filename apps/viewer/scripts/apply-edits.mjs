import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, stat, lstat, mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import { scanCatalog } from "../../../packages/catalog/src/scan.ts";
import { unpack, maxArchiveBytes, maxFileBytes } from "../src/archive.ts";
import { initialLayout, validLayout } from "../src/editor/layout.ts";
import { validOffice, exportOffice, readOffice } from "../src/editor/office.ts";
import { validateText } from "../src/editor/validate.ts";
import { embeddedGlb } from "../src/embeddedGlb.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const placements = "studio/models/placements.json";
const layout = "studio/models/layout-edits.json";
const scene = "runtime/studio/office.scene.yaml";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const decode = (bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, GOWORK: "off" } });
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
async function destination(name) {
  let target = root;
  for (const part of name.split("/")) {
    target = path.join(target, part);
    const info = await lstat(target).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (info?.isSymbolicLink()) throw new Error("Refusing symlink: " + name);
  }
  return target;
}

export async function plan(entries, live = false) {
  const catalog = await scanCatalog(root);
  const known = new Map(catalog.assets.map((a) => [a.relativePath, a]));
  const manifest = JSON.parse(await readFile(path.join(root, "studio/sources.json"), "utf8"));
  const changes = new Map();
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  let updated = false;
  const targets = new Set();
  for (const [original, bytes] of Object.entries(entries)) {
    const imported = original.startsWith("imports/");
    const name = imported ? "studio/library/files/" + original.slice(8) : original;
    const custom =
      /^studio\/library\/files\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,125}\.(glb|png|jpg|jpeg|webp|yaml|yml|json|md|txt)$/u.test(
        name,
      );
    if (targets.has(name) || (imported && !custom))
      throw new Error("Invalid or duplicate filename");
    targets.add(name);
    const asset = known.get(name) ?? (custom ? { category: "library" } : undefined);
    if (imported && known.has(name) && asset?.contentHash !== sha(bytes))
      throw new Error("Use the existing library entry or choose a different filename");
    if (!bytes.length || bytes.length > maxFileBytes) throw new Error("Invalid file size: " + name);
    if (name === placements || name === layout) {
      const data = JSON.parse(decode(bytes));
      if (!(name === placements ? validOffice(data) : validLayout(data)))
        throw new Error("Invalid edits: " + name);
      changes.set(name, json(data));
      continue;
    }
    if (!asset || asset.category === "build") throw new Error("Unknown destination: " + name);
    if (
      asset.contentHash === sha(bytes) &&
      !(
        live &&
        (name.startsWith("motion/art/") ||
          name.startsWith("studio/cast/") ||
          name.startsWith("studio/props/") ||
          name.endsWith(".cad.yaml") ||
          name === "studio/office.scene.yaml")
      )
    )
      continue;
    if (name === scene && Object.hasOwn(entries, placements)) {
      if (decode(bytes) !== exportOffice(JSON.parse(decode(entries[placements]))))
        throw new Error("Conflicting scene and furniture edits");
      continue;
    }
    if (name.endsWith(".glb")) {
      embeddedGlb(bytes);
      const doc = await io.readBinary(bytes);
      if (!doc.getRoot().listMeshes().length) throw new Error("Empty model: " + name);
    } else if (/\.(png|webp|jpe?g)$/.test(name)) {
      const image = sharp(bytes, { failOn: "warning" });
      if ((await image.metadata()).format !== path.extname(name).slice(1).replace(/^jpg$/, "jpeg"))
        throw new Error("Image format mismatch: " + name);
      await image.stats();
    } else if (custom || name.endsWith(".cad.yaml") || name === "studio/office.scene.yaml") {
      const text = decode(bytes);
      if (validateText(name, text)) throw new Error("Invalid document: " + name);
      if (name === "studio/office.scene.yaml") {
        const lines = text.split(/\r?\n/);
        const original = await readFile(path.join(root, name), "utf8");
        for (const line of original
          .split(/\r?\n/)
          .filter((l) => /^      - id: (office_floor|room_)/.test(l))) {
          const start = lines.indexOf(line);
          const next = lines.findIndex((s, i) => i > start && s.startsWith("      - id: "));
          if (
            start < 0 ||
            !lines.slice(start, next === -1 ? undefined : next).includes("        children:")
          )
            throw new Error("Preserve room and children markers: " + line.trim());
        }
      }
    } else throw new Error("Read-only derived file: " + name);
    const target =
      asset.category === "runtime" ? "studio/overrides/" + name.slice("runtime/".length) : name;
    changes.set(target, bytes);
    if (!custom && (asset.category === "cast" || asset.category === "props")) {
      const spec = Object.values(manifest[asset.category]).find(
        (item) => "studio/" + asset.category + "/" + item.file === name,
      );
      if (!spec) throw new Error("Unregistered source: " + name);
      spec.sha256 = sha(bytes);
      spec.bytes = bytes.length;
      updated = true;
    } else if (Object.hasOwn(manifest.artwork, name)) {
      manifest.artwork[name] = sha(bytes);
      updated = true;
    }
  }
  if (updated) changes.set("studio/sources.json", json(manifest));
  for (const [name, bytes] of changes) {
    const file = await destination(name);
    const original = await readFile(file).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!live && original && original.equals(bytes)) changes.delete(name);
  }
  return changes;
}

async function publish(changes) {
  const live = path.resolve(process.env.KAJI_LIVE_ASSETS || path.join(root, "build/live"));
  await mkdir(live, { recursive: true });
  const rev = randomUUID(),
    out = path.join(live, rev);
  const work = await mkdtemp(path.join(tmpdir(), "kaji-live-"));
  const sourceEdits = [...changes.keys()].filter((n) => !n.startsWith("studio/overrides/"));
  const mapsOnly = sourceEdits.every((n) => n === layout || n === placements);
  try {
    if (sourceEdits.some((n) => n.startsWith("studio/library/")))
      throw new Error("Choose an existing game file as the replacement target");
    if (!sourceEdits.length) {
      for (const sub of ["studio", "motion"])
        await cp(path.join(root, "runtime", sub), path.join(out, sub), { recursive: true });
      for (const [name, data] of changes)
        await writeFile(path.join(out, name.slice("studio/overrides/".length)), data);
    } else {
      for (const sub of ["studio", "motion"])
        await cp(path.join(root, sub), path.join(work, sub), {
          recursive: true,
          filter: (file) => !file.endsWith("__pycache__") && !file.endsWith("/library"),
        });
      for (const [name, data] of changes) {
        const file = path.join(work, name);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, data);
      }
      run(
        "python3",
        [
          "studio/rebuild.py",
          "--output",
          out,
          ...(mapsOnly ? ["--preview-base", path.join(root, "runtime")] : []),
        ],
        work,
      );
    }
    const sceneData = await readFile(path.join(out, "studio/office.scene.yaml"), "utf8");
    if (validateText("office.scene.yaml", sceneData)) throw new Error("Invalid runtime scene");
    const pointer = path.join(live, rev + ".tmp");
    await writeFile(pointer, rev + "\n", { flag: "wx" });
    await rename(pointer, path.join(live, "CURRENT"));
    console.log("Published " + rev);
  } catch (e) {
    await rm(out, { recursive: true, force: true });
    throw e;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function main() {
  const [input, ...flags] = process.argv.slice(2);
  const replace = flags.find((arg) => arg.startsWith("--replace="))?.slice(10);
  const rebuild = flags.includes("--rebuild");
  const live = flags.includes("--live");
  const write = flags.includes("--write");
  if (
    !input ||
    flags.some(
      (arg) => !["--live", "--write", "--rebuild", "--replace=" + replace].includes(arg),
    ) ||
    (rebuild && !write) ||
    (live && write)
  )
    throw new Error(
      "Usage: pnpm studio:apply <bundle.zip | file> [--replace=<catalog path>] [--write [--rebuild] | --live]",
    );
  if ((await stat(input)).size > maxArchiveBytes) throw new Error("Oversized input");
  const bytes = new Uint8Array(await readFile(input));
  const entries = input.toLowerCase().endsWith(".zip")
    ? unpack(bytes)
    : { [path.basename(input)]: bytes };
  if (replace && Object.keys(entries).length !== 1)
    throw new Error("Replacement requires exactly one file");
  let inputEntries = entries;
  if (replace) inputEntries = { [replace]: Object.values(entries)[0] };
  else if (!input.toLowerCase().endsWith(".zip")) {
    if (path.basename(input) === "office.scene.yaml") {
      const items = readOffice(JSON.parse(decode(bytes)));
      if (exportOffice(items) !== decode(bytes))
        throw new Error("Expected an unmodified Viewer scene export");
      inputEntries = { [placements]: json(items) };
    } else if (path.basename(input) === "placements.json") inputEntries = { [placements]: bytes };
    else if (path.basename(input) === "layout-edits.json") inputEntries = { [layout]: bytes };
  }
  const changes = await plan(inputEntries, live);
  for (const [name, value] of changes) console.log(name, value.length, sha(value));
  if (live) {
    await publish(changes);
    return;
  }
  if (!write) {
    console.log("Dry run. No files changed.");
    return;
  }
  const branch = git("branch", "--show-current");
  if (!branch || ["main", "master"].includes(branch) || git("status", "--porcelain"))
    throw new Error("Use a clean feature branch.");
  const staged = new Map();
  try {
    for (const [name, value] of changes) {
      const file = await destination(name);
      await mkdir(path.dirname(file), { recursive: true });
      const temp = file + ".staged-" + process.pid;
      await writeFile(temp, value, { flag: "wx" });
      staged.set(temp, file);
    }
    for (const [temp, file] of staged) {
      await rename(temp, file);
      staged.delete(temp);
    }
  } finally {
    for (const temp of staged.keys()) await unlink(temp);
  }
  run("pnpm", ["sources:verify"]);
  if (!rebuild) return;
  run("python3", ["studio/rebuild.py", "--output", "runtime"]);
  if (changes.has(layout)) {
    const keep = new Set(JSON.parse(decode(changes.get(layout))).walls.map((w) => w.id));
    for (const { id } of initialLayout.walls) {
      if (/^wall_\d+$/.test(id) && !keep.has(id))
        await unlink(await destination("runtime/studio/models/" + id + ".glb"));
    }
  }
  run("go", ["test", "./..."], path.join(root, "runtime"));
  run("node", ["scripts/export-maps.mjs"], path.join(root, "apps/viewer"));
  for (const task of ["studio:test", "check", "test", "build", "build:pages"]) run("pnpm", [task]);
  console.log("Ready for review. Check the diff and open a pull request.");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
