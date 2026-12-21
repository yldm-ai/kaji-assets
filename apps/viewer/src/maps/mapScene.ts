import scene from "./scene.json";

export const levels = [
  "skyport",
  "office",
  "research",
  "engineering",
  "creative",
  "publishing",
] as const;
export type Level = (typeof levels)[number];
export type View = "overview" | "plan" | "walk";
export type MapRoute = { level: Level; room: string };
export const locations = (level: Level) =>
  level === "skyport" ? scene.districts : scene.floors[level].rooms;

export function readMap(hash: string): MapRoute | null {
  const params = new URLSearchParams(hash.slice(1));
  if (!params.has("map")) return null;
  const level = levels.find((key) => key === params.get("map")) ?? "office";
  const room =
    locations(level).find(({ id }) => id === params.get("room"))?.id ??
    (level === "skyport" ? scene.districts[0].id : "");
  return { level, room };
}
export function mapHash({ level, room }: MapRoute) {
  return "#map=" + level + (room ? "&room=" + room : "");
}

type Layer = "building" | "furniture" | "actors" | "ceiling";
type Placement = {
  model: string;
  layer: Layer;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
};
const office: Record<string, { model: string; props: Omit<Placement, "layer">[] }> = scene.office;

export function assemble(level: Level, district: string) {
  const parts: Placement[] = [];
  function place(model: string, x = 0, z = 0, layer: Layer = "building", yaw = 0) {
    parts.push({ model, x, y: 0, z, layer, yaw, scale: 1 });
  }
  const [ceo, mira, ken, luna] = scene.cast;
  if (level === "skyport") {
    for (const model of scene.scenery) place(model);
    const area = scene.districts.find((d) => d.id === district) ?? scene.districts[0];
    place(area.model, 0, area.z);
    place(ceo, -0.6, 3, "actors", 2.95);
    place(mira, 0.52, -1, "actors");
    return parts;
  }
  function room(id: string, x: number, z: number) {
    const { model, props } = office[id];
    place(model, x, z);
    for (const prop of props)
      parts.push({ ...prop, x: x + prop.x, z: z + prop.z, layer: "furniture" });
  }
  place(office.ceiling.model, 0, 0, "ceiling");
  room("floor", 0, 0);
  // Use fixed sample poses at the room's local entry point, independent of a running simulation.
  const actors: Record<string, string> = {
    product: mira,
    design: luna,
    engineering: ken,
    lobby: ceo,
  };
  for (const r of scene.floors[level].rooms) {
    room(r.id, r.x, r.z);
    if (actors[r.id]) place(actors[r.id], r.x + r.insideX, r.z + r.insideZ, "actors", -0.4);
  }
  return parts;
}

export function framing({ level, room }: MapRoute) {
  if (level === "skyport") return { x: 0, z: 0, width: 21, depth: 21, limitX: 10, limitZ: 10 };
  const { rooms, bounds } = scene.floors[level];
  const target = rooms.find((r) => r.id === room);
  const [limitX, limitZ] = bounds.max;
  return {
    x: target?.x ?? 0,
    z: target?.z ?? 0,
    width: target ? 10 : 2 * limitX,
    depth: target ? 9 : 2 * limitZ,
    limitX,
    limitZ,
  };
}
