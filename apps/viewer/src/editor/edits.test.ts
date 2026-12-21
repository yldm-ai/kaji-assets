import { Document } from "@gltf-transform/core";
import { vertexData } from "./geometry.ts";
import { validateText } from "./validate.ts";
import { describe, it, expect } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { WebIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { initialModel, writeModel } from "./model.ts";
import {
  readOffice,
  batchFurniture,
  initialOffice,
  exportOffice,
  isLocked,
  validOffice,
} from "./office.ts";
import scene from "../maps/scene.json";

describe("office editing", () => {
  it("restores map exports and refuses changes to game-linked seats", () => {
    const data = JSON.parse(exportOffice(initialOffice));
    expect(readOffice(data)).toEqual(initialOffice);
    expect(() => readOffice(initialOffice.filter((p) => !isLocked(p)))).toThrow();
    expect(() => readOffice({ layers: [] })).toThrow();
  });
  it("moves sets across rooms atomically, including regenerated IDs", () => {
    const before = structuredClone(initialOffice);
    const group = initialOffice.filter((p) => !isLocked(p) && p.room !== "design").slice(0, 2);
    const ids = group.map((i) => i.id);
    const next = batchFurniture(initialOffice, { ids, action: "update", room: "design", dx: 0.4 });
    expect(next.items).toHaveLength(initialOffice.length);
    expect(next.changed.every((p) => p.id.startsWith("prop_design_"))).toBe(true);
    expect(next.changed[0].x).toBeCloseTo(group[0].x + 0.4);
    expect(validOffice(next.items)).toBe(true);
    expect(() =>
      batchFurniture(initialOffice, { ids: [...ids, "prop_floor_3"], action: "delete" }),
    ).toThrow();
    expect(() =>
      batchFurniture(initialOffice, { ids, room: "unknown", action: "update" }),
    ).toThrow();
    expect(initialOffice).toEqual(before);
  });
  it("matches the baked map and keeps game-linked placements", () => {
    expect(initialOffice).toHaveLength(
      Object.values(scene.office).reduce((sum, r) => sum + r.props.length, 0),
    );
    expect(validOffice(initialOffice)).toBe(true);
    for (const [room, data] of Object.entries(scene.office)) {
      expect(
        initialOffice
          .filter((p) => p.room === room)
          .map(({ model, x, y, z, yaw, scale }) => ({ model, x, y, z, yaw, scale })),
      ).toEqual(data.props);
    }
    expect(isLocked(initialOffice.find((p) => p.id === "prop_floor_3")!)).toBe(true);
    expect(validOffice(initialOffice.filter((p) => p.id !== "prop_floor_3"))).toBe(false);
    expect(validOffice([...initialOffice, initialOffice[0]])).toBe(false);
    expect(validOffice(initialOffice.map((p) => ({ ...p, model: "../bad" })))).toBe(false);
  });
  it("preserves the other layers and local transforms through edits", () => {
    const source = initialOffice.find((p) => !isLocked(p))!;
    const copy = {
      ...source,
      room: "design",
      id:
        "prop_design_" +
        (1 + Math.max(...initialOffice.map((p) => Number(p.id.split("_").at(-1))))),
      x: -1.2,
      y: 1,
      scale: 1.4,
      yaw: Math.PI / 2,
    };
    const items = [...initialOffice.filter((p) => p !== source), copy];
    const result = JSON.parse(exportOffice(items));
    const office = result.layers.find((l: { name: string }) => l.name === "office");
    const children = office.objects.find((o: { id: string }) => o.id === "room_design").children;
    expect(children.find((p: { id: string }) => p.id === source.id)).toBeUndefined();
    expect(children.find((p: { id: string }) => p.id === copy.id)).toMatchObject({
      x: copy.x,
      y: 1,
      posZ: copy.z,
      rotY: copy.yaw,
      scaleX: 1.4,
      scaleY: 1.4,
      scaleZ: 1.4,
    });
    expect(result.layers.map((l: { name: string }) => l.name)).toContain("staff");
    expect(children.some((n: { id: string }) => n.id === "lamp_design")).toBe(true);
  });
});
describe("original GLB editing", () => {
  it("preserves the skinned hierarchy and texture data when adding a transform and tint", async () => {
    const bytes = readFileSync(
      new URL("../../../../runtime/studio/models/mira.glb", import.meta.url),
    );
    const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
    const root = (await io.readBinary(bytes)).getRoot();
    const index = root.listNodes().indexOf(root.listSkins()[0].listJoints()[0]);
    const animated = await writeModel(bytes, {
      ...initialModel,
      pose: { [index]: { x: 0, y: 30, z: 0 } },
      duration: 2,
    });
    const clip = (await io.readBinary(animated)).getRoot().listAnimations().at(-1)!;
    expect(clip.listChannels()[0].getTargetNode()?.getName()).toBe(
      root.listNodes()[index].getName(),
    );
    expect(Array.from(clip.listSamplers()[0].getInput()!.getArray()!)).toEqual([0, 1, 2]);
    const output = await writeModel(bytes, {
      ...initialModel,
      x: 1.5,
      yaw: Math.PI / 2,
      scale: 2,
      materials: { 0: { color: "#ff0000" } },
    });
    const next = (await io.readBinary(output)).getRoot();
    const parent = next.listScenes()[0].listChildren()[0];
    expect(parent.getTranslation()).toEqual([1.5, 0, 0]);
    expect(parent.getScale()).toEqual([2, 2, 2]);
    expect(parent.getRotation()[1]).toBeCloseTo(Math.SQRT1_2);
    expect(next.listMaterials()[0].getBaseColorFactor().slice(0, 3)).toEqual([1, 0, 0]);
    expect(next.listSkins()[0].listJoints().length).toBe(root.listSkins()[0].listJoints().length);
    expect(next.listTextures()[0].getImage()?.byteLength).toBe(
      root.listTextures()[0].getImage()?.byteLength,
    );
  });
});

describe("text validation", () => {
  it("validates original YAML and rejects duplicate keys, invalid nodes and malformed data", () => {
    for (const path of [
      "studio/office.scene.yaml",
      "runtime/studio/office.scene.yaml",
      ...["desk", "board", "monitor", "shelf"].map((n) => "studio/models/props/" + n + ".cad.yaml"),
    ]) {
      expect(
        validateText(path, readFileSync(new URL("../../../../" + path, import.meta.url), "utf8")),
        path,
      ).toBeUndefined();
    }
    expect(validateText("x.yaml", "version: 1\nversion: 2")).toBe("invalidYaml");
    expect(validateText("x.scene.yaml", "version: 4\nlayers: [{objects: [{x: bad}]}]")).toBe(
      "invalidScene",
    );
    expect(validateText("x.yaml", "a: [")).toBe("invalidYaml");
    expect(validateText("x.json", "{")).toBe("invalid");
  });
});

it("writes an editable two-joint rig, normalized weights, UVs and custom key times", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const points = doc
    .createAccessor()
    .setBuffer(buffer)
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const mesh = doc
    .createMesh()
    .addPrimitive(doc.createPrimitive().setAttribute("POSITION", points));
  doc.createScene().addChild(doc.createNode().setMesh(mesh));
  const io = new WebIO();
  const bytes = await io.writeBinary(doc);
  const result = await io.readBinary(
    await writeModel(bytes, {
      ...initialModel,
      geometry: {
        bindings: [0],
        edits: [{ primitive: 0, vertex: 0, u: 0.25, x: 0.5, joint: 1, weight: 0.75 }],
      },
      timeline: {
        name: "Wave",
        interpolation: "STEP",
        frames: [0, 0.25, 1, 2].map((time) => ({ node: 2, time, x: 0, y: 0, z: time * 30 })),
      },
    }),
  );
  const v = vertexData(result, 0, 0);
  expect(v.uv).toEqual([0.25, 0]);
  expect(v.weights).toEqual([0.75, 0.25, 0, 0]);
  expect(v.position[0]).toBe(0.5);
  const clip = result.getRoot().listAnimations()[0];
  expect(clip.getName()).toBe("Wave");
  expect(clip.listChannels()[0].getTargetNode()?.getName()).toBe("Tip_0");
  expect(Array.from(clip.listSamplers()[0].getInput()!.getArray()!)).toEqual([0, 0.25, 1, 2]);
});
