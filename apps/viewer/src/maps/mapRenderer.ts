import { wallAngle, initialLayout, roomCenters, type Layout } from "../editor/layout.ts";
import { checkFields, type MapCameraInput } from "../webmcp.ts";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRenderScheduler } from "../renderScheduler.ts";
import {
  assemble,
  framing,
  type Company,
  type Level,
  type MapRoute,
  type View,
} from "./mapScene.ts";
import type { Furniture } from "../editor/office.ts";
import scene from "./scene.json";

function release(model: THREE.Object3D) {
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    if (node instanceof THREE.SkinnedMesh) node.skeleton.dispose();
    for (const mat of [node.material].flat()) {
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
          value.image?.close?.();
        }
      }
      mat.dispose();
    }
  });
}

const directions: Record<string, string> = {
  KeyW: "forward",
  KeyS: "backward",
  KeyA: "left",
  KeyD: "right",
  ArrowUp: "forward",
  ArrowDown: "backward",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export function createMapRenderer(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const world = new THREE.Scene();
  const layers = {
    building: new THREE.Group(),
    pet: new THREE.Group(),
    effects: new THREE.Group(),
    exhibits: new THREE.Group(),
    furniture: new THREE.Group(),
    actors: new THREE.Group(),
    ceiling: new THREE.Group(),
  };
  const pedestal = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(1.14, 0.52, 1.14),
    new THREE.MeshStandardMaterial({ color: 0x34445c }),
  );
  base.position.y = 0.26;
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.03, 32),
    new THREE.MeshStandardMaterial({ color: 0x88dfdb }),
  );
  rim.position.y = 0.535;
  pedestal.add(base, rim);
  const sun = new THREE.DirectionalLight(0xffedd9, 2);
  sun.position.set(5, 12, 6);
  world.add(...Object.values(layers), new THREE.HemisphereLight(0xe3efff, 0xd4b9c6, 2), sun);

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const abort = new AbortController();
  const { signal } = abort;
  const cache = new Map<string, Promise<THREE.Group>>();
  async function load(name: string) {
    const url = import.meta.env.BASE_URL + "maps/" + name + ".glb?v=" + scene.revision;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(name + " " + response.status);
    const gltf = await loader.parseAsync(await response.arrayBuffer(), "");
    return gltf.scene;
  }
  const partitionShape = new THREE.BoxGeometry(1, 1, 1);
  const solid = new THREE.MeshStandardMaterial({ color: 0x818498 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x54bfd6,
    roughness: 0.2,
    transparent: true,
    opacity: 0.64,
  });
  let generation = 0;
  const effects: Array<{ model: string; frame: THREE.Group; x: number; y: number; z: number }> = [];
  async function show(
    level: Level,
    district: string,
    company: Company,
    edits?: readonly Furniture[],
    layout: Layout = initialLayout,
  ) {
    const current = ++generation;
    const parts = assemble(level, district, company, edits, layout);
    const models = await Promise.all(
      parts.map(({ model }) => {
        if (!cache.has(model))
          cache.set(
            model,
            load(model).catch((error: unknown) => {
              cache.delete(model);
              throw error;
            }),
          );
        return cache.get(model)!;
      }),
    );
    if (signal.aborted || current !== generation) return;
    for (const layer of Object.values(layers)) layer.clear();
    effects.length = 0;
    if (level !== "skyport") {
      const centers = roomCenters(layout, level);
      for (const wall of layout.walls) {
        const room = centers.find((r) => r.id === wall.room);
        if (!room) continue;
        const group = new THREE.Group();
        group.position.set(room.x + wall.x, 0, room.z + wall.z);
        group.rotation.y = -wallAngle(wall);
        const piece = (x: number, y: number, width: number, h: number, clear = false) => {
          const mesh = new THREE.Mesh(partitionShape, clear ? glass : solid);
          mesh.position.set(x, y + h / 2, 0);
          mesh.scale.set(width, h, 0.1);
          group.add(mesh);
        };
        const { length: l, height: h, kind } = wall;
        if (kind === "door") {
          const width = (l - 1) / 2;
          for (const side of [-1, 1]) piece((side * (l - width)) / 2, 0, width, h);
          piece(0, 2, 1, h - 2);
        } else if (kind === "window") {
          piece(0, 0, l, 0.85);
          piece(0, 0.85, l, h - 1, true);
          piece(0, h - 0.15, l, 0.15);
        } else piece(0, 0, l, h, kind !== "solid");
        layers.building.add(group);
      }
    }
    parts.forEach(({ model, x, y, z, yaw, scale, layer, id }, i) => {
      // Each actor occurs once. Keep its skeleton intact and share immutable mesh resources for props.
      const instance =
        scene.cast.includes(model) || scene.staff.includes(model) ? models[i] : models[i].clone();
      if (layer === "exhibits") {
        const stand = pedestal.clone();
        stand.position.set(x, 0, z);
        layers.exhibits.add(stand);
      }
      const frame = new THREE.Group();
      if (id) frame.name = id;
      frame.position.set(x, y, z);
      frame.rotation.y = yaw;
      frame.scale.setScalar(scale);
      frame.add(instance);
      layers[layer].add(frame);
      if (layer === "effects" || layer === "pet") effects.push({ model, frame, x, y, z });
    });
    render();
  }

  const orbit = new THREE.PerspectiveCamera(46, 1, 0.05, 240);
  const plan = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  plan.up.set(0, 0, -1);
  const eye = new THREE.PerspectiveCamera(72, 1, 0.035, 160);
  eye.rotation.order = "YXZ";
  let camera: THREE.Camera = orbit;
  let controls: OrbitControls | undefined;
  let area = framing({ level: "office", room: "" });
  let outside = false;
  let aspect = 1;
  const held = new Map<string, string>();
  let last = 0;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const scheduler = createRenderScheduler({
    onFrame() {
      if (camera === eye && held.size) {
        const now = performance.now();
        const dt = Math.min(0.08, (now - last) / 1000);
        last = now;
        const pressed = new Set(held.values());
        const dx = Number(pressed.has("right")) - Number(pressed.has("left"));
        const dz = Number(pressed.has("backward")) - Number(pressed.has("forward"));
        const step = new THREE.Vector3(dx, 0, dz).normalize().multiplyScalar(4 * dt);
        eye.position.add(step.applyAxisAngle(THREE.Object3D.DEFAULT_UP, eye.rotation.y));
        eye.position.x = THREE.MathUtils.clamp(eye.position.x, -area.limitX, area.limitX);
        eye.position.z = THREE.MathUtils.clamp(eye.position.z, -area.limitZ, area.limitZ);
      }
      const animate =
        layers.effects.visible && !document.hidden && !reduceMotion.matches && effects.length > 0;
      if (animate) {
        const t = performance.now() / 1000;
        effects.forEach(({ model, frame, x, y, z }, i) => {
          if (model === "petal") {
            const age = (i * 1.5 + t * 0.66) % 5;
            frame.position.set(x + age * 0.28, 4.72 - age * 0.66, z + 0.36 * Math.cos(age));
            frame.rotation.set(age * 2, age * 3, age);
          } else if (model === "star") {
            frame.position.y = y + 0.13 * Math.sin(3 * t);
            frame.rotation.set(0.16 * Math.sin(2 * t), 0.45 * Math.sin(t), t * 0.64);
          } else {
            frame.position.y = y + 0.08 * Math.sin(3 * t);
            frame.rotation.y = 0.25 * Math.cos(t);
          }
        });
      }
      renderer.render(world, camera);
      return held.size > 0 || animate;
    },
  });
  const render = () => scheduler.request(0);
  document.addEventListener("visibilitychange", render, { signal });
  reduceMotion.addEventListener("change", render, { signal });
  function move(key: string, direction?: string) {
    if (camera !== eye) return;
    if (!held.size) last = performance.now();
    if (direction) held.set(key, direction);
    else held.delete(key);
    render();
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        camera !== eye ||
        !directions[e.code] ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.target instanceof HTMLSelectElement
      )
        return;
      e.preventDefault();
      move(e.code, directions[e.code]);
    },
    { signal },
  );
  window.addEventListener("keyup", (e) => move(e.code), { signal });
  window.addEventListener("blur", () => held.clear(), { signal });
  let drag: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (camera !== eye || drag) return;
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      eye.rotation.y -= (e.clientX - drag.x) * 0.005;
      eye.rotation.x = THREE.MathUtils.clamp(
        eye.rotation.x - (e.clientY - drag.y) * 0.005,
        -1.5,
        1.5,
      );
      drag.x = e.clientX;
      drag.y = e.clientY;
      render();
    },
    { signal },
  );
  canvas.addEventListener(
    "lostpointercapture",
    () => {
      drag = undefined;
    },
    { signal },
  );

  function fit() {
    const { width, depth } = area;
    const span = Math.max(width / aspect, depth);
    if (camera === plan) {
      plan.left = -span * aspect * 0.54;
      plan.right = -plan.left;
      plan.top = span * 0.54;
      plan.bottom = -plan.top;
      plan.updateProjectionMatrix();
    } else if (camera === orbit && controls) {
      const distance = Math.max(width / (aspect * 0.8) + depth * 0.29, depth * 1.36);
      orbit.position
        .set(0.16, outside ? 0.54 : 1, 0.84)
        .normalize()
        .multiplyScalar(distance)
        .add(controls.target);
      controls.update();
    }
    render();
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    aspect = w / h;
    orbit.aspect = eye.aspect = aspect;
    orbit.updateProjectionMatrix();
    eye.updateProjectionMatrix();
    fit();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  function focus(route: MapRoute, view: View, layout: Layout = initialLayout) {
    controls?.dispose();
    controls = undefined;
    held.clear();
    drag = undefined;
    area = framing(route, layout);
    outside = route.level === "skyport";
    world.background = outside ? new THREE.Color(0x9d95c1) : null;
    const { x, z } = area;
    layers.ceiling.visible = view === "walk";
    if (view === "walk") {
      camera = eye;
      eye.position.set(x, 1.55, z + (outside ? 6 : route.room ? 3 : 4));
      eye.rotation.set(-0.12, 0, 0);
      canvas.style.touchAction = "none";
    } else {
      camera = view === "plan" ? plan : orbit;
      plan.zoom = 1;
      plan.position.set(x, 65, z);
      plan.lookAt(x, 0, z);
      controls = new OrbitControls(camera, canvas);
      controls.target.set(x, outside ? 1.3 : 0, z);
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.minDistance = 1;
      controls.maxDistance = 220;
      controls.minZoom = 0.5;
      controls.maxZoom = 25;
      if (camera === plan) {
        controls.enableRotate = false;
        controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        controls.touches.ONE = THREE.TOUCH.PAN;
      }
      controls.addEventListener("change", render);
      controls.update();
    }
    fit();
  }
  return {
    show,
    cameraControl(input: MapCameraInput) {
      const rad = THREE.MathUtils.degToRad,
        deg = THREE.MathUtils.radToDeg;
      const basic = ["reset", "retry", "x", "z"];
      if (camera === eye) {
        checkFields(input, [...basic, "y", "yaw", "pitch", "forward", "right"]);
        if (input.yaw !== undefined) eye.rotation.y = rad(input.yaw);
        if (input.pitch !== undefined) eye.rotation.x = rad(input.pitch);
        const p = eye.position;
        p.set(input.x ?? p.x, input.y ?? p.y, input.z ?? p.z);
        p.add(
          new THREE.Vector3(input.right ?? 0, 0, -(input.forward ?? 0)).applyAxisAngle(
            THREE.Object3D.DEFAULT_UP,
            eye.rotation.y,
          ),
        );
        p.x = THREE.MathUtils.clamp(p.x, -area.limitX, area.limitX);
        p.z = THREE.MathUtils.clamp(p.z, -area.limitZ, area.limitZ);
        render();
        return { position: p.toArray(), yaw: deg(eye.rotation.y), pitch: deg(eye.rotation.x) };
      }
      if (!controls) throw new Error("Camera unavailable");
      const target = controls.target;
      const offset = camera.position.clone().sub(target);
      if (camera === plan) {
        checkFields(input, [...basic, "zoom"]);
        plan.zoom = input.zoom ?? plan.zoom;
        plan.updateProjectionMatrix();
      } else {
        checkFields(input, [...basic, "yaw", "pitch", "y", "distance"]);
        if (input.pitch !== undefined && input.pitch < 2)
          throw new Error("Orbit pitch must be 2 to 85 degrees");
        const pose = new THREE.Spherical().setFromVector3(offset);
        if (input.yaw !== undefined) pose.theta = rad(input.yaw);
        if (input.pitch !== undefined) pose.phi = rad(90 - input.pitch);
        pose.radius = input.distance ?? pose.radius;
        offset.setFromSpherical(pose);
      }
      target.set(input.x ?? target.x, input.y ?? target.y, input.z ?? target.z);
      camera.position.copy(target).add(offset);
      controls.update();
      render();
      return {
        position: camera.position.toArray(),
        target: target.toArray(),
        zoom: camera === plan ? plan.zoom : undefined,
        yaw: deg(controls.getAzimuthalAngle()),
        pitch: 90 - deg(controls.getPolarAngle()),
        distance: controls.getDistance(),
      };
    },
    editing: { world, furniture: layers.furniture, camera: () => camera, render },
    focus,
    move,
    visibility(furniture: boolean, actors: boolean, pet: boolean, effectsEnabled: boolean) {
      layers.exhibits.visible = furniture;
      layers.pet.visible = pet;
      layers.effects.visible = effectsEnabled;
      layers.furniture.visible = furniture;
      layers.actors.visible = actors;
      render();
    },
    dispose() {
      abort.abort();
      observer.disconnect();
      scheduler.dispose();
      controls?.dispose();
      for (const model of cache.values()) void model.then(release, () => {});
      cache.clear();
      release(pedestal);
      partitionShape.dispose();
      glass.dispose();
      solid.dispose();
      renderer.dispose();
    },
  };
}
