import { applyGeometry, validGeometry, type Geometry } from "./geometry.ts";
import {
  Color,
  Mesh,
  MeshStandardMaterial,
  TextureLoader,
  SRGBColorSpace,
  Euler,
  Quaternion,
  MathUtils,
  Bone,
  type Texture,
} from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export type Transform = { x: number; y: number; z: number; yaw: number; scale: number };
export type Joint = { id: number; parentId?: number; name: string; bone: boolean };
export type Angles = { x: number; y: number; z: number };
export type Finish = { texture?: string; color?: string; roughness?: number; metalness?: number };
export type Keyframe = Angles & { node: number; time: number };
export type Timeline = { name: string; frames: Keyframe[]; interpolation: "LINEAR" | "STEP" };
export function validTimeline(t: Timeline) {
  return (
    !!t &&
    typeof t.name === "string" &&
    !!t.name.trim() &&
    t.name.length <= 80 &&
    ["LINEAR", "STEP"].includes(t.interpolation) &&
    Array.isArray(t.frames) &&
    t.frames.length <= 2000 &&
    t.frames.every(
      (f, i) =>
        f &&
        Number.isSafeInteger(f.node) &&
        f.node >= 0 &&
        Number.isFinite(f.time) &&
        f.time >= 0 &&
        f.time <= 600 &&
        [f.x, f.y, f.z].every((n) => Number.isFinite(n) && Math.abs(n) <= 180) &&
        (i === 0 || f.time >= t.frames[i - 1].time),
    ) &&
    new Set(t.frames.map((f) => f.node + "@" + Math.fround(f.time))).size === t.frames.length
  );
}
export type ModelEdit = Transform & {
  geometry?: Geometry;
  timeline?: Timeline;
  cursor?: number;
  materials: Record<number, Finish>;
  pose?: Record<number, Angles>;
  duration?: number;
};
export type Surface = {
  id: number;
  name: string;
  color: string;
  roughness?: number;
  metalness?: number;
};
export const initialModel: ModelEdit = { x: 0, y: 0, z: 0, yaw: 0, scale: 1, materials: {} };

export function validTransform(value: Transform) {
  return (
    [value.x, value.y, value.z, value.yaw, value.scale].every(Number.isFinite) &&
    value.scale >= 0.01 &&
    value.scale <= 100
  );
}

function validImage(data: string) {
  return (
    typeof data === "string" &&
    data.length <= 4194304 &&
    /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(data)
  );
}
export async function checkTexture(data: string) {
  if (!validImage(data)) throw new Error("Use a PNG or JPEG under 3 MiB");
  const image = new Image();
  image.src = data;
  await image.decode();
  if (image.naturalWidth > 4096 || image.naturalHeight > 4096)
    throw new Error("Maximum texture dimension is 4096");
}
function rotated(start: Quaternion, angles: Angles) {
  return start
    .clone()
    .multiply(
      new Quaternion().setFromEuler(
        new Euler(...[angles.x, angles.y, angles.z].map(MathUtils.degToRad)),
      ),
    );
}
export function validModel(value: ModelEdit) {
  return (
    !!value &&
    (value.timeline === undefined || validTimeline(value.timeline)) &&
    (value.geometry === undefined || validGeometry(value.geometry)) &&
    validTransform(value) &&
    (value.duration === undefined ||
      (Number.isFinite(value.duration) &&
        value.duration >= 0.1 &&
        value.duration <= 60 &&
        Object.keys(value.pose ?? {}).length > 0)) &&
    Object.entries(value.pose ?? {}).every(
      ([id, a]) =>
        /^\d+$/.test(id) &&
        a &&
        [a.x, a.y, a.z].every((n) => Number.isFinite(n) && Math.abs(n) <= 180),
    ) &&
    !!value.materials &&
    Object.entries(value.materials).every(
      ([id, m]) =>
        /^\d+$/.test(id) &&
        !!m &&
        (m.texture === undefined || validImage(m.texture)) &&
        (m.color === undefined || /^#[\da-f]{6}$/i.test(m.color)) &&
        [m.roughness, m.metalness].every(
          (n) => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 1),
        ),
    )
  );
}

export function editableSurfaces(gltf: GLTF, redraw: () => void) {
  const nodes: Joint[] = [];
  const pose: Array<(edit: ModelEdit, weight: number, time: number) => void> = [];
  const release: Array<() => void> = [];
  let frame = 0;
  const surfaces = new Map<number, Surface>();
  const apply: Array<(edit: ModelEdit) => void> = [];
  gltf.scene.traverse((obj) => {
    const node = gltf.parser.associations.get(obj)?.nodes;
    if (node !== undefined) {
      let parent = obj.parent;
      while (parent && gltf.parser.associations.get(parent)?.nodes === undefined)
        parent = parent.parent;
      nodes.push({
        id: node,
        parentId: parent ? gltf.parser.associations.get(parent)?.nodes : undefined,
        name: obj.name || String(node),
        bone: obj instanceof Bone,
      });
      const start = obj.quaternion.clone();
      pose.push((edit, weight, time) => {
        const track = edit.timeline?.frames.filter((f) => f.node === node);
        if (track?.length) {
          const prev = track.findLast((f) => f.time <= time) ?? track[0];
          const next = track.find((f) => f.time > time);
          obj.quaternion.copy(rotated(start, prev));
          if (next && next !== prev && edit.timeline?.interpolation === "LINEAR")
            obj.quaternion.slerp(
              rotated(start, next),
              (time - prev.time) / (next.time - prev.time),
            );
          return;
        }
        const angle = edit.pose?.[node];
        obj.quaternion.copy(start);
        if (angle) obj.quaternion.slerp(rotated(start, angle), weight);
      });
    }
    if (!(obj instanceof Mesh)) return;
    for (const material of [obj.material].flat()) {
      const id = gltf.parser.associations.get(material)?.materials;
      if (id === undefined || !("color" in material) || !(material.color instanceof Color))
        continue;
      const color = material.color;
      const original = color.clone();
      const pbr = material instanceof MeshStandardMaterial ? material : undefined;
      const surface = {
        id,
        name: material.name,
        color: "#" + color.getHexString(),
        roughness: pbr?.roughness,
        metalness: pbr?.metalness,
      };
      const originalMap = material.map;
      let replacement: Texture | undefined;
      let applied: string | undefined;
      release.push(() => {
        material.map = originalMap;
        replacement?.dispose();
        replacement = undefined;
      });
      surfaces.set(id, surface);
      apply.push((edit) => {
        const finish = edit.materials[id];
        if (finish?.texture !== applied) {
          replacement?.dispose();
          applied = finish?.texture;
          replacement = applied ? new TextureLoader().load(applied, redraw) : undefined;
          if (replacement) {
            replacement.flipY = false;
            replacement.colorSpace = SRGBColorSpace;
            if (originalMap) {
              replacement.channel = originalMap.channel;
              replacement.wrapS = originalMap.wrapS;
              replacement.wrapT = originalMap.wrapT;
              replacement.offset.copy(originalMap.offset);
              replacement.repeat.copy(originalMap.repeat);
              replacement.rotation = originalMap.rotation;
            }
          }
          material.map = replacement ?? originalMap;
          material.needsUpdate = true;
        }
        if (finish?.color) color.set(finish.color);
        else color.copy(original);
        if (pbr) {
          pbr.roughness = finish?.roughness ?? surface.roughness!;
          pbr.metalness = finish?.metalness ?? surface.metalness!;
        }
      });
    }
  });
  return {
    surfaces: [...surfaces.values()],
    nodes: nodes.sort((a, b) => Number(b.bone) - Number(a.bone) || a.id - b.id),
    apply: (edit: ModelEdit) => {
      cancelAnimationFrame(frame);
      apply.forEach((fn) => fn(edit));
      const start = performance.now();
      function sample(now: number) {
        const duration = edit.duration;
        const weight = duration
          ? 1 - Math.abs(2 * (((now - start) / (1000 * duration)) % 1) - 1)
          : 1;
        const length = edit.timeline?.frames.at(-1)?.time ?? 0;
        const time = edit.cursor ?? (length ? ((now - start) / 1000) % length : 0);
        pose.forEach((fn) => fn(edit, weight, time));
        redraw();
        if (duration || (length && edit.cursor === undefined))
          frame = requestAnimationFrame(sample);
      }
      sample(start);
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      release.forEach((fn) => fn());
    },
  };
}

export async function writeModel(original: Uint8Array, edit: ModelEdit) {
  if (!validModel(edit)) throw new Error("Invalid model edit");
  const [{ WebIO }, { ALL_EXTENSIONS }] = await Promise.all([
    import("@gltf-transform/core"),
    import("@gltf-transform/extensions"),
  ]);
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(original);
  if (edit.geometry) applyGeometry(doc, edit.geometry);
  const root = doc.getRoot();
  if (edit.x || edit.y || edit.z || edit.yaw || edit.scale !== 1) {
    const half = edit.yaw / 2;
    // Parent all roots together to keep joints, animations and authored transforms intact.
    for (const scene of root.listScenes()) {
      const parent = doc
        .createNode("Placement")
        .setTranslation([edit.x, edit.y, edit.z])
        .setScale([edit.scale, edit.scale, edit.scale])
        .setRotation([0, Math.sin(half), 0, Math.cos(half)]);
      for (const node of scene.listChildren()) {
        scene.removeChild(node);
        parent.addChild(node);
      }
      scene.addChild(parent);
    }
  }
  for (const [key, m] of Object.entries(edit.materials)) {
    const mat = root.listMaterials()[Number(key)];
    if (!mat) throw new Error("Missing material");
    if (m.texture) {
      const bytes = Uint8Array.from(atob(m.texture.split(",")[1]), (c) => c.charCodeAt(0));
      const tex = doc
        .createTexture("Replacement")
        .setMimeType(m.texture.startsWith("data:image/png") ? "image/png" : "image/jpeg")
        .setImage(bytes);
      mat.setBaseColorTexture(tex);
    }
    if (m.color) {
      const { r, g, b } = new Color(m.color);
      mat.setBaseColorFactor([r, g, b, mat.getBaseColorFactor()[3]]);
    }
    if (m.roughness !== undefined) mat.setRoughnessFactor(m.roughness);
    if (m.metalness !== undefined) mat.setMetallicFactor(m.metalness);
  }
  const timeline = edit.timeline;
  if (timeline?.frames.length) {
    const animation = doc.createAnimation(timeline.name);
    for (const index of new Set(timeline.frames.map((f) => f.node))) {
      const node = root.listNodes()[index];
      if (!node) throw new Error("Unknown keyframe node");
      const rest = new Quaternion(...node.getRotation());
      const frames = timeline.frames.filter((f) => f.node === index);
      const times = doc
        .createAccessor()
        .setBuffer(root.listBuffers()[0])
        .setType("SCALAR")
        .setArray(new Float32Array(frames.map((f) => f.time)));
      const rotations = doc
        .createAccessor()
        .setBuffer(root.listBuffers()[0])
        .setType("VEC4")
        .setArray(new Float32Array(frames.flatMap((f) => rotated(rest, f).toArray())));
      const sampler = doc
        .createAnimationSampler()
        .setInput(times)
        .setOutput(rotations)
        .setInterpolation(timeline.interpolation);
      animation
        .addSampler(sampler)
        .addChannel(
          doc
            .createAnimationChannel()
            .setTargetNode(node)
            .setTargetPath("rotation")
            .setSampler(sampler),
        );
    }
  }
  const duration = edit.duration;
  const clip = duration ? doc.createAnimation("Kaji Pose") : undefined;
  const buffer = root.listBuffers()[0];
  const times = duration
    ? doc
        .createAccessor()
        .setType("SCALAR")
        .setArray(new Float32Array([0, duration / 2, duration]))
        .setBuffer(buffer)
    : undefined;
  for (const [key, angles] of Object.entries(edit.pose ?? {})) {
    if (timeline?.frames.some((f) => f.node === Number(key))) continue;
    const node = root.listNodes()[Number(key)];
    if (!node) throw new Error("Unknown pose node");
    const rest = node.getRotation();
    const peak = rotated(new Quaternion(...rest), angles).toArray();
    if (clip && times) {
      const output = doc
        .createAccessor()
        .setType("VEC4")
        .setArray(new Float32Array([...rest, ...peak, ...rest]))
        .setBuffer(buffer);
      const sampler = doc
        .createAnimationSampler()
        .setInput(times)
        .setOutput(output)
        .setInterpolation("LINEAR");
      clip
        .addSampler(sampler)
        .addChannel(
          doc
            .createAnimationChannel()
            .setTargetNode(node)
            .setTargetPath("rotation")
            .setSampler(sampler),
        );
    } else node.setRotation(peak);
  }
  return io.writeBinary(doc);
}
