import {
  Bone,
  BufferAttribute,
  MathUtils,
  Mesh,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import { kenLegs } from "./kenStride.ts";
import rigs from "../../../../studio/preview-rigs.json";

type Profile = (typeof rigs)[keyof typeof rigs];
const profiles: Record<string, Profile> = rigs;

function step(a: number, b: number, x: number) {
  return a < b ? MathUtils.smoothstep(x, a, b) : 1 - MathUtils.smoothstep(x, b, a);
}

// Assign weights in chibi.py's 1.9 m reference frame. The preview optimizer reorders vertices, so indices from the original GLB cannot be reused.
function skinWeights(
  p: Vector3,
  profile: Profile,
  weights: Float32Array,
  j: Record<string, number>,
) {
  const { x, y, z } = p;
  const { role, chin, hem } = profile;
  const side = Math.abs(x);
  weights.fill(0);
  if (role === "pilot" && x < -0.36 && z > 0.03) {
    weights[j.coat] = 1;
    return;
  }
  const pointing =
    role === "ken"
      ? step(0.24, 0.43, z) * step(0.1, 0.24, -x) * step(0.9, 1.05, y) * step(1.37, 1.23, y)
      : 0;
  const head = step(chin - 0.09, chin + 0.1, y) * (1 - pointing);
  let hair = step(0.08, -0.25, z) * step(0.18, 0.46, y);
  if (role === "mira" || role === "scout" || role === "maker")
    hair = Math.max(hair, step(0.29, 0.44, side) * step(0.26, 0.55, y));
  if (role === "ken" || role === "maker") hair *= step(0.45, 0.69, y);
  const back = 0.68 * hair * (1 - head);
  const free = 1 - head - back;
  const right = step(-0.03, 0.03, x);
  // Ken's forward toe and Maker's boot cross the centreline below the knees.
  const split =
    role === "ken"
      ? MathUtils.lerp(-0.085, 0.035, step(0.19, 0.31, y))
      : role === "maker"
        ? 0.064 * step(0.4, 0.14, y)
        : 0;
  const lateral = role === "ken" ? x - step(0.3, 0.42, y) * Math.max(0, z - 0.04) * 0.92 : x;
  const foot = step(split - 0.012, split + 0.012, lateral);
  // The raised shin runs diagonally across the centreline all the way up to the hem.
  const shin =
    role === "ken"
      ? (1 - foot) * step(0.535, 0.5, y) * (1 - step(0.468, 0.499, y) * step(0.135, 0.098, z))
      : 0;
  const knee = role === "ken" ? Math.max(shin, step(0.5, 0.344, y)) : step(0.41, 0.24, y);
  const legs = free * step(0.75, 0.52, y);
  let cloth = step(hem - 0.05, hem + 0.12, y);
  if (role === "luna" || role === "pilot") cloth = Math.max(cloth, step(0.1, 0.24, side));
  const stride = MathUtils.lerp(foot, step(-0.38, 0.38, x), cloth * (1 - shin));
  const sleeve = step(0.08, 0.22, side) * step(0.5, 0.33, side) * step(0.64, 0.83, y);
  const arms =
    (free - legs) * Math.max(pointing, sleeve * (role === "maker" || role === "ken" ? 0.48 : 0.23));
  const cuff = step(1.02, 0.86, y) * (1 - pointing);
  weights[j.head] = head;
  weights[j.mantle] = back;
  weights[j.coat] = free - legs - arms;
  weights[j.bootL] = legs * (1 - stride) * knee;
  weights[j.bootR] = legs * stride * knee;
  if (role === "ken") {
    const shoe = step(0.17, 0.117, kenLegs[foot < 0.5 ? 0 : 1].up.dot(p));
    weights[j.shoeL] = weights[j.bootL] * shoe;
    weights[j.shoeR] = weights[j.bootR] * shoe;
    weights[j.bootL] *= 1 - shoe;
    weights[j.bootR] *= 1 - shoe;
  }
  weights[j.legL] = legs * (1 - stride) * (1 - knee);
  weights[j.legR] = legs * stride * (1 - knee);
  weights[j.armL] = arms * (1 - right) * (1 - cuff);
  weights[j.armR] = arms * right * (1 - cuff);
  weights[j.cuffL] = arms * (1 - right) * cuff;
  weights[j.cuffR] = arms * right * cuff;
}

// Only known, unchanged showcase sculptures have calibrated pivots. Never modify imported models or editor buffers.
export function bindSource(root: Object3D, id: string, hash?: string) {
  const profile = profiles[id];
  const mesh = root.children[0];
  if (
    !profile ||
    hash !== profile.sha256 ||
    root.children.length !== 1 ||
    !(mesh instanceof Mesh) ||
    mesh instanceof SkinnedMesh ||
    mesh.children.length
  )
    return;
  const position = mesh.geometry.getAttribute("position");
  if (!position?.count) return;
  root.updateMatrixWorld(true);
  const p = new Vector3();
  let floor = Infinity,
    top = -Infinity;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    floor = Math.min(floor, p.y);
    top = Math.max(top, p.y);
  }
  if (!(top > floor)) return;
  const height = top - floor;
  const unit = height / profile.height;
  const reference = height / 1.9;
  const [dx, dz] = profile.origin;
  const joints = Object.fromEntries(profile.joints.map(({ name }, i) => [name, i]));
  const bones = profile.joints.map(({ name, pivot, parent }) => {
    const bone = new Bone();
    bone.name = name;
    if (parent)
      bone.position
        .fromArray(pivot)
        .sub(p.fromArray(profile.joints[joints[parent]].pivot))
        .multiplyScalar(unit);
    else
      bone.position.set(
        pivot[0] * unit + dx * reference,
        (pivot[1] - profile.sole) * unit + floor,
        pivot[2] * unit + dz * reference,
      );
    return bone;
  });
  for (const [i, { parent }] of profile.joints.entries()) {
    if (parent) bones[joints[parent]].add(bones[i]);
    else root.add(bones[i]);
  }
  if (profile.role === "ken") {
    for (const { side, ankle } of kenLegs) {
      const shoe = new Bone();
      shoe.name = "shoe" + side;
      const boot = bones[joints["boot" + side]];
      shoe.position
        .copy(ankle)
        .multiplyScalar(reference)
        .sub(boot.position)
        .sub(boot.parent!.position);
      boot.add(shoe);
      joints[shoe.name] = bones.length;
      bones.push(shoe);
    }
  }
  const indices = new Uint16Array(position.count * 4);
  const values = new Float32Array(position.count * 4);
  const weights = new Float32Array(bones.length);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    p.set(p.x / reference - dx, (p.y - floor) / reference, p.z / reference - dz);
    skinWeights(p, profile, weights, joints);
    const start = i * 4;
    for (let j = 0; j < weights.length; j++) {
      const w = weights[j];
      if (w <= values[start + 3]) continue;
      let slot = start + 3;
      while (slot > start && w > values[slot - 1]) {
        indices[slot] = indices[slot - 1];
        values[slot] = values[slot - 1];
        slot--;
      }
      indices[slot] = j;
      values[slot] = w;
    }
  }
  mesh.geometry.setAttribute("skinIndex", new BufferAttribute(indices, 4));
  mesh.geometry.setAttribute("skinWeight", new BufferAttribute(values, 4));
  const actor = new SkinnedMesh(mesh.geometry, mesh.material);
  actor.name = mesh.name;
  actor.position.copy(mesh.position);
  actor.quaternion.copy(mesh.quaternion);
  actor.scale.copy(mesh.scale);
  actor.morphTargetDictionary = mesh.morphTargetDictionary;
  actor.morphTargetInfluences = mesh.morphTargetInfluences;
  actor.normalizeSkinWeights();
  root.remove(mesh);
  root.add(actor);
  root.updateMatrixWorld(true);
  actor.bind(new Skeleton(bones));
  // Match vertical offsets to the shorter stride and sitting height of the sculpt.
  return { model: profile.role, unit: unit * 0.74, reference };
}
