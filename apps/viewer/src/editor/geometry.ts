import type { Document } from "@gltf-transform/core";
import { Matrix4 } from "three";

export type VertexPatch = {
  primitive: number;
  vertex: number;
  x?: number;
  y?: number;
  z?: number;
  u?: number;
  v?: number;
  joint?: number;
  weight?: number;
};
export type Geometry = { bindings: number[]; edits: VertexPatch[] };
export const blankGeometry: Geometry = { bindings: [], edits: [] };
const index = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function validGeometry(value: Geometry) {
  return (
    value &&
    Array.isArray(value.bindings) &&
    value.bindings.every(index) &&
    new Set(value.bindings).size === value.bindings.length &&
    Array.isArray(value.edits) &&
    value.edits.length <= 50000 &&
    value.edits.every(
      (p) =>
        p &&
        index(p.primitive) &&
        index(p.vertex) &&
        [p.x, p.y, p.z, p.u, p.v].every(
          (n) => n === undefined || (Number.isFinite(n) && Math.abs(n) <= 10000),
        ) &&
        (p.joint === undefined
          ? p.weight === undefined
          : index(p.joint) && Number.isFinite(p.weight) && p.weight! >= 0 && p.weight! <= 1),
    )
  );
}
export function primitives(doc: Document) {
  const root = doc.getRoot();
  return root.listMeshes().flatMap((mesh, m) =>
    mesh.listPrimitives().map((p) => ({
      mesh: m,
      name: mesh.getName(),
      p,
      node: root.listNodes().find((n) => n.getMesh() === mesh),
    })),
  );
}
export function vertexData(doc: Document, primitive: number, vertex: number) {
  const all = primitives(doc);
  const item = all[primitive];
  if (!item) throw new Error("Invalid primitive");
  const { p, node } = item;
  const count = p.getAttribute("POSITION")!.getCount();
  if (!index(vertex) || vertex >= count) throw new Error("Invalid vertex");
  const read = (key: string) => p.getAttribute(key)?.getElement(vertex, [] as number[]);
  return {
    primitive,
    vertex,
    count,
    mesh: item.mesh,
    total: all.length,
    name: item.name,
    position: read("POSITION")!,
    uv: read("TEXCOORD_0"),
    joints: read("JOINTS_0"),
    weights: read("WEIGHTS_0"),
    bones:
      node
        ?.getSkin()
        ?.listJoints()
        .map((j) => j.getName()) ?? [],
  };
}
export function applyGeometry(doc: Document, g: Geometry) {
  if (!validGeometry(g)) throw new Error("Invalid mesh edits");
  const root = doc.getRoot();
  const all = primitives(doc);
  const buffer = root.listBuffers()[0];
  for (const id of g.bindings) {
    const mesh = root.listMeshes()[id];
    const nodes = root.listNodes().filter((n) => n.getMesh() === mesh);
    if (!mesh || nodes.length !== 1 || nodes[0].getSkin())
      throw new Error("Choose a single unskinned mesh");
    const node = nodes[0];
    let low = Infinity,
      high = -Infinity;
    for (const p of mesh.listPrimitives()) {
      const pos = p.getAttribute("POSITION")!;
      low = Math.min(low, pos.getMin([])[1]);
      high = Math.max(high, pos.getMax([])[1]);
    }
    if (!Number.isFinite(high - low)) throw new Error("Invalid mesh bounds");
    const mid = (low + high) / 2;
    const base = doc.createNode("Root_" + id).setTranslation([0, low, 0]);
    const tip = doc.createNode("Tip_" + id).setTranslation([0, mid - low, 0]);
    node.addChild(base);
    base.addChild(tip);
    const inverse = new Float32Array(32);
    for (const [i, joint] of [base, tip].entries()) {
      new Matrix4()
        .fromArray(joint.getWorldMatrix())
        .invert()
        .multiply(new Matrix4().fromArray(node.getWorldMatrix()))
        .toArray(inverse, i * 16);
    }
    node.setSkin(
      doc
        .createSkin("Skin_" + id)
        .setSkeleton(base)
        .addJoint(base)
        .addJoint(tip)
        .setInverseBindMatrices(
          doc.createAccessor().setBuffer(buffer).setType("MAT4").setArray(inverse),
        ),
    );
    for (const p of mesh.listPrimitives()) {
      const pos = p.getAttribute("POSITION")!;
      const joints = new Uint16Array(pos.getCount() * 4),
        weights = new Float32Array(joints.length);
      for (let i = 0; i < pos.getCount(); i++) {
        joints[i * 4 + 1] = 1;
        const w = (pos.getElement(i, [])[1] - low) / (high - low || 1);
        weights[i * 4] = 1 - w;
        weights[i * 4 + 1] = w;
      }
      p.setAttribute(
        "JOINTS_0",
        doc.createAccessor().setBuffer(buffer).setType("VEC4").setArray(joints),
      );
      p.setAttribute(
        "WEIGHTS_0",
        doc.createAccessor().setBuffer(buffer).setType("VEC4").setArray(weights),
      );
    }
  }
  const touched = new Set<string>();
  for (const edit of g.edits) {
    const { primitive, vertex, joint, weight } = edit;
    const target = all[primitive];
    if (!target) throw new Error("Unknown primitive");
    const { node, p } = target;
    const count = p.getAttribute("POSITION")!.getCount();
    if (vertex >= count) throw new Error("Unknown vertex");
    function patch(key: string, values: (number | undefined)[]) {
      if (values.every((n) => n === undefined)) return;
      let attr = p.getAttribute(key);
      const id = primitive + key;
      if (!touched.has(id)) {
        const length = count * values.length;
        const next = doc
          .createAccessor()
          .setBuffer(buffer)
          .setType(values.length === 3 ? "VEC3" : values.length === 4 ? "VEC4" : "VEC2")
          .setArray(key === "JOINTS_0" ? new Uint16Array(length) : new Float32Array(length));
        if (attr) for (let i = 0; i < count; i++) next.setElement(i, attr.getElement(i, []));
        p.setAttribute(key, next);
        attr = next;
        touched.add(id);
      }
      const old = attr!.getElement(vertex, [] as number[]);
      attr!.setElement(
        vertex,
        values.map((v, i) => v ?? old[i]),
      );
    }
    patch("POSITION", [edit.x, edit.y, edit.z]);
    patch("TEXCOORD_0", [edit.u, edit.v]);
    if (joint !== undefined && weight !== undefined) {
      const bones = node?.getSkin()?.listJoints();
      if (!bones?.[joint]) throw new Error("Choose a joint on this skin");
      const ids = p.getAttribute("JOINTS_0")!.getElement(vertex, [] as number[]),
        w = p.getAttribute("WEIGHTS_0")!.getElement(vertex, [] as number[]);
      const others = ids
        .map((id, i) => ({ id, w: w[i] }))
        .filter((b) => b.id !== joint && b.w > 0)
        .sort((a, b) => b.w - a.w)
        .slice(0, 3);
      if (!others.length && weight < 1) {
        if (bones.length < 2) throw new Error("Only one joint");
        others.push({ id: joint === 0 ? 1 : 0, w: 1 });
      }
      const sum = others.reduce((s, b) => s + b.w, 0);
      patch("JOINTS_0", [joint, ...[0, 1, 2].map((i) => others[i]?.id ?? 0)]);
      patch("WEIGHTS_0", [
        weight,
        ...[0, 1, 2].map((i) => (others[i] ? (others[i].w * (1 - weight)) / sum : 0)),
      ]);
    }
  }
}
export async function readGeometry(bytes: ArrayBuffer, g: Geometry) {
  const [{ WebIO }, { ALL_EXTENSIONS }] = await Promise.all([
    import("@gltf-transform/core"),
    import("@gltf-transform/extensions"),
  ]);
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(new Uint8Array(bytes));
  applyGeometry(doc, g);
  return { doc, io };
}
export async function previewGeometry(bytes: ArrayBuffer, g: Geometry) {
  const { doc, io } = await readGeometry(bytes, g);
  return (await io.writeBinary(doc)).slice().buffer;
}
