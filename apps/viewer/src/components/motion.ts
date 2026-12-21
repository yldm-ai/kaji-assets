import { sculptStride } from "./kenStride.ts";
import { bindSource, runtimeStride } from "./sourceRig.ts";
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
  const stride =
    (source?.model === "ken" || source?.model === "ceo") && (key === "walk" || key === "run");
  const offsets = sample.tracks.height.map(
    (v) => v * unit - (stride ? 0.018 * source.reference : 0),
  );
  const gait = stride
    ? sculptStride(
        root,
        source.reference,
        key === "run",
        sample.duration,
        offsets.map((v) => v / source.reference),
      )
    : undefined;
  const tracks = gait?.tracks ?? [];
  for (const [name, values] of Object.entries(sample.tracks)) {
    if (
      stride &&
      (/^(leg|boot|shoe)[LR]$/.test(name) ||
        (name === "armL" && source.model === "ken") ||
        name === "head")
    )
      continue;
    const height = name === "height";
    if (!height && !root.getObjectByName(name)) continue;
    const count = values.length / (height ? 1 : 4);
    const times = Array.from(
      { length: count },
      (_, i) => (sample.duration * i) / Math.max(1, count - 1),
    );
    tracks.push(
      height
        ? new NumberKeyframeTrack(".position[y]", times, offsets)
        : new QuaternionKeyframeTrack(name + ".quaternion", times, values),
    );
  }
  return { clip: new AnimationClip(key, sample.duration, tracks), distance: gait?.distance ?? 0 };
}

export function motionLibrary(
  id: string,
  root: Object3D,
  embedded: AnimationClip[],
  hash?: string,
  runtime?: ReturnType<typeof runtimeStride>,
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
    ? actions.map((key) => {
        const movement = key === "walk" || key === "run" ? runtime : undefined;
        return {
          id: key,
          game: key,
          ...gameClip(
            key,
            bank.skirts.includes(model) || source?.model === "ken",
            movement?.group ?? root,
            movement?.motion ?? source,
          ),
        };
      })
    : [];
  return [
    ...game,
    ...embedded.flatMap((clip, i) =>
      clip.duration > 0 && Number.isFinite(clip.duration) && clip.tracks.length
        ? [{ id: "clip-" + i, game: undefined, clip, distance: 0 }]
        : [],
    ),
  ];
}

export class MotionPlayer {
  private readonly mixer: AnimationMixer;
  private readonly items: ReturnType<typeof motionLibrary>;
  readonly clips;
  private readonly runtime: ReturnType<typeof runtimeStride>;
  private cycles = 0;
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
    this.runtime = runtimeStride(root, id, hash);
    this.items = motionLibrary(id, root, embedded, hash, this.runtime);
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
  // Distance in camera-follow coordinates, including completed cycles so the ground never jumps at a loop boundary.
  travel() {
    const item = this.items[this.index];
    return item?.distance && this.applied
      ? (this.cycles + this.time / item.clip.duration) * item.distance
      : undefined;
  }
  private sample() {
    const item = this.items[this.index];
    this.runtime?.enable(item.distance > 0);
    const action = this.mixer.clipAction(
      item.clip,
      item.distance ? this.runtime?.group : undefined,
    );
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
      this.runtime?.enable(false);
      this.cycles = 0;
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
      if (this.loop) {
        this.cycles += Math.floor(this.time / duration);
        this.time %= duration;
      } else {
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
    if (this.runtime) {
      this.mixer.uncacheRoot(this.runtime.group);
      this.runtime.dispose();
    }
    this.mixer.uncacheRoot(this.root);
  }
}
