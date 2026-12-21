import { kenStride, walkingArm } from "./kenStride.ts";
import { bindSource } from "./sourceRig.ts";
import {
  AnimationClip,
  AnimationMixer,
  NumberKeyframeTrack,
  QuaternionKeyframeTrack,
  type Object3D,
} from "three";
import bank from "../../../../studio/actions.json";

const actions = [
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
] as const;
export type GameAction = (typeof actions)[number];
export type Playback = {
  clip?: string;
  time?: number;
  speed?: number;
  loop?: boolean;
  playing?: boolean;
  reset?: boolean;
};
type Sample = { duration: number; tracks: Record<string, number[]> };
const samples: Record<string, Sample> = bank.clips;

function gameClip(
  key: GameAction,
  skirt: boolean,
  root: Object3D,
  source: ReturnType<typeof bindSource>,
) {
  const sample = (skirt && samples[key + "_skirt"]) || samples[key];
  const unit = source?.unit ?? 1;
  const stride = source?.model === "ken" && (key === "walk" || key === "run");
  const tracks = stride
    ? kenStride(
        root,
        source.reference,
        key === "run",
        sample.duration,
        sample.tracks.height.map((v) => (v * unit) / source.reference),
      )
    : [];
  for (const [name, values] of Object.entries(sample.tracks)) {
    if (stride && /^(leg|boot|shoe)[LR]$/.test(name)) continue;
    const height = name === "height";
    if (!height && !root.getObjectByName(name)) continue;
    const count = values.length / (height ? 1 : 4);
    const times = Array.from(
      { length: count },
      (_, i) => (sample.duration * i) / Math.max(1, count - 1),
    );
    tracks.push(
      height
        ? new NumberKeyframeTrack(
            ".position[y]",
            times,
            values.map((v) => v * unit),
          )
        : new QuaternionKeyframeTrack(
            name + ".quaternion",
            times,
            stride && name === "armL" ? walkingArm(values) : values,
          ),
    );
  }
  return new AnimationClip(key, sample.duration, tracks);
}

export function motionLibrary(
  id: string,
  root: Object3D,
  embedded: AnimationClip[],
  hash?: string,
) {
  const source = bindSource(root, id, hash);
  const model =
    source?.model ?? /^runtime\/studio\/models\/([a-z]+)(?:_staff)?\.glb$/.exec(id)?.[1];
  const cast =
    model &&
    ["legL", "legR", "armL", "armR", "head"].every(
      (name) => root.getObjectByName(name)?.type === "Bone",
    );
  const game = cast
    ? actions.map((key) => ({
        id: key,
        game: key,
        clip: gameClip(key, bank.skirts.includes(model) || source?.model === "ken", root, source),
      }))
    : [];
  return [
    ...game,
    ...embedded.flatMap((clip, i) =>
      clip.duration > 0 && Number.isFinite(clip.duration) && clip.tracks.length
        ? [{ id: "clip-" + i, game: undefined, clip }]
        : [],
    ),
  ];
}

export class MotionPlayer {
  private readonly mixer: AnimationMixer;
  private readonly items: ReturnType<typeof motionLibrary>;
  readonly clips;
  private index = 0;
  private time = 0;
  private speed = 1;
  private playing = false;
  private loop = true;
  private applied = false;
  private last?: number;
  private shown = 0;
  notify?: () => void;

  constructor(
    readonly id: string,
    private root: Object3D,
    embedded: AnimationClip[],
    private redraw: () => void,
    hash?: string,
  ) {
    this.items = motionLibrary(id, root, embedded, hash);
    this.clips = this.items.map(({ id, game, clip }) => ({
      id,
      game,
      name: clip.name || id,
      duration: clip.duration,
    }));
    // Open game rigs on a full stride while preserving the first embedded clip on other models.
    const walk = this.items.findIndex((item) => item.game === "walk");
    if (walk >= 0) this.index = walk;
    this.mixer = new AnimationMixer(root);
  }
  state() {
    return {
      clips: this.clips,
      clip: this.clips[this.index]?.id,
      time: this.time,
      speed: this.speed,
      playing: this.playing,
      loop: this.loop,
      rest: !this.applied,
    };
  }
  private sample() {
    const action = this.mixer.clipAction(this.items[this.index].clip);
    if (!this.applied) {
      action.play();
      action.paused = true;
      this.applied = true;
    }
    action.time = this.time;
    this.mixer.update(0);
  }
  change(input: Playback) {
    const index =
      input.clip === undefined ? this.index : this.clips.findIndex((c) => c.id === input.clip);
    const item = this.clips[index];
    if (!item) throw new Error("Unknown animation");
    if (
      input.time !== undefined &&
      (!Number.isFinite(input.time) || input.time < 0 || input.time > item.duration)
    )
      throw new Error("Invalid animation time");
    if (
      input.speed !== undefined &&
      (!Number.isFinite(input.speed) || input.speed < 0.25 || input.speed > 2)
    )
      throw new Error("Invalid animation speed");
    if (input.reset || this.index !== index) {
      this.mixer.stopAllAction();
      this.applied = false;
      this.time = 0;
      this.index = index;
    }
    this.loop = input.loop ?? this.loop;
    this.speed = input.speed ?? this.speed;
    this.time = input.time ?? this.time;
    this.playing = input.reset ? false : (input.playing ?? this.playing);
    if (this.playing && this.time >= item.duration && input.time === undefined) this.time = 0;
    if (
      !input.reset &&
      (this.applied || input.clip !== undefined || this.playing || input.time !== undefined)
    )
      this.sample();
    this.last = undefined;
    this.notify?.();
    this.redraw();
    return this.state();
  }
  suspend() {
    this.last = undefined;
  }
  tick(now: number) {
    if (!this.playing) return false;
    const delta = (now - (this.last ?? now)) / 1000;
    this.last = now;
    this.time += delta * this.speed;
    const { duration } = this.clips[this.index];
    if (this.time >= duration) {
      if (this.loop) this.time %= duration;
      else {
        this.playing = false;
        this.time = duration;
      }
    }
    this.sample();
    if (!this.playing || now - this.shown >= 65) {
      this.notify?.();
      this.shown = now;
    }
    return this.playing;
  }
  dispose() {
    this.notify = undefined;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
  }
}
