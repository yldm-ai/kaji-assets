import { readFileSync } from "node:fs";
import { WebIO } from "@gltf-transform/core";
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
