import type { BatchInput } from "../webmcp.ts";
import source from "./office.json" with { type: "json" };
import { validTransform, type Transform } from "./model.ts";

export type Furniture = Transform & { id: string; room: string; model: string };
type Child = {
  id: string;
  model?: string;
  x?: number;
  y?: number;
  posZ?: number;
  rotY?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
};
type Room = { id: string; children?: Child[] };
const rooms: Room[] = source.layers.find((l) => l.name === "office")!.objects;
const roomName = (room: Room) =>
  room.id === "office_floor" ? "floor" : room.id.slice("room_".length);
const generated = (child: Child) => child.id.startsWith("prop_") && !!child.model;
function placements(rooms: Room[]): Furniture[] {
  return rooms.flatMap((room) =>
    (room.children ?? []).filter(generated).map((p) => ({
      room: roomName(room),
      id: p.id,
      model: p.model!.slice("models/".length, -4),
      x: p.x ?? 0,
      y: p.y ?? 0,
      z: p.posZ ?? 0,
      yaw: p.rotY ?? 0,
      scale: p.scaleX ?? 1,
    })),
  );
}
export const initialOffice = placements(rooms);

export function readOffice(input: unknown) {
  if (Array.isArray(input) && validOffice(input)) return input as Furniture[];
  const doc = input as typeof source;
  const objects = doc?.layers?.find((l) => l.name === "office")?.objects;
  if (!objects) throw new Error("Missing office layer");
  const items = placements(objects);
  if (!validOffice(items)) throw new Error("Invalid or locked furniture");
  return items;
}

export function isLocked(p: Furniture) {
  return (
    p.model === "prop_chair" ||
    p.model.startsWith("prop_monitor") ||
    p.model === "prop_arcade" ||
    p.id === "prop_floor_3" ||
    p.id === "prop_floor_4"
  );
}
const originalById = new Map(initialOffice.map((p) => [p.id, p]));
export const propModels = [
  ...new Set(initialOffice.filter((p) => !isLocked(p)).map((p) => p.model)),
].sort();
export const roomIds = rooms
  .filter((r) => r.id === "office_floor" || r.id.startsWith("room_"))
  .map(roomName);
export function validOffice(items: Furniture[]) {
  if (!Array.isArray(items) || items.length > 1000) return false;
  const ids = new Set<string>();
  for (const p of items) {
    if (
      !p ||
      !validTransform(p) ||
      !roomIds.includes(p.room) ||
      typeof p.id !== "string" ||
      !p.id.startsWith("prop_" + p.room + "_") ||
      !/^prop_[a-z]+_\d+$/.test(p.id) ||
      ids.has(p.id) ||
      typeof p.model !== "string"
    )
      return false;
    ids.add(p.id);
    const original = originalById.get(p.id);
    if (original && isLocked(original)) {
      if (Object.entries(original).some(([k, v]) => p[k as keyof Furniture] !== v)) return false;
    } else if (!propModels.includes(p.model)) return false;
  }
  return initialOffice.every((p) => !isLocked(p) || ids.has(p.id));
}

export function exportOffice(items: Furniture[]) {
  if (!validOffice(items)) throw new Error("Invalid office edit");
  const output = structuredClone(source);
  const objects: Room[] = output.layers.find((l) => l.name === "office")!.objects;
  for (const room of objects) {
    if (!room.children && !roomIds.includes(roomName(room))) continue;
    const props = items
      .filter((p) => p.room === roomName(room))
      .map((p) => ({
        id: p.id,
        model: "models/" + p.model + ".glb",
        x: p.x,
        y: p.y,
        posZ: p.z,
        rotY: p.yaw,
        scaleX: p.scale,
        scaleY: p.scale,
        scaleZ: p.scale,
      }));
    room.children = [...props, ...(room.children ?? []).filter((p) => !generated(p))];
  }
  // JSON is a YAML subset accepted by Kaji's sceneformat parser.
  return JSON.stringify(output, null, 2) + "\n";
}

export function batchFurniture(current: Furniture[], input: BatchInput) {
  const { ids, action, room, dx, dy, dz, scale, rotation } = input;
  const selected = new Set(ids);
  const source = current.filter((p) => selected.has(p.id));
  if (!action || !ids?.length || ids.length !== source.length || source.some(isLocked))
    throw new Error("Unknown, duplicate or locked furniture");
  if (room !== undefined && !roomIds.includes(room)) throw new Error("Unknown room");
  if (action === "delete") {
    if (Object.keys(input).some((key) => key !== "ids" && key !== "action"))
      throw new Error("Delete only takes IDs");
    return { items: current.filter((p) => !selected.has(p.id)), changed: [] };
  }
  const used = new Set(current.map((p) => p.id));
  const copy = action === "duplicate";
  const changed = source.map((p) => {
    const target = room ?? p.room;
    let id = p.id;
    if (copy || target !== p.room) {
      let i = 0;
      do {
        id = "prop_" + target + "_" + i++;
      } while (used.has(id));
      used.add(id);
    }
    const next = {
      ...p,
      id,
      room: target,
      x: p.x + (dx ?? (copy ? 0.4 : 0)),
      y: p.y + (dy ?? 0),
      z: p.z + (dz ?? (copy ? 0.4 : 0)),
      scale: scale ?? p.scale,
      yaw: rotation === undefined ? p.yaw : (rotation * Math.PI) / 180,
    };
    if ([next.x, next.y, next.z].some((n) => Math.abs(n) > 100))
      throw new Error("Position outside editor bounds");
    return next;
  });
  const replacements = new Map(source.map((p, i) => [p.id, changed[i]]));
  const items = copy ? [...current, ...changed] : current.map((p) => replacements.get(p.id) ?? p);
  if (!validOffice(items)) throw new Error("Invalid furniture batch or too many items");
  return { items, changed };
}
