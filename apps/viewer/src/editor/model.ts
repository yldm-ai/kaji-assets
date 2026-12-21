import { Color, Mesh, MeshStandardMaterial } from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export type Transform = { x: number; y: number; z: number; yaw: number; scale: number };
export type Finish = { color?: string; roughness?: number; metalness?: number };
export type ModelEdit = Transform & { materials: Record<number, Finish> };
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

export function validModel(value: ModelEdit) {
  return (
    !!value &&
    validTransform(value) &&
    !!value.materials &&
    Object.entries(value.materials).every(
      ([id, m]) =>
        /^\d+$/.test(id) &&
        !!m &&
        (m.color === undefined || /^#[\da-f]{6}$/i.test(m.color)) &&
        [m.roughness, m.metalness].every(
          (n) => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 1),
        ),
    )
  );
}

export function editableSurfaces(gltf: GLTF) {
  const surfaces = new Map<number, Surface>();
  const apply: Array<(edit: ModelEdit) => void> = [];
  gltf.scene.traverse((obj) => {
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
      surfaces.set(id, surface);
      apply.push((edit) => {
        const finish = edit.materials[id];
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
    apply: (edit: ModelEdit) => apply.forEach((fn) => fn(edit)),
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
    if (m.color) {
      const { r, g, b } = new Color(m.color);
      mat.setBaseColorFactor([r, g, b, mat.getBaseColorFactor()[3]]);
    }
    if (m.roughness !== undefined) mat.setRoughnessFactor(m.roughness);
    if (m.metalness !== undefined) mat.setMetallicFactor(m.metalness);
  }
  return io.writeBinary(doc);
}
