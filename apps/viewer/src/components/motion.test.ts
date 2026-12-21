import { createHash } from "node:crypto";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { SkinnedMesh, Vector3 } from "three";
import profiles from "../../../../studio/preview-rigs.json";
import { readFileSync } from "node:fs";
import { WebIO } from "@gltf-transform/core";
import { meshopt } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { AnimationClip, Bone, Group, NumberKeyframeTrack } from "three";
import { it, expect } from "vite-plus/test";
import { MotionPlayer } from "./motion.ts";

async function actor(name: string) {
  const id = "runtime/studio/models/" + name + ".glb";
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(readFileSync(new URL("../../../../" + id, import.meta.url)));
  const root = new Group();
  for (const joint of doc.getRoot().listSkins()[0].listJoints()) {
    const bone = new Bone();
    bone.name = joint.getName();
    root.add(bone);
  }
  return { root, player: new MotionPlayer(id, root, [], () => {}) };
}

it("moves both legs on successive playback frames without a manual seek", async () => {
  const { root, player } = await actor("ceo");
  const left = root.getObjectByName("legL")!;
  const right = root.getObjectByName("legR")!;
  const playback = player.change({ playing: true });
  expect(playback.clip).toBe("walk");
  player.tick(1000);
  const first = [left.quaternion.clone(), right.quaternion.clone()];
  for (let i = 1; i <= 15; i++) player.tick(1000 + (i * 1000) / 30);
  expect(left.quaternion.angleTo(first[0])).toBeGreaterThan(0.3);
  expect(right.quaternion.angleTo(first[1])).toBeGreaterThan(0.3);
  player.change({ playing: false });
  const paused = left.quaternion.clone();
  expect(player.tick(1800)).toBe(false);
  expect(left.quaternion.equals(paused)).toBe(true);
  player.dispose();
});

it("binds the game samples to the shipped rig, including vertical motion and skirt posture", async () => {
  const { root, player } = await actor("mira");
  expect(player.clips.map((c) => c.id)).toEqual([
    "idle",
    "walk",
    "run",
    "jump",
    "sitDown",
    "sit",
    "standUp",
    "type",
    "wave",
    "present",
    "drink",
  ]);
  for (const { id, duration } of player.clips) {
    player.change({ clip: id, time: duration / 3 });
    expect(root.children.some((b) => Math.abs(b.quaternion.x) > 0.01)).toBe(true);
    for (const joint of root.children) expect(joint.quaternion.length()).toBeCloseTo(1, 4);
  }
  player.change({ clip: "jump", time: 0.34 });
  expect(root.position.y).toBeCloseTo(0.288, 2);
  player.change({ clip: "type", time: 0 });
  expect(root.position.y).toBeCloseTo(-0.33);
  const hand = root.getObjectByName("cuffL")!;
  const rotation = hand.quaternion.clone();
  player.change({ time: 0.15 });
  expect(hand.quaternion.angleTo(rotation)).toBeGreaterThan(0.03);
  player.change({ reset: true });
  expect(hand.quaternion.w).toBe(1);
  expect(root.position.y).toBe(0);
  const staff = await actor("ken_staff");
  staff.player.change({ clip: "sit" });
  expect(staff.root.position.y).toBeCloseTo(-0.5);
  player.dispose();
  staff.player.dispose();
});
it("plays embedded clips, seeks, loops, holds the last frame and restores the bind pose", () => {
  const root = new Group();
  const clip = new AnimationClip("Move", 1, [
    new NumberKeyframeTrack(".position[x]", [0, 1], [0, 10]),
  ]);
  const p = new MotionPlayer("imports/action.glb", root, [clip], () => {});
  p.change({ clip: "clip-0", playing: true, speed: 2 });
  p.tick(0);
  p.tick(600);
  expect(root.position.x).toBeCloseTo(2);
  p.suspend();
  p.tick(12000);
  expect(p.state().time).toBeCloseTo(0.2);
  p.change({ playing: false, time: 0.8 });
  expect(p.tick(13000)).toBe(false);
  expect(root.position.x).toBeCloseTo(8);
  p.change({ playing: true, loop: false });
  p.tick(14000);
  expect(p.tick(14500)).toBe(false);
  expect(root.position.x).toBe(10);
  expect(p.state().time).toBe(1);
  expect(() => p.change({ clip: "walk" })).toThrow();
  expect(() => p.change({ time: 1.1 })).toThrow();
  expect(p.change({ playing: true }).time).toBe(0);
  p.dispose();
  expect(root.position.x).toBe(0);
});
it("offers no game actions for props or unrigged files", () => {
  const p = new MotionPlayer("runtime/studio/models/desk.glb", new Group(), [], () => {});
  expect(p.state().clips).toEqual([]);
  expect(() => p.change({ playing: true })).toThrow();
});

async function loadModel(id: string, optimized: boolean) {
  const data = readFileSync(new URL("../../../../" + id, import.meta.url));
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(data);
  // Leave texture decoding to browser tests. Preserve the original mesh, transforms and morph tracks.
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  if (optimized) {
    await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
    io.registerDependencies({ "meshopt.encoder": MeshoptEncoder });
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  }
  const bytes = await io.writeBinary(doc);
  const { scene, animations } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer as ArrayBuffer, "");
  return { scene, animations, hash: createHash("sha256").update(data).digest("hex") };
}
it.each(
  ["ken", "ken_staff", "ceo"].flatMap((name) =>
    [false, true].map((optimized) => ({ name, optimized })),
  ),
)(
  "uses a grounded preview only during locomotion on $name (optimized $optimized)",
  async ({ name, optimized }) => {
    const id = "runtime/studio/models/" + name + ".glb";
    const { scene, animations, hash } = await loadModel(id, optimized);
    const meshes: SkinnedMesh[] = [];
    scene.traverse((child) => {
      if (child instanceof SkinnedMesh) meshes.push(child);
    });
    const body = meshes[0],
      rig = body.skeleton,
      geometry = body.geometry;
    const fallback = new MotionPlayer(id, scene, animations, () => {}, "changed");
    expect(fallback.travel()).toBeUndefined();
    fallback.change({ clip: "walk", time: 0.3 });
    expect(body.skeleton).toBe(rig);
    fallback.dispose();
    const player = new MotionPlayer(id, scene, animations, () => {}, hash);
    const v = new Vector3();
    for (const clip of ["walk", "run"]) {
      const duration = player.clips.find((c) => c.id === clip)!.duration;
      for (let i = 0; i < 20; i++) {
        player.change({ clip, time: (i * duration) / 20 });
        scene.updateMatrixWorld(true);
        expect(body.skeleton.getBoneByName("shoeL")).toBeDefined();
        expect(meshes.every((m) => m.skeleton === body.skeleton)).toBe(true);
        let low = Infinity;
        for (let j = 0; j < geometry.attributes.position.count; j += 12) {
          body.getVertexPosition(j, v).applyMatrix4(body.matrixWorld);
          low = Math.min(low, v.y);
        }
        expect(low).toBeGreaterThan(-0.01);
        if (clip === "walk") expect(low).toBeLessThan(0.02);
      }
      // During flat support the planted ankle should stay over the same grid cell.
      const foot = body.skeleton.getBoneByName("shoeL")!;
      const contact = (phase: number) => {
        player.change({ clip, time: phase * duration });
        scene.updateMatrixWorld(true);
        return foot.getWorldPosition(v).z + player.travel()!;
      };
      expect(contact(0.15)).toBeCloseTo(contact(0.22), 3);
      player.change({ clip, time: duration * 0.99, playing: true, loop: true });
      const before = player.travel()!;
      player.tick(0);
      player.tick(duration * 20);
      expect(player.travel()!).toBeCloseTo((before * 1.01) / 0.99, 4);
      player.change({ clip: "jump", time: 0.34, playing: false });
      expect(player.travel()).toBeUndefined();
      expect(body.skeleton).toBe(rig);
      expect(body.geometry).toBe(geometry);
      expect(scene.position.y).toBeCloseTo(0.288, 2);
    }
    player.change({ clip: "walk", time: 0.1 });
    player.dispose();
    expect(body.skeleton).toBe(rig);
    expect(body.geometry).toBe(geometry);
  },
  30000,
);

const ken = "studio/cast/07-Coral.glb";
it.each([
  ...Object.keys(profiles).map((id) => ({ id, optimized: false })),
  { id: ken, optimized: true },
])(
  "plays full-body clips on $id without losing its morph animation (optimized $optimized)",
  async ({ id, optimized }) => {
    const profile = profiles[id as keyof typeof profiles];
    const { scene, animations } = await loadModel(id, optimized);
    const original = scene.children[0];
    const unknown = new MotionPlayer(id, scene, animations, () => {}, "changed");
    expect(unknown.clips).toHaveLength(1);
    expect(scene.children[0]).toBe(original);
    unknown.dispose();
    const player = new MotionPlayer(id, scene, animations, () => {}, profile.sha256);
    const skin = scene.children.find((c): c is SkinnedMesh => c instanceof SkinnedMesh)!;
    expect(skin).toBeDefined();
    expect(player.clips).toHaveLength(12);
    expect(player.change({ playing: true }).clip).toBe("walk");
    const position = skin.geometry.getAttribute("position");
    const first = new Vector3(),
      second = new Vector3();
    function pose(time: number) {
      player.change({ clip: "walk", time, playing: false });
      scene.updateMatrixWorld(true);
    }
    if (id === ken) {
      // The toe crossing the centreline must still move rigidly with its own boot.
      const weights = skin.geometry.getAttribute("skinWeight");
      const joint = skin.geometry.getAttribute("skinIndex");
      const soles = new Map<string, number[]>();
      const shin: number[] = [];
      const reference = 1.5 / 1.9;
      const middle = profile.origin[0] * reference;
      skin.geometry.computeBoundingBox();
      const floor = skin.geometry.boundingBox!.clone().applyMatrix4(skin.matrixWorld).min.y;
      for (let i = 0; i < position.count; i++) {
        first.fromBufferAttribute(position, i).applyMatrix4(skin.matrixWorld);
        // Follow the oblique calf in the original sculpt, including the strip just below the skirt.
        if (
          first.y > reference * 0.31 &&
          first.y < reference * 0.469 &&
          first.x < middle + 0.04 * reference &&
          first.z > (profile.origin[1] + 0.035) * reference
        )
          shin.push(i);
        const name = skin.skeleton.bones[joint.getX(i)].name;
        if (first.y <= floor + 0.05 && (weights.getX(i) < 0.999 || !name.startsWith("shoe")))
          throw new Error("Split shoe weights");
        if (!name.startsWith("shoe") || weights.getX(i) < 0.999) continue;
        if (!soles.has(name)) soles.set(name, []);
        soles.get(name)!.push(i);
      }
      expect(shin.length).toBeGreaterThan(100);
      expect([...soles.keys()].sort()).toEqual(["shoeL", "shoeR"]);
      // Sample both stance phases on the actual mesh, not just the bone transforms.
      for (const clip of ["walk", "run"]) {
        const duration = player.clips.find((c) => c.id === clip)!.duration;
        // The hips should load each stance foot, while the free hand swings against the leading leg.
        const coat = scene.getObjectByName("coat")!;
        const at = (phase: number) => {
          player.change({ clip, playing: false, time: duration * phase });
          scene.updateMatrixWorld(true);
          return coat.position.x;
        };
        expect(at(0.75) - at(0.25)).toBeGreaterThan(0.03);
        const wrist = scene.getObjectByName("wristL")!;
        const elbow = scene.getObjectByName("elbowL")!;
        at(0);
        const start = wrist.getWorldPosition(new Vector3());
        const flex = elbow.quaternion.clone();
        at(0.5);
        expect(wrist.getWorldPosition(second).z - start.z).toBeGreaterThan(0.18);
        expect(flex.angleTo(elbow.quaternion)).toBeGreaterThan(0.2);
        at(1);
        expect(wrist.getWorldPosition(second).distanceTo(start)).toBeLessThan(0.0001);
        for (let frame = 0; frame < 40; frame++) {
          player.change({ clip, playing: false, time: (duration * frame) / 40 });
          scene.updateMatrixWorld(true);
          let innerCalf = -Infinity;
          for (const i of shin) {
            skin.getVertexPosition(i, second).applyMatrix4(skin.matrixWorld);
            innerCalf = Math.max(innerCalf, second.x);
          }
          expect(innerCalf).toBeLessThan(middle);
          for (const [name, indices] of soles) {
            const phase = (frame / 40 + (name === "shoeL" ? 0 : 0.5)) % 1;
            let lowest = Infinity;
            let minX = Infinity,
              maxX = -Infinity;
            for (const i of indices) {
              skin.getVertexPosition(i, second).applyMatrix4(skin.matrixWorld);
              lowest = Math.min(lowest, second.y);
              minX = Math.min(minX, second.x);
              maxX = Math.max(maxX, second.x);
            }
            // Shoes stay on opposite sides of the sculpt's centreline for the entire stride.
            if (name === "shoeL") expect(maxX).toBeLessThan(middle);
            else expect(minX).toBeGreaterThan(middle);
            expect(lowest).toBeGreaterThan(-0.005);
            if (phase < (clip === "walk" ? 0.55 : 0.36)) expect(lowest).toBeLessThan(0.014);
            if (phase > 0.64 && phase < 0.8) expect(lowest).toBeGreaterThan(0.025);
          }
        }
      }
    }
    pose(0.1);
    const frame: Vector3[] = [];
    for (let i = 0; i < position.count; i += 60)
      frame.push(skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld));
    pose(0.55);
    let step = 0,
      swing = 0;
    for (let i = 0; i < frame.length; i++) {
      skin.getVertexPosition(i * 60, second).applyMatrix4(skin.matrixWorld);
      const distance = frame[i].distanceTo(second);
      if (frame[i].y < 0.25) step = Math.max(step, distance);
      if (frame[i].y > 0.4 && frame[i].y < 0.64) swing = Math.max(swing, distance);
    }
    expect(step).toBeGreaterThan(0.05);
    expect(swing).toBeGreaterThan(0.01);
    player.change({ clip: "clip-0", time: 1 });
    expect(skin.morphTargetInfluences?.some((v) => v > 0)).toBe(true);
    player.change({ reset: true });
    scene.updateMatrixWorld(true);
    for (let i = 0; i < position.count; i += 100) {
      first.fromBufferAttribute(position, i);
      expect(skin.getVertexPosition(i, second).distanceTo(first)).toBeLessThan(0.00001);
    }
    player.dispose();
    skin.skeleton.dispose();
  },
  30000,
);
