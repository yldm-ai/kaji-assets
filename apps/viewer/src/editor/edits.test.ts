import { describe, it, expect } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { WebIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { initialModel, writeModel } from "./model.ts";
import { initialOffice, exportOffice, isLocked, validOffice } from "./office.ts";
import scene from "../maps/scene.json";

describe("office editing", () => {
  it("matches the baked map and keeps game-linked placements", () => {
    expect(initialOffice).toHaveLength(117);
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
    const source = initialOffice.find((p) => p.id === "prop_design_4")!;
    const copy = { ...source, id: "prop_design_101", x: -1.2, y: 1, scale: 1.4, yaw: Math.PI / 2 };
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
