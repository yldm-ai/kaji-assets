import { MotionBar } from "./MotionBar.tsx";
import { MotionPlayer } from "./motion.ts";
import { checkFields, useWebTools, type ViewportInput } from "../webmcp.ts";
import { useMessages } from "../i18n.ts";
import type { AssetEntry } from "@kaji-assets/catalog/types";
import {
  Axis3d,
  Box,
  ChevronDown,
  Grid3x3,
  RotateCcw,
  RotateCw,
  Sparkles,
  Triangle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl, formatBytes, hasPreviewVariant, previewAssetUrl } from "../api.ts";
import { editableSurfaces, type ModelEdit, type Joint, type Surface } from "../editor/model.ts";
import { createRenderScheduler } from "../renderScheduler.ts";

type CameraPreset = "iso" | "front" | "back" | "left" | "right" | "top";
type BackdropMode = "dark" | "neutral" | "light";
type QualityMode = "preview" | "full";

interface LoadStatus {
  phase: "downloading" | "decoding";
  loaded: number;
  total: number;
}

const BACKDROPS: Record<BackdropMode, number> = {
  dark: 0x0b0c0e,
  neutral: 0x24262c,
  light: 0xe6e8ed,
};

const PRESET_DIRS: Record<CameraPreset, [number, number, number]> = {
  iso: [0.52, 0.32, 1],
  front: [0, 0.08, 1],
  back: [0, 0.08, -1],
  left: [-1, 0.08, 0],
  right: [1, 0.08, 0],
  top: [0, 1, 0.01],
};

// Keep a small in-memory LRU cache of fetched GLB buffers so flipping between models is instant.
const MAX_CACHE_ENTRIES = 6;
const MAX_CACHE_BYTES = 40 * 1024 * 1024;
const bufferCache = new Map<string, ArrayBuffer>();
let bufferCacheBytes = 0;

function getCachedBuffer(url: string): ArrayBuffer | undefined {
  const hit = bufferCache.get(url);
  if (!hit) return undefined;
  bufferCache.delete(url);
  bufferCache.set(url, hit);
  return hit;
}

function setCachedBuffer(url: string, data: ArrayBuffer): void {
  if (data.byteLength > MAX_CACHE_BYTES) return;
  const existing = bufferCache.get(url);
  if (existing) {
    bufferCacheBytes -= existing.byteLength;
    bufferCache.delete(url);
  }
  while (
    bufferCache.size >= MAX_CACHE_ENTRIES ||
    bufferCacheBytes + data.byteLength > MAX_CACHE_BYTES
  ) {
    const oldestKey = bufferCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = bufferCache.get(oldestKey);
    bufferCache.delete(oldestKey);
    if (oldest) bufferCacheBytes -= oldest.byteLength;
  }
  bufferCache.set(url, data);
  bufferCacheBytes += data.byteLength;
}

const sharedLoader = new GLTFLoader();
sharedLoader.setMeshoptDecoder(MeshoptDecoder);

async function fetchGlbBuffer(
  url: string,
  expectedBytes: number,
  signal: AbortSignal,
  reload: boolean,
  onProgress: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const cached = getCachedBuffer(url);
  if (cached) {
    return cached;
  }

  const response = await fetch(url, { signal, cache: reload ? "reload" : "default" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const headerLen = Number(response.headers.get("Content-Length") ?? "0");
  const total = headerLen > 0 ? headerLen : expectedBytes;

  if (!response.body) {
    return response.arrayBuffer();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, Math.max(total, loaded));
    }
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj instanceof THREE.SkinnedMesh) obj.skeleton.dispose();
    obj.geometry.dispose();
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (!mat) continue;
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
        }
      }
      mat.dispose();
    }
  });
}

function setWireframe(root: THREE.Object3D, enabled: boolean): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if ("wireframe" in mat) {
        (mat as THREE.MeshStandardMaterial).wireframe = enabled;
      }
    }
  });
}

function refineLoadedModel(root: THREE.Object3D, maxAnisotropy: number): void {
  const anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      // Showcase cast exports copy baseColor into emissive (emissiveFactor ~0.68), which
      // chibi.py strips for runtime; zeroing duplicate albedo-emissive prevents highlight blowout.
      if (
        mat.map &&
        mat.emissiveMap &&
        mat.map.source?.data &&
        mat.map.source.data === mat.emissiveMap.source?.data
      ) {
        mat.emissiveIntensity = 0;
        mat.needsUpdate = true;
      }
      for (const tex of [
        mat.map,
        mat.normalMap,
        mat.roughnessMap,
        mat.metalnessMap,
        mat.emissiveMap,
        mat.aoMap,
      ]) {
        if (tex) {
          tex.anisotropy = anisotropy;
          tex.needsUpdate = true;
        }
      }
    }
  });
}

interface CameraPose {
  offset: THREE.Vector3;
  pan: THREE.Vector3;
  view: CameraPreset | "custom";
}

export interface CameraLink {
  driver?: OrbitControls;
  pose?: CameraPose;
  listeners: Set<(pose: CameraPose) => void>;
}
interface GlbViewportProps {
  onGame?: () => void;
  edit?: ModelEdit;
  onSource?: (bytes: ArrayBuffer, surfaces: Surface[], nodes: Joint[]) => void;
  link?: CameraLink;
  asset: AssetEntry;
}

interface SceneHandle {
  pose: () => {
    azimuth: number;
    elevation: number;
    zoom: number;
    panX: number;
    panY: number;
    position: number[];
    target: number[];
    id?: string;
  };
  position: (input: ViewportInput) => void;
  connect: (link: CameraLink) => () => void;
  applyPreset: (preset: CameraPreset) => void;
  redraw: () => void;
  setModel: (root: THREE.Object3D, id: string) => void;
  clearModel: () => void;
  setWireframe: (enabled: boolean) => void;
  setGrid: (visible: boolean) => void;
  setAxes: (visible: boolean) => void;
  setAutoRotate: (enabled: boolean) => void;
  setBackdrop: (mode: BackdropMode) => void;
}

export function GlbViewport({ asset, link, edit, onSource, onGame }: GlbViewportProps) {
  const t = useMessages();
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SceneHandle | null>(null);
  const [attempt, retry] = useState(0);
  const reloadNext = useRef(false);
  const [contextVersion, recreateContext] = useState(0);
  const [view, setView] = useState<CameraPreset | "custom">("iso");
  const [wireframe, setWireframeState] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [backdrop, setBackdrop] = useState<BackdropMode>("neutral");
  const [quality, setQuality] = useState<QualityMode>("preview");
  const [status, setStatus] = useState<LoadStatus | null>(null);
  const [error, setError] = useState<{ kind: "webgl" } | { kind: "model"; detail: string } | null>(
    null,
  );

  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const showAxesRef = useRef(showAxes);
  showAxesRef.current = showAxes;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const backdropRef = useRef(backdrop);
  backdropRef.current = backdrop;

  const motion = useRef<MotionPlayer | null>(null);
  const [player, setPlayer] = useState<MotionPlayer | null>(null);
  const previous = useRef<{ id: string; state: ReturnType<MotionPlayer["state"]> } | undefined>(
    undefined,
  );
  const latestEdit = useRef(edit);
  latestEdit.current = edit;
  const applyEdit = useRef<((value: ModelEdit) => void) | null>(null);
  useEffect(() => {
    if (edit) applyEdit.current?.(edit);
  }, [edit]);
  const previewAvailable = !edit && hasPreviewVariant(asset);
  const effectiveQuality: QualityMode = previewAvailable ? quality : "full";
  const modelUrl = effectiveQuality === "preview" ? previewAssetUrl(asset) : assetUrl(asset);
  const expectedBytes =
    effectiveQuality === "preview" && typeof asset.previewBytes === "number"
      ? asset.previewBytes
      : asset.bytes;

  useWebTools(
    {
      animation: ({ id, ...input }) => {
        const current = motion.current;
        if (!current || current.id !== id)
          throw new Error("Open the model preview and wait for readiness");
        if (!Object.keys(input).length) return current.state();
        return current.change(input);
      },
      view_state: () => ({
        animation: motion.current?.state(),
        id: asset.id,
        ready: !status && !error && handleRef.current?.pose().id === asset.id,
        error: error?.kind,
        view,
        wireframe,
        grid: showGrid,
        axes: showAxes,
        turntable: autoRotate,
        backdrop,
        quality: effectiveQuality,
        previewAvailable,
        camera: handleRef.current?.pose(),
      }),
      viewport: (input) => {
        checkFields(input, [
          "id",
          "preset",
          "backdrop",
          "wireframe",
          "grid",
          "axes",
          "turntable",
          "quality",
          "azimuth",
          "elevation",
          "panX",
          "panY",
          "zoom",
          "reset",
          "retry",
        ]);
        const handle = handleRef.current;
        if (input.quality === "preview" && !previewAvailable) throw new Error("No preview variant");
        if (!input.retry && (!handle || status || error || handle.pose().id !== asset.id))
          throw new Error("Wait for the model or retry");
        if (input.retry) {
          reloadNext.current = true;
          retry((n) => n + 1);
        }
        if (input.preset || input.reset) handle?.applyPreset(input.preset ?? "iso");
        if (
          [input.azimuth, input.elevation, input.zoom, input.panX, input.panY].some(
            (v) => v !== undefined,
          )
        )
          handle?.position(input);
        if (input.grid !== undefined) setShowGrid(input.grid);
        if (input.axes !== undefined) setShowAxes(input.axes);
        if (input.wireframe !== undefined) setWireframeState(input.wireframe);
        if (input.backdrop) setBackdrop(input.backdrop);
        if (input.quality) setQuality(input.quality);
        if (input.turntable !== undefined) {
          if (input.turntable) setView("custom");
          setAutoRotate(input.turntable);
        }
        return { id: asset.id, camera: handle?.pose() };
      },
    },
    asset.id,
  );
  // Mount WebGLRenderer + RoomEnvironment PMREM once and reuse across all model switches.
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BACKDROPS[backdropRef.current]);

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.01,
      200,
    );
    camera.position.set(1.8, 1.2, 2.2);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      setError({ kind: "webgl" });
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.replaceChildren(renderer.domElement);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.68;

    const keyLight = new THREE.DirectionalLight(0xfff6ec, 1.25);
    keyLight.position.set(3.5, 6.5, 4.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.015;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8dcf8, 0.45);
    fillLight.position.set(-4.5, 3, 3.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xd8e8ff, 0.45);
    rimLight.position.set(-2.5, 4.5, -5);
    scene.add(rimLight);

    const hemiLight = new THREE.HemisphereLight(0xeef4ff, 0x1a1e28, 0.3);
    scene.add(hemiLight);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.ShadowMaterial({ opacity: 0.24 }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.001;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const grid = new THREE.GridHelper(8, 32, 0x707583, 0x525563);
    grid.material.transparent = true;
    grid.material.opacity = 0.34;
    grid.visible = showGridRef.current;
    scene.add(grid);

    // A uniform grid repeats every cell without a jumping centre line at loop boundaries.
    const cell = 0.25;
    const runway = new THREE.GridHelper(16, 16 / cell, 0x525563, 0x525563);
    runway.material.transparent = true;
    runway.material.opacity = 0.26;
    runway.visible = false;
    scene.add(runway);

    const axes = new THREE.AxesHelper(1.25);
    axes.visible = showAxesRef.current;
    scene.add(axes);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.autoRotate = autoRotateRef.current;
    controls.autoRotateSpeed = 1.6;

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    const targetCenter = new THREE.Vector3(0, 0.5, 0);
    let fitDistance = 2.4;
    let modelSize: THREE.Vector3 | undefined;
    let displayedId: string | undefined;
    const fitModel = (height: number) => {
      if (!modelSize) return;
      const { x, z } = modelSize;
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      // Reserve room for the toolbar and fit the horizontal diagonal on portrait screens.
      // Leave space for feet extending beyond the rest pose during a stride.
      const reserve = motion.current?.clips.some((clip) => clip.game) ? 176 : 140;
      const padding = Math.max(1, (0.78 * height) / Math.max(height - reserve, height * 0.5));
      const vertical = (modelSize.length() * 0.53 * padding) / Math.sin(halfFov);
      const horizontal =
        (Math.hypot(x, z) * 0.56) / (camera.aspect * Math.tan(halfFov)) + modelSize.length() / 2;
      fitDistance = Math.max(vertical, horizontal, 0.25);
      camera.near = Math.max(0.001, fitDistance / 500);
      camera.far = Math.max(100, fitDistance * 20);
      camera.updateProjectionMatrix();
    };

    const scheduler = createRenderScheduler({
      onFrame: () => {
        const animating = !document.hidden && motion.current?.tick(performance.now());
        const distance = motion.current?.travel();
        grid.visible = showGridRef.current && distance === undefined;
        runway.visible = showGridRef.current && distance !== undefined;
        runway.position.z = -((distance ?? 0) % cell);
        const moved = controls.update();
        renderer.render(scene, camera);
        return moved || !!animating;
      },
    });

    let pair: CameraLink | undefined;
    let orientation: CameraPose["view"] = "iso";

    // Express pan and distance relative to each model's framing, independent of world units.
    const publish = () => {
      if (!pair || pair.driver !== controls || !modelGroup.children.length) return;
      pair.pose = {
        offset: camera.position.clone().sub(controls.target).divideScalar(fitDistance),
        pan: controls.target.clone().sub(targetCenter).divideScalar(fitDistance),
        view: orientation,
      };
      for (const receive of pair.listeners) if (receive !== follow) receive(pair.pose);
    };

    const follow = (pose: CameraPose) => {
      if (!modelGroup.children.length) return;
      if (controls.autoRotate) {
        controls.autoRotate = false;
        setAutoRotate(false);
      }
      if (orientation !== pose.view) setView(pose.view);
      orientation = pose.view;
      controls.target.copy(targetCenter).addScaledVector(pose.pan, fitDistance);
      camera.position.copy(controls.target).addScaledVector(pose.offset, fitDistance);
      controls.update();
      scheduler.request(2);
    };

    const onControlStart = () => {
      if (pair) pair.driver = controls;
      orientation = "custom";
      setView("custom");
      scheduler.setInteracting(true);
    };
    const onControlEnd = () => {
      scheduler.setInteracting(false);
    };
    const onControlChange = () => {
      publish();
      scheduler.request(4);
    };
    const onVisibilityChange = () => {
      motion.current?.suspend();
      scheduler.setContinuous(autoRotateRef.current && !document.hidden);
      if (!document.hidden) {
        scheduler.request(2);
      }
    };

    controls.addEventListener("start", onControlStart);
    controls.addEventListener("end", onControlEnd);
    controls.addEventListener("change", onControlChange);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const applyPreset = (preset: CameraPreset) => {
      if (pair) pair.driver = controls;
      orientation = preset;
      setView(preset);
      const [dx, dy, dz] = PRESET_DIRS[preset];
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      camera.position.copy(targetCenter).addScaledVector(dir, fitDistance);
      controls.target.copy(targetCenter);
      controls.autoRotate = false;
      setAutoRotate(false);
      controls.update();
      publish();
      scheduler.request(4);
    };

    const clearModel = () => {
      if (modelGroup.children.length === 0) return;
      disposeObject(modelGroup);
      modelGroup.clear();
      scheduler.request(2);
    };

    const setModel = (root: THREE.Object3D, id: string) => {
      clearModel();

      refineLoadedModel(root, maxAnisotropy);
      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        // Keep the authored height & ground contact (y = 0) while centering horizontally on XZ.
        root.position.set(-center.x, -box.min.y, -center.z);
        targetCenter.set(0, size.y * 0.5, 0);
        modelSize = size;
        fitModel(container.clientHeight);

        // Fit directional shadow frustum tightly around the active model for crisp ground contact shadow.
        const radius = Math.max(size.length() * 0.5, 0.25);
        const extent = Math.max(radius * 1.6, 0.6);
        keyLight.shadow.camera.left = -extent;
        keyLight.shadow.camera.right = extent;
        keyLight.shadow.camera.top = extent;
        keyLight.shadow.camera.bottom = -extent;
        keyLight.shadow.camera.near = 0.2;
        keyLight.shadow.camera.far = extent * 12 + 8;
        keyLight.shadow.camera.updateProjectionMatrix();
        keyLight.position.set(extent * 1.8, extent * 3.2, extent * 2.2);
      }
      modelGroup.add(root);
      setWireframe(modelGroup, wireframeRef.current);
      // Switching between preview and source must preserve the inspected angle and zoom.
      if (displayedId !== id && pair?.pose) follow(pair.pose);
      else if (displayedId !== id) applyPreset("iso");
      else scheduler.request(2);
      displayedId = id;
    };

    handleRef.current = {
      pose: () => {
        const orbit = new THREE.Spherical().setFromVector3(
          camera.position.clone().sub(controls.target),
        );
        const pan = controls.target.clone().sub(targetCenter).divideScalar(fitDistance);
        return {
          id: displayedId,
          azimuth: THREE.MathUtils.radToDeg(orbit.theta),
          elevation: 90 - THREE.MathUtils.radToDeg(orbit.phi),
          zoom: fitDistance / orbit.radius,
          panX: pan.x,
          panY: pan.y,
          position: camera.position.toArray(),
          target: controls.target.toArray(),
        };
      },
      position: (input) => {
        const orbit = new THREE.Spherical().setFromVector3(
          camera.position.clone().sub(controls.target),
        );
        if (input.azimuth !== undefined) orbit.theta = THREE.MathUtils.degToRad(input.azimuth);
        if (input.elevation !== undefined)
          orbit.phi = THREE.MathUtils.degToRad(90 - input.elevation);
        if (input.zoom) orbit.radius = fitDistance / input.zoom;
        const pan = controls.target.clone().sub(targetCenter).divideScalar(fitDistance);
        if (input.panX !== undefined) pan.x = input.panX;
        if (input.panY !== undefined) pan.y = input.panY;
        if (pair) pair.driver = controls;
        follow({
          offset: new THREE.Vector3().setFromSpherical(orbit).divideScalar(fitDistance),
          pan,
          view: "custom",
        });
        publish();
      },
      redraw: () => scheduler.request(2),
      connect: (link) => {
        pair = link;
        link.listeners.add(follow);
        if (link.pose) follow(link.pose);
        else if (modelGroup.children.length) {
          link.driver = controls;
          publish();
        }
        return () => {
          link.listeners.delete(follow);
          if (link.driver === controls) link.driver = undefined;
          pair = undefined;
        };
      },
      applyPreset,
      setModel,
      clearModel,
      setWireframe: (enabled) => {
        setWireframe(modelGroup, enabled);
        scheduler.request(2);
      },
      setGrid: (visible) => {
        grid.visible = visible;
        scheduler.request(2);
      },
      setAxes: (visible) => {
        axes.visible = visible;
        scheduler.request(2);
      },
      setAutoRotate: (enabled) => {
        if (enabled) {
          orientation = "custom";
          if (pair) pair.driver = controls;
        }
        controls.autoRotate = enabled;
        scheduler.setContinuous(enabled && !document.hidden);
        scheduler.request(4);
      },
      setBackdrop: (mode) => {
        scene.background = new THREE.Color(BACKDROPS[mode]);
        scheduler.request(2);
      },
    };

    scheduler.setContinuous(autoRotateRef.current && !document.hidden);
    scheduler.request(4);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const previousDistance = fitDistance;
      camera.aspect = w / h;
      fitModel(h);
      camera.position
        .sub(controls.target)
        .multiplyScalar(fitDistance / previousDistance)
        .add(controls.target);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      scheduler.request(2);
    });
    resizeObserver.observe(container);

    return () => {
      handleRef.current = null;
      scheduler.dispose();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      controls.removeEventListener("change", onControlChange);
      resizeObserver.disconnect();
      controls.dispose();
      grid.dispose();
      runway.dispose();
      axes.dispose();
      disposeObject(modelGroup);
      shadowPlane.geometry.dispose();
      shadowPlane.material.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      container.replaceChildren();
    };
  }, [contextVersion]);

  useEffect(() => {
    if (link) return handleRef.current?.connect(link);
  }, [link, contextVersion]);

  // Load & parse only the selected model, aborting any previous download immediately.
  useEffect(() => {
    if (!handleRef.current) return;
    const controller = new AbortController();
    let cancelled = false;
    let releaseEdit: (() => void) | undefined;

    setError(null);
    setPlayer(null);
    handleRef.current?.clearModel();
    const cached = getCachedBuffer(modelUrl);
    setStatus(
      cached
        ? { phase: "decoding", loaded: cached.byteLength, total: cached.byteLength }
        : { phase: "downloading", loaded: 0, total: expectedBytes },
    );

    const run = async () => {
      try {
        const reload = reloadNext.current;
        reloadNext.current = false;
        const buffer = await fetchGlbBuffer(
          modelUrl,
          expectedBytes,
          controller.signal,
          reload,
          (loaded, total) => {
            if (cancelled) return;
            setStatus({ phase: "downloading", loaded, total });
          },
        );
        if (cancelled) return;
        setStatus({ phase: "decoding", loaded: buffer.byteLength, total: buffer.byteLength });

        const geometry = latestEdit.current?.geometry;
        const bytes = geometry
          ? await (await import("../editor/geometry.ts")).previewGeometry(buffer, geometry)
          : buffer;
        if (cancelled) return;
        const gltf = await sharedLoader.parseAsync(bytes, "");
        if (cancelled) {
          disposeObject(gltf.scene);
          return;
        }
        const value = latestEdit.current;
        if (value && onSource) {
          const frame = new THREE.Group();
          frame.add(gltf.scene);
          const materials = editableSurfaces(gltf, () => handleRef.current?.redraw());
          releaseEdit = materials.dispose;
          handleRef.current?.setModel(frame, asset.id);
          applyEdit.current = (next) => {
            gltf.scene.position.set(next.x, next.y, next.z);
            gltf.scene.rotation.y = next.yaw;
            gltf.scene.scale.setScalar(next.scale);
            materials.apply(next);
            handleRef.current?.redraw();
          };
          applyEdit.current(value);
          onSource(buffer, materials.surfaces, materials.nodes);
        } else {
          const frame = new THREE.Group();
          frame.add(gltf.scene);
          const next = new MotionPlayer(
            asset.id,
            gltf.scene,
            gltf.animations,
            () => handleRef.current?.redraw(),
            asset.contentHash,
          );
          motion.current = next;
          handleRef.current?.setModel(frame, asset.id);
          if (next.clips.length) {
            const saved = previous.current?.id === asset.id ? previous.current.state : undefined;
            if (saved?.clip && next.clips.some((c) => c.id === saved.clip)) {
              const duration = next.clips.find((c) => c.id === saved.clip)!.duration;
              next.change({ ...saved, time: Math.min(duration, saved.time), reset: saved.rest });
            } else if (
              !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
              (asset.category === "cast" || next.clips[0].game)
            ) {
              next.change({ playing: true });
            }
            setPlayer(next);
          }
        }
        if (!cached) setCachedBuffer(modelUrl, buffer);
        setStatus(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setStatus(null);
        if (bufferCache.has(modelUrl)) {
          bufferCacheBytes -= bufferCache.get(modelUrl)!.byteLength;
          bufferCache.delete(modelUrl);
        }
        setError({ kind: "model", detail: err instanceof Error ? err.message : "" });
      }
    };

    void run();

    return () => {
      cancelled = true;
      if (motion.current) {
        previous.current = { id: asset.id, state: motion.current.state() };
        motion.current.dispose();
        motion.current = null;
      }
      releaseEdit?.();
      applyEdit.current = null;
      controller.abort();
    };
  }, [modelUrl, expectedBytes, asset.id, attempt, contextVersion, onSource, edit?.geometry]);

  useEffect(() => {
    handleRef.current?.setWireframe(wireframe);
  }, [wireframe]);

  useEffect(() => {
    handleRef.current?.setGrid(showGrid);
  }, [showGrid]);

  useEffect(() => {
    handleRef.current?.setAxes(showAxes);
  }, [showAxes]);

  useEffect(() => {
    handleRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  useEffect(() => {
    handleRef.current?.setBackdrop(backdrop);
  }, [backdrop]);

  const pct =
    status && status.total > 0
      ? Math.min(100, Math.round((status.loaded / status.total) * 100))
      : null;

  return (
    <div className="motion-container relative flex h-full w-full flex-col bg-canvas">
      <div className="relative flex-1 min-h-0">
        <div ref={hostRef} className="h-full w-full" />

        <div className="viewport-top">
          <div className="camera">
            <label>
              <Box />
              <select
                aria-label={t.camera}
                value={autoRotate ? "custom" : view}
                onChange={(e) => {
                  setAutoRotate(false);
                  handleRef.current?.applyPreset(e.target.value as CameraPreset);
                }}
              >
                <option disabled value="custom">
                  {t.custom}
                </option>
                <option value="iso">{t.iso}</option>
                <option value="front">{t.front}</option>
                <option value="back">{t.back}</option>
                <option value="left">{t.left}</option>
                <option value="right">{t.right}</option>
                <option value="top">{t.top}</option>
              </select>
              <ChevronDown />
            </label>
            <button
              title={t.reset}
              onClick={() => {
                setAutoRotate(false);
                handleRef.current?.applyPreset("iso");
              }}
            >
              <RotateCcw />
            </button>
          </div>
          <div className="swatches">
            {(["dark", "neutral", "light"] as const).map((mode) => (
              <button
                key={mode}
                title={t[mode]}
                aria-pressed={backdrop === mode}
                onClick={() => setBackdrop(mode)}
              >
                <span
                  style={{ backgroundColor: "#" + BACKDROPS[mode].toString(16).padStart(6, "0") }}
                />
              </button>
            ))}
          </div>
        </div>
        {previewAvailable && (
          <button
            className="quality"
            onClick={() => setQuality(quality === "full" ? "preview" : "full")}
            title={
              quality === "preview"
                ? t.loadFull + " (" + formatBytes(asset.bytes) + ")"
                : t.loadFast + " (" + formatBytes(asset.previewBytes ?? asset.bytes) + ")"
            }
          >
            <Sparkles />
            {effectiveQuality === "preview" ? t.fast : t.full} · {formatBytes(expectedBytes)}
          </button>
        )}
        <div className="tools model-tools">
          <button
            title={t.wireframe}
            aria-pressed={wireframe}
            onClick={() => setWireframeState(!wireframe)}
          >
            <Triangle />
            {t.wire}
          </button>
          <button title={t.floor} aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>
            <Grid3x3 />
            {t.grid}
          </button>
          <button
            title={t.axisColors}
            aria-pressed={showAxes}
            onClick={() => setShowAxes(!showAxes)}
          >
            <Axis3d />
            {t.axes}
          </button>
          <i />
          <button
            title={t.turntable}
            aria-pressed={autoRotate}
            onClick={() => {
              setView("custom");
              setAutoRotate(!autoRotate);
            }}
          >
            <RotateCw />
            {t.spin}
          </button>
        </div>

        {/* Loading overlay */}
        {status && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/45 backdrop-blur-[2px]"
          >
            <div className="w-60 rounded-lg border border-hairline bg-surface-1 p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px]">
                <span className="truncate font-medium text-ink">{asset.name}</span>
                <span className="shrink-0 font-mono text-ink-subtle tabular-nums">
                  {status.phase === "decoding"
                    ? t.decoding
                    : pct !== null
                      ? `${pct}%`
                      : formatBytes(status.loaded)}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full bg-primary transition-[width] duration-150"
                  style={{ width: `${status.phase === "decoding" ? 100 : (pct ?? 15)}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono text-[10.5px] text-ink-tertiary tabular-nums">
                <span>{effectiveQuality === "preview" ? t.preview : t.source}</span>
                <span>
                  {formatBytes(status.loaded)} / {formatBytes(status.total)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Error overlay */}
        {error && (
          <div
            role="alert"
            className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
          >
            <div className="preview-error pointer-events-auto max-w-md rounded-lg border border-hairline-strong bg-surface-1">
              <div className="mb-1 font-medium text-ink">{t.modelFailed}</div>
              <small>{error.kind === "webgl" ? t.webgl : error.detail}</small>
              <button
                onClick={() => {
                  if (error.kind === "webgl") recreateContext((n) => n + 1);
                  else {
                    reloadNext.current = true;
                    retry((n) => n + 1);
                  }
                }}
              >
                {t.retry}
              </button>
            </div>
          </div>
        )}
      </div>
      {player && player.id === asset.id && !error && !status && (
        <MotionBar player={player} onGame={onGame} />
      )}
    </div>
  );
}
