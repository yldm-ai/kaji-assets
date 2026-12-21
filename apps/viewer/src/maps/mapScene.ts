import {
  initialLayout,
  roomCenters,
  district as campusPlacement,
  type Layout,
} from "../editor/layout.ts";
import type { Furniture } from "../editor/office.ts";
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
export const companies = ["game", "software", "agency", "content"] as const;
export type Company = (typeof companies)[number];
export type MapRoute = {
  level: Level;
  layout?: boolean;
  room: string;
  company?: Company;
  view?: View;
  furniture?: boolean;
  actors?: boolean;
  pet?: boolean;
  effects?: boolean;
};

export function layoutLevel(path: string) {
  return levels.find(
    (level): level is Exclude<Level, "skyport"> =>
      level !== "skyport" && path === `runtime/studio/models/${level}.layout.json`,
  );
}

export function mapForAsset(path: string): MapRoute | undefined {
  const level = layoutLevel(path);
  if (level) return { level, room: "", view: "plan" };
  if (path === "runtime/studio/office.scene.yaml" || path === "studio/office.scene.yaml")
    return { level: "office", room: "" };
  const officeRoom = scene.floors.office.rooms.find(
    ({ id }) => path === `runtime/studio/models/office_${id}.glb`,
  );
  if (officeRoom) return { level: "office", room: officeRoom.id };
  const district = scene.districts.find(
    ({ model }) => path === `runtime/studio/models/${model}.glb`,
  );
  if (district) return { level: "skyport", room: district.id };
}

export const locations = (level: Level) =>
  level === "skyport" ? scene.districts : scene.floors[level].rooms;

export function readMap(hash: string): MapRoute | null {
  const params = new URLSearchParams(hash.slice(1));
  if (!params.has("map")) return null;
  const level = levels.find((key) => key === params.get("map")) ?? "office";
  const room =
    locations(level).find(({ id }) => id === params.get("room"))?.id ??
    (level === "skyport" ? scene.districts[0].id : "");
  const company = companies.find((key) => key === params.get("company"));
  const route: MapRoute = { level, room };
  if (company && company !== "game") route.company = company;
  const view = params.get("view");
  if (view === "plan" || view === "walk") route.view = view;
  const hidden = params.get("hide")?.split(",");
  for (const key of ["furniture", "actors", "pet"] as const)
    if (hidden?.includes(key)) route[key] = false;
  if (params.get("effects") === "1") route.effects = true;
  return route;
}

export function mapHash(route: MapRoute) {
  const { level, room, company, view, effects } = route;
  const hidden = (["furniture", "actors", "pet"] as const).filter((key) => route[key] === false);
  return (
    "#map=" +
    level +
    (room ? "&room=" + room : "") +
    (company && company !== "game" ? "&company=" + company : "") +
    (view && view !== "overview" ? "&view=" + view : "") +
    (hidden.length ? "&hide=" + hidden.join(",") : "") +
    (effects ? "&effects=1" : "")
  );
}

type Layer = "building" | "furniture" | "actors" | "ceiling" | "pet" | "effects" | "exhibits";
type Placement = {
  id?: string;
  model: string;
  layer: Layer;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
};
const office: Record<string, { model: string; props: Omit<Placement, "layer">[] }> = scene.office;

// Match the five active character slots and beacon locations in Kaji's Studio world.
const leaders: Record<string, string> = {
  product: "mira",
  design: "luna",
  engineering: "ken",
  launch: "luna",
  meeting: "mira",
  lounge: "ken",
  lobby: "mira",
  data: "ken",
  marketing: "luna",
  support: "mira",
  ops: "ken",
  security: "luna",
  plaza: "mira",
  archive: "ken",
  guild: "luna",
  observatory: "ken",
  mill: "mira",
  relay: "luna",
  atelier: "ken",
};
const beacons: Record<string, [number, number]> = {
  plaza: [1.94, 1.48],
  archive: [-2.55, 1.24],
  guild: [2.78, 2.08],
  atelier: [-2.26, 2.34],
  observatory: [1.18, 0.64],
  mill: [-1.7, 0.5],
  relay: [2.16, 1.96],
};
const loungeModels = {
  game: "prop_arcade",
  software: "exhibit_kiosk",
  agency: "exhibit_easel",
  content: "exhibit_camera",
};

export function assemble(
  level: Level,
  district: string,
  company: Company = "game",
  edits?: readonly Furniture[],
  layout: Layout = initialLayout,
) {
  const parts: Placement[] = [];
  function place(
    model: string,
    x = 0,
    z = 0,
    layer: Layer = "building",
    yaw = 0,
    y = 0,
    scale = 1,
  ) {
    parts.push({ model, x, y, z, layer, yaw, scale });
  }
  function character(model: string, x: number, z: number, yaw: number) {
    place(model, x, z, "actors", yaw);
    place("shadow", x, z, "actors", 0, 0.02);
    if (model === "ceo") place("spirit", x - 0.83, z, "pet", 0, 2.22);
  }
  if (level === "skyport") {
    for (const model of scene.scenery) place(model);
    const area = scene.districts.find((d) => d.id === district) ?? scene.districts[0];
    const building = campusPlacement(layout, area.id);
    place(area.model, building.x, building.z, "building", building.yaw, building.y, building.scale);
    character("ceo", -0.6, 3, 2.95);
    const group =
      area.id === "plaza"
        ? ["mira", "ken", "luna", "maker"]
        : [leaders[area.id], "scout", "pilot", "maker"];
    const positions = [
      [0.52, -1],
      [-2.1, -1.54],
      [2.18, -1.19],
      [-3.62, -0.91],
    ];
    group.forEach((model, i) => {
      const [x, z] = positions[i];
      character(model, x, z, 0.68 * Math.atan2(-0.6 - x, 3 - z));
    });
    const beacon = beacons[area.id];
    if (beacon) place("star", beacon[0], beacon[1], "effects", 0, 0.9);
    for (let i = 0; i < 24; i++)
      place("petal", (i % 7) * 1.5 - 5, (i % 9) - 4, "effects", i, 4.72 - i * 0.19);
    return parts;
  }
  function room(id: string, x: number, z: number) {
    const { model, props } = office[id];
    place(model, x, z);
    if (!edits && id === "lobby" && level !== "office") {
      const exhibits =
        company === "game" ? ["ken", "luna"] : ["exhibit_award", loungeModels[company]];
      exhibits.forEach((name, i) => {
        const side = i * 2 - 1;
        place(
          name,
          x + side * 2.58,
          z + 0.52,
          "exhibits",
          -side * 0.46,
          0.55,
          company === "game" ? 0.79 : i ? 0.72 : 1,
        );
      });
      return;
    }
    for (const prop of edits ? edits.filter((item) => item.room === id) : props)
      parts.push({
        ...prop,
        model: !edits && prop.model === "prop_arcade" ? loungeModels[company] : prop.model,
        x: x + prop.x,
        z: z + prop.z,
        layer: "furniture",
      });
  }
  place(office.ceiling.model, 0, 0, "ceiling");
  room("floor", 0, 0);
  // Place one representative of each staff model at a room entrance, without live simulation state.
  const actors: Record<string, string> = {
    product: "mira_staff",
    design: "luna_staff",
    engineering: "ken_staff",
    launch: "scout_staff",
    marketing: "maker_staff",
    support: "pilot_staff",
    lobby: "ceo",
  };
  for (const r of roomCenters(layout, level)) {
    room(r.id, r.x, r.z);
    if (actors[r.id]) character(actors[r.id], r.x + r.insideX, r.z + r.insideZ, -0.4);
  }
  return parts;
}

export function framing({ level, room }: MapRoute, layout: Layout = initialLayout) {
  if (level === "skyport") return { x: 0, z: 0, width: 21, depth: 21, limitX: 10, limitZ: 10 };
  const { bounds } = scene.floors[level];
  const rooms = roomCenters(layout, level);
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
