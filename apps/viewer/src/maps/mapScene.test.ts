import { readdirSync } from "node:fs";
import { describe, it, expect } from "vite-plus/test";
import { messages } from "../i18n.ts";
import { companies, assemble, framing, levels, locations, mapHash, readMap } from "./mapScene.ts";
import scene from "./scene.json";

describe("map navigation", () => {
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
