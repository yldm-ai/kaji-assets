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
import { createRenderScheduler } from "../renderScheduler.ts";

type CameraPreset = "iso" | "front" | "back" | "left" | "right" | "top";
type BackdropMode = "dark" | "neutral" | "light";
type QualityMode = "preview" | "full";

interface LoadStatus {
  phase: "downloading" | "decoding";
  loaded: number;
  total: number;
}

const BACKDROPS: Record<BackdropMode, { hex: number; label: string }> = {
  dark: { hex: 0x0b0c0e, label: "Dark" },
  neutral: { hex: 0x24262c, label: "Neutral" },
  light: { hex: 0xe6e8ed, label: "Light" },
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
  onProgress: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const cached = getCachedBuffer(url);
  if (cached) {
    return cached;
  }

  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading model`);
  }

  const headerLen = Number(response.headers.get("Content-Length") ?? "0");
  const total = headerLen > 0 ? headerLen : expectedBytes;

  if (!response.body) {
    const buf = await response.arrayBuffer();
    setCachedBuffer(url, buf);
    return buf;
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
  const buffer = merged.buffer;
  setCachedBuffer(url, buffer);
  return buffer;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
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

interface GlbViewportProps {
  asset: AssetEntry;
}

interface SceneHandle {
  applyPreset: (preset: CameraPreset) => void;
  setModel: (root: THREE.Object3D, id: string) => void;
  clearModel: () => void;
  setWireframe: (enabled: boolean) => void;
  setGrid: (visible: boolean) => void;
  setAxes: (visible: boolean) => void;
  setAutoRotate: (enabled: boolean) => void;
  setBackdrop: (mode: BackdropMode) => void;
}

export function GlbViewport({ asset }: GlbViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SceneHandle | null>(null);
  const [view, setView] = useState<CameraPreset | "custom">("iso");
  const [wireframe, setWireframeState] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [backdrop, setBackdrop] = useState<BackdropMode>("neutral");
  const [quality, setQuality] = useState<QualityMode>("preview");
  const [status, setStatus] = useState<LoadStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const previewAvailable = hasPreviewVariant(asset);
  const effectiveQuality: QualityMode = previewAvailable ? quality : "full";
  const modelUrl = effectiveQuality === "preview" ? previewAssetUrl(asset) : assetUrl(asset);
  const expectedBytes =
    effectiveQuality === "preview" && typeof asset.previewBytes === "number"
      ? asset.previewBytes
      : asset.bytes;

  // Mount WebGLRenderer + RoomEnvironment PMREM once and reuse across all model switches.
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BACKDROPS[backdropRef.current].hex);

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
      setError("WebGL is unavailable. You can still browse and download the original file.");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.88;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.75;

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.45);
    keyLight.position.set(4, 7, 5);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8dcf8, 0.55);
    fillLight.position.set(-5, 3, -4);
    scene.add(fillLight);

    const hemiLight = new THREE.HemisphereLight(0xeef4ff, 0x1a1e28, 0.35);
    scene.add(hemiLight);

    const grid = new THREE.GridHelper(8, 32, 0x707583, 0x525563);
    grid.material.transparent = true;
    grid.material.opacity = 0.34;
    grid.visible = showGridRef.current;
    scene.add(grid);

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
      const padding = Math.max(1, (0.78 * height) / Math.max(height - 140, height * 0.5));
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
        const moved = controls.update();
        renderer.render(scene, camera);
        return moved;
      },
    });

    const onControlStart = () => {
      setView("custom");
      scheduler.setInteracting(true);
    };
    const onControlEnd = () => {
      scheduler.setInteracting(false);
    };
    const onControlChange = () => {
      scheduler.request(4);
    };
    const onVisibilityChange = () => {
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
      setView(preset);
      const [dx, dy, dz] = PRESET_DIRS[preset];
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      camera.position.copy(targetCenter).addScaledVector(dir, fitDistance);
      controls.target.copy(targetCenter);
      controls.update();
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

      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        // Keep the authored height & ground contact (y = 0) while centering horizontally on XZ.
        root.position.set(-center.x, -box.min.y, -center.z);
        targetCenter.set(0, size.y * 0.5, 0);
        modelSize = size;
        fitModel(container.clientHeight);
      }
      modelGroup.add(root);
      setWireframe(modelGroup, wireframeRef.current);
      // Switching between preview and source must preserve the inspected angle and zoom.
      if (displayedId !== id) applyPreset("iso");
      else scheduler.request(2);
      displayedId = id;
    };

    handleRef.current = {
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
        controls.autoRotate = enabled;
        scheduler.setContinuous(enabled && !document.hidden);
        scheduler.request(4);
      },
      setBackdrop: (mode) => {
        scene.background = new THREE.Color(BACKDROPS[mode].hex);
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
      axes.dispose();
      disposeObject(modelGroup);
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      container.replaceChildren();
    };
  }, []);

  // Load & parse only the selected model, aborting any previous download immediately.
  useEffect(() => {
    if (!handleRef.current) return;
    const controller = new AbortController();
    let cancelled = false;

    setError(null);
    handleRef.current?.clearModel();
    const cached = getCachedBuffer(modelUrl);
    setStatus(
      cached
        ? { phase: "decoding", loaded: cached.byteLength, total: cached.byteLength }
        : { phase: "downloading", loaded: 0, total: expectedBytes },
    );

    const run = async () => {
      try {
        const buffer = await fetchGlbBuffer(
          modelUrl,
          expectedBytes,
          controller.signal,
          (loaded, total) => {
            if (cancelled) return;
            setStatus({ phase: "downloading", loaded, total });
          },
        );
        if (cancelled) return;
        setStatus({ phase: "decoding", loaded: buffer.byteLength, total: buffer.byteLength });

        const gltf = await sharedLoader.parseAsync(buffer, "");
        if (cancelled) {
          disposeObject(gltf.scene);
          return;
        }
        handleRef.current?.setModel(gltf.scene, asset.id);
        setStatus(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setStatus(null);
        setError(err instanceof Error ? err.message : "Failed to load GLB");
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [modelUrl, expectedBytes, asset.id]);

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
    <div className="relative flex h-full w-full flex-col bg-canvas">
      <div ref={hostRef} className="h-full w-full" />

      <div className="viewport-top">
        <div className="camera">
          <label>
            <Box />
            <select
              aria-label="Camera view"
              value={autoRotate ? "custom" : view}
              onChange={(e) => {
                setAutoRotate(false);
                handleRef.current?.applyPreset(e.target.value as CameraPreset);
              }}
            >
              <option disabled value="custom">
                Custom
              </option>
              <option value="iso">Isometric</option>
              <option value="front">Front</option>
              <option value="back">Back</option>
              <option value="left">Left</option>
              <option value="right">Right</option>
              <option value="top">Top</option>
            </select>
            <ChevronDown />
          </label>
          <button
            title="Reset camera"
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
              title={BACKDROPS[mode].label + " backdrop"}
              aria-pressed={backdrop === mode}
              onClick={() => setBackdrop(mode)}
            >
              <span
                style={{ backgroundColor: "#" + BACKDROPS[mode].hex.toString(16).padStart(6, "0") }}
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
              ? "Load full source (" + formatBytes(asset.bytes) + ")"
              : "Load fast preview (" + formatBytes(asset.previewBytes ?? asset.bytes) + ")"
          }
        >
          <Sparkles />
          {effectiveQuality === "preview" ? "Fast" : "Full"} · {formatBytes(expectedBytes)}
        </button>
      )}
      <div className="tools model-tools">
        <button
          title="Wireframe"
          aria-pressed={wireframe}
          onClick={() => setWireframeState(!wireframe)}
        >
          <Triangle />
          Wire
        </button>
        <button title="Floor grid" aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>
          <Grid3x3 />
          Grid
        </button>
        <button
          title="RGB axes (+X red, +Y green, +Z blue)"
          aria-pressed={showAxes}
          onClick={() => setShowAxes(!showAxes)}
        >
          <Axis3d />
          Axes
        </button>
        <i />
        <button
          title="Turntable spin"
          aria-pressed={autoRotate}
          onClick={() => {
            setView("custom");
            setAutoRotate(!autoRotate);
          }}
        >
          <RotateCw />
          Spin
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
                  ? "Decoding..."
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
              <span>{effectiveQuality === "preview" ? "WebP preview" : "Full source"}</span>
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
          <div className="max-w-md rounded-lg border border-hairline-strong bg-surface-1 p-4 text-[12.5px] text-ink-muted">
            <div className="mb-1 font-medium text-ink">Failed to load model</div>
            <div className="font-mono text-[11.5px] text-ink-subtle">{error}</div>
          </div>
        </div>
      )}
    </div>
  );
}
