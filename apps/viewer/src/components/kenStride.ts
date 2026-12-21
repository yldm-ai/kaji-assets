import {
  Euler,
  MathUtils,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type Object3D,
} from "three";

// Landmarks measured on 07-Coral in the same 1.9 m frame as the preview rig.
export const kenLegs = [
  {
    side: "L",
    sign: -1,
    knee: new Vector3(-0.054, 0.41, 0.134),
    ankle: new Vector3(-0.184, 0.216, -0.018),
    up: new Vector3(0.42, 1, 0.44).normalize(),
    forward: new Vector3(0.51, 0, 0.86),
    sole: 0.1253,
  },
  {
    side: "R",
    sign: 1,
    knee: new Vector3(0.114, 0.358, -0.042),
    ankle: new Vector3(0.078, 0.128, -0.055),
    up: new Vector3(-0.02, 1, 0.08).normalize(),
    forward: new Vector3(-0.46, 0, 0.89),
    sole: 0.1228,
  },
];

// Moon holds a tablet with both hands. Its shoes sit farther apart than the hips.
export const ceoLegs = [-1, 1].map((sign) => ({
  side: sign < 0 ? "L" : "R",
  sign,
  knee: new Vector3(sign < 0 ? -0.176 : 0.152, 0.39, 0.02),
  ankle: new Vector3(sign < 0 ? -0.206 : 0.18, 0.128, -0.01),
  up: new Vector3(0, 1, 0),
  forward: new Vector3(-sign * 0.15, 0, 1),
  sole: 0.128,
}));

// Sole contact heights in millimetres, measured on the levelled mesh from -0.2 to +0.5 radians at 0.05 intervals.
const moon = [138, 136, 133, 131, 128, 137, 147, 156, 164, 172, 180, 188, 194, 201, 207];
const coralLeft = [128, 127, 126, 124, 125, 128, 132, 137, 141, 146, 150, 155, 159, 163, 167];
const coralRight = [128, 125, 123, 123, 123, 126, 131, 139, 147, 155, 163, 170, 178, 186, 193];
function contactHeight(samples: number[], pitch: number) {
  const sample = MathUtils.clamp((pitch + 0.2) / 0.05, 0, samples.length - 1);
  const a = Math.min(Math.floor(sample), samples.length - 2);
  return MathUtils.lerp(samples[a], samples[a + 1], sample - a) / 1000;
}

// Shift the trunk toward the loaded foot. The shoe targets subtract the same shift to keep their lateral contact fixed.
function transfer(phase: number, running: boolean) {
  return -(running ? 0.027 : 0.052) * Math.sin(phase * Math.PI * 2);
}

function bodyTracks(root: Object3D, reference: number, times: number[], running: boolean) {
  const tracks = [];
  const base = root.getObjectByName("coat")!.position;
  const phases = times.map((_, i) => i / (times.length - 1));
  tracks.push(
    new VectorKeyframeTrack(
      "coat.position",
      times,
      phases.flatMap((p) => [base.x + reference * transfer(p, running), base.y, base.z]),
    ),
  );
  const angles = phases.map((p) => p * 2 * Math.PI);
  const swing = running ? 0.51 : 0.405;
  const twist = running ? 0.182 : 0.14;
  function turn(name: string, pose: (t: number) => Euler) {
    const q = new Quaternion();
    tracks.push(
      new QuaternionKeyframeTrack(
        name + ".quaternion",
        times,
        angles.flatMap((t) => q.setFromEuler(pose(t)).toArray()),
      ),
    );
  }
  turn("waist", (t) => new Euler(0, 0.12 * Math.cos(t), -0.058 * Math.sin(t)));
  turn(
    "chest",
    (t) =>
      new Euler(
        (running ? 0.17 : 0.052) + 0.024 * Math.cos(2 * t - 0.32),
        -twist * Math.cos(t - 0.22),
        0.053 * Math.sin(t - 0.19),
        "YXZ",
      ),
  );
  turn(
    "head",
    (t) =>
      new Euler(
        (running ? -0.105 : -0.035) - 0.036 * Math.cos(2 * t - 0.68),
        twist * 0.72 * Math.cos(t - 0.39),
        -0.035 * Math.sin(t - 0.54),
      ),
  );
  if (!root.getObjectByName("satchel")) return tracks;
  turn(
    "satchel",
    (t) =>
      new Euler(0.082 * Math.cos(t - 0.94), -0.046 * Math.cos(t - 0.5), 0.034 * Math.sin(t - 0.64)),
  );
  // Keep the bag clear as the elbow leads and the hand follows. Curl the extended finger toward the palm.
  turn(
    "shoulderL",
    (t) =>
      new Euler(1.47 + swing * Math.cos(t - 0.13), -0.133, -0.374 - 0.066 * Math.cos(t), "ZXY"),
  );
  turn(
    "elbowL",
    (t) => new Euler((running ? -1.025 : -0.635) + 0.205 * Math.cos(t - 0.57), 0.1, 0),
  );
  turn("wristL", (t) => new Euler(-0.024 + 0.14 * Math.sin(t - 0.7), 0.09, -0.18));
  turn("indexL", (t) => new Euler(1.05, 1.57 + 0.04 * Math.sin(t), 0, "YXZ"));
  turn("indexTipL", () => new Euler(0.58, 1.48, 0, "YXZ"));
  turn("thumbL", () => new Euler(-0.28, -1.18, 0));
  return tracks;
}

const xAxis = new Vector3(1, 0, 0);
const yAxis = new Vector3(0, 1, 0);

// The sculpt starts mid-step with the left heel up and the feet turned inward. Solve the legs in the sagittal plane against a planted sole, then convert each result back to the posed bind frame.
export function sculptStride(
  root: Object3D,
  reference: number,
  running: boolean,
  duration: number,
  heights: number[],
) {
  const stance = running ? 0.4 : 0.56;
  const reach = running ? 0.238 : 0.196;
  const ken = !!root.getObjectByName("shoulderL");
  const times = Array.from({ length: 101 }, (_, i) => (duration * i) / 100);
  const tracks = bodyTracks(root, reference, times, running);
  for (const { side, sign, knee, ankle, up, forward, sole } of ken ? kenLegs : ceoLegs) {
    const contact = ken ? (sign < 0 ? coralLeft : coralRight) : moon;
    const hip = root
      .getObjectByName("leg" + side)!
      .position.clone()
      .divideScalar(reference);
    const pivot = root
      .getObjectByName("boot" + side)!
      .position.clone()
      .divideScalar(reference)
      .add(hip);
    const shin = knee.clone().sub(ankle).normalize();
    const flat = new Quaternion().setFromUnitVectors(up, yAxis);
    const toe = forward.clone().projectOnPlane(up).applyQuaternion(flat);
    flat.premultiply(
      new Quaternion().setFromAxisAngle(yAxis, sign * 0.065 - Math.atan2(toe.x, toe.z)),
    );
    const thighRot: number[] = [],
      calfRot: number[] = [],
      footRot: number[] = [],
      calfPos: number[] = [],
      footPos: number[] = [];
    for (let i = 0; i < times.length; i++) {
      const shift = transfer(i / 100, running);
      const phase = (i / 100 + (sign > 0 ? 0.5 : 0)) % 1;
      const swing = Math.max(0, (phase - stance) / (1 - stance));
      const lift = Math.sin(swing * Math.PI) ** 2;
      // Constant ground speed during support, smooth recovery and toe clearance in flight.
      const z =
        swing === 0
          ? reach * (1 - (2 * phase) / stance)
          : reach *
            (2 * MathUtils.smoothstep(swing, 0, 1) -
              1 -
              ((2 * (1 - stance)) / stance) * swing * (1 - swing) * (1 - 2 * swing));
      // Rotate from heel strike through flat support to toe-off. The stance foot stays on the same point of the moving floor.
      const support = phase / stance;
      const heel = running ? -0.085 : -0.178;
      const toeOff = running ? 0.4 : 0.31;
      const pitch =
        swing === 0
          ? heel * (1 - MathUtils.smoothstep(support, 0, 0.22)) +
            toeOff * MathUtils.smoothstep(support, 0.65, 1)
          : MathUtils.lerp(toeOff, heel, MathUtils.smoothstep(swing, 0.22, 0.93)) +
            0.082 * Math.sin(Math.PI * swing) ** 2;
      const sample = (i * (heights.length - 1)) / 100;
      const a = Math.floor(sample);
      const height = MathUtils.lerp(
        heights[a],
        heights[Math.min(a + 1, heights.length - 1)],
        sample - a,
      );
      const clearance = lift * (running ? 0.149 : 0.096);
      const roll = sole * Math.sin(pitch) + (pitch > 0 ? 0.15 : -0.06) * (1 - Math.cos(pitch));
      const target = new Vector3(
        sign * (ken ? 0.098 : 0.155) - shift,
        contactHeight(contact, pitch) - height + clearance,
        z + roll - (ken ? 0.048 : 0.01),
      );
      const drop = hip.y - target.y;
      const distance = Math.hypot(drop, z + roll);
      const thigh = 0.293,
        calf = 0.254;
      const bend = Math.acos(
        MathUtils.clamp(
          (thigh * thigh + distance * distance - calf * calf) / (2 * thigh * distance),
          -1,
          1,
        ),
      );
      const angle = Math.atan2(z + roll, drop) + bend;
      const joint = new Vector3(
        sign * (ken ? 0.09 : 0.14) - shift * 0.75,
        hip.y - thigh * Math.cos(angle),
        thigh * Math.sin(angle) - (ken ? 0.048 : 0.01),
      );
      // The thigh channel also carries the skirt. Let the fabric follow part of the bend while the shin reaches the solved joint.
      const legQ = new Quaternion().setFromAxisAngle(xAxis, -angle * (ken ? 0.64 : 0.24));
      const calfQ = new Quaternion().setFromUnitVectors(
        shin,
        joint.clone().sub(target).normalize(),
      );
      const shoeQ = new Quaternion().setFromAxisAngle(xAxis, pitch).multiply(flat);
      const inverseLeg = legQ.clone().invert(),
        inverseCalf = calfQ.clone().invert();
      const boot = joint.add(pivot.clone().sub(knee).applyQuaternion(calfQ));
      thighRot.push(...legQ.toArray());
      calfRot.push(...inverseLeg.clone().multiply(calfQ).toArray());
      footRot.push(...inverseCalf.clone().multiply(shoeQ).toArray());
      calfPos.push(
        ...boot.clone().sub(hip).applyQuaternion(inverseLeg).multiplyScalar(reference).toArray(),
      );
      footPos.push(
        ...target.sub(boot).applyQuaternion(inverseCalf).multiplyScalar(reference).toArray(),
      );
    }
    tracks.push(
      new QuaternionKeyframeTrack("leg" + side + ".quaternion", times, thighRot),
      new QuaternionKeyframeTrack("boot" + side + ".quaternion", times, calfRot),
      new VectorKeyframeTrack("boot" + side + ".position", times, calfPos),
      new QuaternionKeyframeTrack("shoe" + side + ".quaternion", times, footRot),
      new VectorKeyframeTrack("shoe" + side + ".position", times, footPos),
    );
  }
  return { tracks, distance: (2 * reach * reference) / stance };
}
