// Run from apps/viewer with node scripts/export-maps.mjs [runtime directory]. Requires yq v4.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  dedup,
  flatten,
  join,
  meshopt,
  simplify,
  textureCompress,
  weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const source = path.resolve(process.argv[2] ?? "../../runtime", "studio");
const scene = JSON.parse(
  execFileSync("yq", ["-o=json", path.join(source, "office.scene.yaml")], { encoding: "utf8" }),
);
const models = path.join(source, "models");
const out = "public/maps";
const layer = (name) => scene.layers.find((l) => l.name === name).objects;
const used = new Set();
function include(name) {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("Invalid model name: " + name);
  used.add(name);
  return name;
}
const model = (object) => include(path.basename(object.model, ".glb"));
const campus = layer("campus");
const scenery = campus.filter((o) => ["horizon", "bay", "garden"].includes(o.id)).map(model);
const districts = campus
  .filter((o) => o.model && !["horizon", "bay", "hall", "garden", "star", "spirit"].includes(o.id))
  .map((o) => ({ id: o.id, model: model(o), z: o.posZ ?? 0 }));
const office = {};
for (const obj of layer("office")) {
  if (!obj.model) continue;
  const id = obj.id.replace(/^room_/, "").replace(/^office_/, "");
  const props = (obj.children ?? [])
    .filter((child) => child.model && !child.id.startsWith("wall_"))
    .map((child) => ({
      model: model(child),
      x: child.x ?? 0,
      y: child.y ?? 0,
      z: child.posZ ?? 0,
      yaw: child.rotY ?? 0,
      scale: child.scaleX ?? 1,
    }));
  office[id] = { model: model(obj), props };
}
const floors = {};
for (const key of ["office", "research", "engineering", "creative", "publishing"]) {
  const layout = JSON.parse(await readFile(path.join(models, key + ".layout.json"), "utf8"));
  floors[key] = {
    bounds: layout.bounds,
    rooms: layout.rooms.map(({ id, center, inside, half }) => {
      if (!office[id]) throw new Error("Missing room: " + id);
      return { id, x: center[0], z: center[1], half, insideX: inside[0], insideZ: inside[1] };
    }),
  };
}
const cast = layer("cast")
  .filter((actor) => !actor.id.startsWith("shade"))
  .map(model);
const staff = [
  ...new Set(
    layer("staff")
      .filter((o) => o.model?.endsWith("_staff.glb"))
      .map(model),
  ),
];
for (const name of [
  "spirit",
  "star",
  "shadow",
  "petal",
  "exhibit_award",
  "exhibit_kiosk",
  "exhibit_camera",
  "exhibit_easel",
])
  include(name);
await mkdir(out, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const digest = createHash("sha256");
for (const name of used) {
  const doc = await io.read(path.join(models, name + ".glb"));
  const actor = cast.includes(name) || staff.includes(name);
  const prop = name.startsWith("prop_");
  // Consolidate the thousands of architectural parts into material batches before delivery.
  if (!actor && name !== "spirit") await doc.transform(dedup(), flatten(), join());
  if (prop || actor)
    await doc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: actor ? 0.32 : 0.25, error: 0.003 }),
    );
  const size = prop ? 384 : 768;
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [size, size], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  const bytes = await io.writeBinary(doc);
  digest.update(bytes);
  await writeFile(path.join(out, name + ".glb"), bytes);
  console.log(name, bytes.length);
}
const revision = digest.digest("hex");
const officeRevision = createHash("sha256").update(JSON.stringify(scene)).digest("hex");
// Keep the full scene hierarchy for editable exports, including non-rendered lights and staff slots.
await writeFile("src/editor/office.json", JSON.stringify(scene, null, 2) + "\n");
await writeFile(
  "src/maps/scene.json",
  JSON.stringify(
    { revision, officeRevision, scenery, districts, office, floors, cast, staff },
    null,
    2,
  ) + "\n",
);
execFileSync("pnpm", ["exec", "vp", "fmt", "src/maps/scene.json", "src/editor/office.json"]);
