import { Box3, Box3Helper, Plane, Raycaster, Vector2, Vector3, type Object3D } from "three";
import type { createMapRenderer } from "../maps/mapRenderer.ts";
import { isLocked, type Furniture } from "./office.ts";

export function bindFurniture(
  canvas: HTMLCanvasElement,
  engine: ReturnType<typeof createMapRenderer>,
  select: (id: string) => void,
  commit: (id: string, x: number, z: number) => void,
) {
  const { world, furniture, camera, render } = engine.editing;
  const bounds = new Box3();
  const outline = new Box3Helper(bounds, 0xffce70);
  for (const material of [outline.material].flat()) material.depthTest = false;
  outline.renderOrder = 100;
  outline.visible = false;
  world.add(outline);
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  const ray = new Raycaster();
  const plane = new Plane(new Vector3(0, 1, 0));
  let items: Furniture[] = [];
  let dragging:
    | { pointer: number; frame: Object3D; start: Vector3; origin: Vector3; item: Furniture }
    | undefined;
  function point(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new Vector2(
        (2 * (e.clientX - r.left)) / r.width - 1,
        1 - (2 * (e.clientY - r.top)) / r.height,
      ),
      camera(),
    );
  }
  function highlight(frame?: Object3D) {
    outline.visible = !!frame;
    if (frame) bounds.setFromObject(frame).expandByScalar(0.03);
    render();
  }
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || dragging) return;
      point(e);
      let frame: Object3D | undefined = ray.intersectObjects(furniture.children, true)[0]?.object;
      while (frame && frame.parent !== furniture) frame = frame.parent ?? undefined;
      if (!frame) return;
      const item = items.find((p) => p.id === frame.name);
      if (!item) return;
      e.stopImmediatePropagation();
      select(item.id);
      if (isLocked(item)) return;
      plane.constant = -frame.position.y;
      const start = ray.ray.intersectPlane(plane, new Vector3());
      if (!start) return;
      dragging = { pointer: e.pointerId, frame, item, start, origin: frame.position.clone() };
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    },
    options,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (!dragging || dragging.pointer !== e.pointerId) return;
      point(e);
      const pos = ray.ray.intersectPlane(plane, new Vector3());
      if (!pos) return;
      const { frame, start, origin } = dragging;
      frame.position.copy(origin).add(pos.sub(start));
      highlight(frame);
    },
    options,
  );
  function release(e: PointerEvent) {
    if (!dragging || dragging.pointer !== e.pointerId) return;
    const { frame, origin, item } = dragging;
    dragging = undefined;
    canvas.style.cursor = "";
    if (e.type === "pointerup" && frame.position.distanceTo(origin) > 0.001) {
      commit(item.id, item.x + frame.position.x - origin.x, item.z + frame.position.z - origin.z);
    } else {
      frame.position.copy(origin);
      highlight(frame);
    }
  }
  canvas.addEventListener("pointerup", release, options);
  canvas.addEventListener("pointercancel", release, options);
  canvas.addEventListener("lostpointercapture", release, options);
  return {
    sync(list: Furniture[], selected: string, offsets: Map<string, { x: number; z: number }>) {
      items = list;
      const byId = new Map(list.map((item) => [item.id, item]));
      for (const frame of furniture.children) {
        const p = byId.get(frame.name);
        if (!p || dragging?.frame === frame) continue;
        const offset = offsets.get(p.room);
        frame.position.set(p.x + (offset?.x ?? 0), p.y, p.z + (offset?.z ?? 0));
        frame.rotation.y = p.yaw;
        frame.scale.setScalar(p.scale);
      }
      highlight(furniture.children.find((f) => f.name === selected));
    },
    dispose() {
      controller.abort();
      world.remove(outline);
      outline.dispose();
    },
  };
}
