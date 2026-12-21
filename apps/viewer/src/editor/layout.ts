import baseline from "../../../../studio/models/layout-edits.json" with { type: "json" };
import scene from "../maps/scene.json" with { type: "json" };
import type { Level } from "../maps/mapScene.ts";
import type { Transform } from "./model.ts";
export type Floor = Exclude<Level, "skyport">;
type Center = { level: Floor; id: string; x: number; z: number };
export type Partition = {
  room: string;
  id: string;
  x: number;
  z: number;
  axis: "x" | "z";
  length: number;
  height: number;
};
export type District = Transform & { id: string };
export type Layout = { version: number; rooms: Center[]; walls: Partition[]; campus: District[] };
export const initialLayout = baseline as Layout;
export const districts = scene.districts.map((d) => d.id);
export function district(layout: Layout, id: string): District {
  return (
    layout.campus.find((d) => d.id === id) ?? {
      id,
      x: 0,
      y: 0,
      z: scene.districts.find((d) => d.id === id)?.z ?? -5,
      yaw: 0,
      scale: 1,
    }
  );
}
export function roomCenters(layout: Layout, level: Floor) {
  return scene.floors[level].rooms.map((room) => {
    const pos = layout.rooms.find((r) => r.level === level && r.id === room.id);
    return pos ? { ...room, x: pos.x, z: pos.z } : room;
  });
}
export function validLayout(value: Layout) {
  if (
    !value ||
    value.version !== 1 ||
    ![value.rooms, value.walls, value.campus].every(Array.isArray) ||
    value.walls.length > 120 ||
    value.rooms.length > 60 ||
    value.campus.length > districts.length
  )
    return false;
  const ids = new Set<string>();
  for (const r of value.rooms) {
    if (
      !r ||
      !Object.hasOwn(scene.floors, r.level) ||
      !scene.floors[r.level].rooms.some((o) => o.id === r.id) ||
      !Number.isFinite(r.x) ||
      !Number.isFinite(r.z) ||
      ids.has(r.level + r.id)
    )
      return false;
    ids.add(r.level + r.id);
    const center = roomCenters(value, r.level);
    const room = center.find((o) => o.id === r.id)!;
    const [hw, hd] = room.half;
    if (
      Math.abs(r.x) + hw > scene.floors[r.level].bounds.max[0] ||
      Math.abs(r.z) + hd > scene.floors[r.level].bounds.max[1]
    )
      return false;
    if (
      center.some(
        (o) =>
          o.id !== r.id &&
          Math.abs(r.x - o.x) < hw + o.half[0] &&
          Math.abs(r.z - o.z) < hd + o.half[1],
      )
    )
      return false;
  }
  for (const w of value.walls) {
    if (
      !w ||
      !/^wall_\d+$/.test(w.id) ||
      ids.has(w.id) ||
      !["x", "z"].includes(w.axis) ||
      ![w.x, w.z, w.length, w.height].every(Number.isFinite) ||
      w.length < 0.2 ||
      w.height < 1.2 ||
      w.height > 2.8
    )
      return false;
    const room = scene.floors.office.rooms.find((o) => o.id === w.room);
    if (
      !room ||
      Math.abs(w.x) + (w.axis === "x" ? w.length / 2 : 0.05) > room.half[0] ||
      Math.abs(w.z) + (w.axis === "z" ? w.length / 2 : 0.05) > room.half[1]
    )
      return false;
    ids.add(w.id);
  }
  for (const d of value.campus) {
    if (
      !d ||
      !districts.includes(d.id) ||
      ids.has(d.id) ||
      ![d.x, d.y, d.z, d.yaw, d.scale].every(Number.isFinite) ||
      d.scale < 0.01 ||
      d.scale > 5 ||
      [d.x, d.y, d.z].some((n) => Math.abs(n) > 100)
    )
      return false;
    ids.add(d.id);
  }
  return true;
}
export function moveRoom(layout: Layout, level: Floor, id: string, x: number, z: number): Layout {
  return {
    ...layout,
    rooms: [...layout.rooms.filter((r) => r.level !== level || r.id !== id), { level, id, x, z }],
  };
}
export function wallId(layout: Layout) {
  let i = 1;
  while (layout.walls.some((w) => w.id === "wall_" + i)) i++;
  return "wall_" + i;
}
