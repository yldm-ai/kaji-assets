import { initialLayout, moveRoom, validLayout } from "../editor/layout.ts";
import { readdirSync } from "node:fs";
import { describe, it, expect } from "vite-plus/test";
import { messages } from "../i18n.ts";
import {
  companies,
  mapForAsset,
  layoutLevel,
  assemble,
  framing,
  levels,
  locations,
  mapHash,
  readMap,
} from "./mapScene.ts";
import scene from "./scene.json";

describe("map navigation", () => {
  it("shares camera modes and layer switches without changing old links", () => {
    const route = readMap(
      "#map=creative&room=lobby&company=agency&view=plan&hide=actors,pet&effects=1",
    )!;
    expect(route).toMatchObject({ view: "plan", actors: false, pet: false, effects: true });
    expect(readMap(mapHash(route))).toEqual(route);
    expect(mapHash(readMap("#map=office&view=unknown&hide=bad&effects=0")!)).toBe("#map=office");
    expect(mapHash({ level: "skyport", room: "product", view: "walk", furniture: false })).toBe(
      "#map=skyport&room=product&view=walk&hide=furniture",
    );
  });
  it("opens the correct floor, office room or Skyport district from the catalog", () => {
    for (const level of levels) {
      if (level === "skyport") continue;
      const path = "runtime/studio/models/" + level + ".layout.json";
      expect(layoutLevel(path)).toBe(level);
      expect(mapForAsset(path)).toEqual({ level, room: "", view: "plan" });
      for (const room of scene.floors[level].rooms) {
        expect(room.half.every((n) => n > 0)).toBe(true);
      }
    }
    expect(mapForAsset("runtime/studio/models/office_design.glb")).toEqual({
      level: "office",
      room: "design",
    });
    expect(mapForAsset("runtime/studio/models/design.glb")).toEqual({
      level: "skyport",
      room: "design",
    });
    expect(mapForAsset("runtime/studio/office.scene.yaml")).toEqual({ level: "office", room: "" });
    expect(mapForAsset("studio/props/design.glb")).toBeUndefined();
    expect(mapForAsset("runtime/studio/models/nope.layout.json")).toBeUndefined();
  });
  it("only accepts locations in the selected level", () => {
    expect(readMap("#asset=office")).toBeNull();
    expect(readMap("#map=__proto__&room=archive")).toEqual({ level: "office", room: "" });
    expect(readMap("#map=skyport&room=../bad")?.room).toBe("product");
    for (const level of levels) {
      for (const { id } of locations(level)) {
        const route = { level, room: id };
        expect(readMap(mapHash(route))).toEqual(route);
        for (const locale of Object.values(messages)) expect(locale.map).toHaveProperty(id);
      }
    }
  });
  it("uses each floor's room centers for the camera and local prop offsets", () => {
    const centers = new Set<string>();
    for (const level of levels) {
      if (level === "skyport") continue;
      const parts = assemble(level, "");
      const focus = framing({ level, room: "product" });
      centers.add([focus.x, focus.z].join(","));
      expect(parts).toContainEqual(
        expect.objectContaining({ model: "office_product", x: focus.x, z: focus.z }),
      );
      const prop = scene.office.product.props[0];
      expect(parts).toContainEqual({
        ...prop,
        x: prop.x + focus.x,
        z: prop.z + focus.z,
        layer: "furniture",
      });
      expect(locations(level)).toHaveLength(12);
      expect(
        parts
          .filter((p) => p.layer === "actors" && p.model !== "shadow")
          .map((p) => p.model)
          .sort(),
      ).toEqual(["ceo", ...scene.staff].sort());
      expect(parts.filter((p) => p.model === "shadow")).toHaveLength(7);
      expect(parts.filter((p) => p.layer === "pet")).toHaveLength(1);
      expect(parts.filter((p) => p.layer === "ceiling")).toHaveLength(1);
      expect(
        parts.filter((p) => p.layer === "building").every((p) => p.model.startsWith("office_")),
      ).toBe(true);
    }
    expect(centers.size).toBe(5);
  });
  it("places only the active district on the shared terrace", () => {
    expect(scene.districts).toHaveLength(19);
    for (const area of scene.districts) {
      const parts = assemble("skyport", area.id);
      expect(parts.filter((p) => p.layer === "building").map((p) => p.model)).toEqual([
        ...scene.scenery,
        area.model,
      ]);
      expect(parts.find((p) => p.model === area.model)?.z).toBe(area.z);
    }
  });
  it("applies company exhibits only to upper lobbies and swaps lounge props", () => {
    for (const [company, model] of [
      ["game", "prop_arcade"],
      ["agency", "exhibit_easel"],
      ["software", "exhibit_kiosk"],
      ["content", "exhibit_camera"],
    ] as const) {
      const floor = assemble("office", "", company);
      expect(floor.some((p) => p.model === model)).toBe(true);
      expect(floor.some((p) => p.layer === "exhibits")).toBe(false);
      expect(
        assemble("creative", "", company)
          .filter((p) => p.layer === "exhibits")
          .map((p) => p.model),
      ).toEqual(company === "game" ? ["ken", "luna"] : ["exhibit_award", model]);
      const route = readMap("#map=creative&room=lobby&company=" + company)!;
      expect(readMap(mapHash(route))).toEqual(route);
    }
    expect(readMap("#map=office&company=invalid")?.company).toBeUndefined();
  });
  it("shows the local guide and campus effects without mixing office props", () => {
    const plaza = assemble("skyport", "plaza");
    expect(plaza.filter((p) => p.model === "petal")).toHaveLength(24);
    expect(plaza.filter((p) => p.model === "star")).toHaveLength(1);
    expect(plaza.filter((p) => scene.cast.includes(p.model)).map((p) => p.model)).toEqual([
      "ceo",
      "mira",
      "ken",
      "luna",
      "maker",
    ]);
    expect(assemble("skyport", "engineering").some((p) => p.model === "ken")).toBe(true);
    expect(assemble("office", "").some((p) => p.layer === "effects")).toBe(false);
  });
  it("ships all referenced models and no stale exports", () => {
    const names = new Set(
      levels.flatMap((level) =>
        locations(level).flatMap(({ id }) =>
          companies.flatMap((company) => assemble(level, id, company).map((p) => p.model + ".glb")),
        ),
      ),
    );
    expect(new Set(readdirSync(new URL("../../public/maps/", import.meta.url)))).toEqual(names);
  });
});

it("uses draft placements for rooms, props and Skyport without mutating the source", () => {
  const before = assemble("skyport", "product").find((p) => p.model === "product");
  const layout = moveRoom(initialLayout, "office", "design", 0.5, -10.2);
  expect(validLayout(layout)).toBe(true);
  expect(validLayout(moveRoom(layout, "office", "design", -10, -10.2))).toBe(false);
  expect(framing({ level: "office", room: "design" }, layout).x).toBe(0.5);
  const part = assemble("office", "", "game", undefined, layout).find(
    (p) => p.model === "office_design",
  );
  expect(part?.x).toBe(0.5);
  const campus = { ...layout, campus: [{ id: "product", x: 2, y: 1, z: -4, scale: 0.9, yaw: 1 }] };
  expect(
    assemble("skyport", "product", "game", undefined, campus).find((p) => p.model === "product"),
  ).toMatchObject({ x: 2, y: 1, z: -4, scale: 0.9, yaw: 1 });
  expect(assemble("skyport", "product").find((p) => p.model === "product")).toEqual(before);
});
