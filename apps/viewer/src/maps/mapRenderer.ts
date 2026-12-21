import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRenderScheduler } from "../renderScheduler.ts";
import { assemble, framing, type Level, type MapRoute, type View } from "./mapScene.ts";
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
    furniture: new THREE.Group(),
    actors: new THREE.Group(),
    ceiling: new THREE.Group(),
  };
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
  let generation = 0;
  async function show(level: Level, district: string) {
    const current = ++generation;
    const parts = assemble(level, district);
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
    parts.forEach(({ x, y, z, yaw, scale, layer }, i) => {
      // Each actor occurs once. Keep its skeleton intact and share immutable mesh resources for props.
      const instance = layer === "actors" ? models[i] : models[i].clone();
      const frame = new THREE.Group();
      frame.position.set(x, y, z);
      frame.rotation.y = yaw;
      frame.scale.setScalar(scale);
      frame.add(instance);
      layers[layer].add(frame);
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
      renderer.render(world, camera);
      return held.size > 0;
    },
  });
  const render = () => scheduler.request(0);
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

  function focus(route: MapRoute, view: View) {
    controls?.dispose();
    controls = undefined;
    held.clear();
    drag = undefined;
    area = framing(route);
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
    focus,
    move,
    visibility(furniture: boolean, actors: boolean) {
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
      renderer.dispose();
    },
  };
}
