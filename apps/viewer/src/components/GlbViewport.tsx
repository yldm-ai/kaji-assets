import type { AssetEntry } from "@kaji-assets/catalog/types";
import { Axis3d, Grid3x3, RotateCcw, RotateCw, Sparkles, SunMedium, Triangle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl, formatBytes, hasPreviewVariant, previewAssetUrl } from "../api.ts";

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
  neutral: { hex: 0x3b404c, label: "Neutral" },
  light: { hex: 0xe6e8ed, label: "Light" },
};

const PRESET_DIRS: Record<CameraPreset, [number, number, number]> = {
  iso: [0.65, 0.45, 0.9],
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
  setModel: (root: THREE.Object3D) => void;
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

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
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

    const grid = new THREE.GridHelper(6, 24, 0x4b5563, 0x2a2f3a);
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

    // On-demand render loop: runs continuously only while interacting, damping, or auto-rotating.
    let rafId = 0;
    let interacting = false;
    let settleFrames = 0;

    const renderFrame = () => {
      rafId = 0;
      const moved = controls.update();
      renderer.render(scene, camera);
      if (interacting || controls.autoRotate || moved) {
        settleFrames = 8;
        rafId = requestAnimationFrame(renderFrame);
      } else if (settleFrames > 0) {
        settleFrames -= 1;
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const requestRender = (frames = 2) => {
      settleFrames = Math.max(settleFrames, frames);
      if (!rafId) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onControlStart = () => {
      interacting = true;
      requestRender(8);
    };
    const onControlEnd = () => {
      interacting = false;
      requestRender(12);
    };
    const onControlChange = () => {
      requestRender(4);
    };

    controls.addEventListener("start", onControlStart);
    controls.addEventListener("end", onControlEnd);
    controls.addEventListener("change", onControlChange);

    const applyPreset = (preset: CameraPreset) => {
      const [dx, dy, dz] = PRESET_DIRS[preset];
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      camera.position.copy(targetCenter).addScaledVector(dir, fitDistance);
      controls.target.copy(targetCenter);
      controls.update();
      requestRender(4);
    };

    const clearModel = () => {
      if (modelGroup.children.length === 0) return;
      disposeObject(modelGroup);
      modelGroup.clear();
      requestRender(2);
    };

    const setModel = (root: THREE.Object3D) => {
      disposeObject(modelGroup);
      modelGroup.clear();

      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        // Keep the authored height & ground contact (y = 0) while centering horizontally on XZ.
        root.position.set(-center.x, -box.min.y, -center.z);
        targetCenter.set(0, size.y * 0.5, 0);
        const radius = Math.max(size.length() * 0.5, 0.25);
        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        fitDistance = (radius / Math.sin(fovRad / 2)) * 1.15;
        camera.near = Math.max(0.005, fitDistance / 200);
        camera.far = Math.max(100, fitDistance * 20);
        camera.updateProjectionMatrix();
      }
      modelGroup.add(root);
      setWireframe(modelGroup, wireframeRef.current);
      applyPreset("iso");
    };

    handleRef.current = {
      applyPreset,
      setModel,
      clearModel,
      setWireframe: (enabled) => {
        setWireframe(modelGroup, enabled);
        requestRender(2);
      },
      setGrid: (visible) => {
        grid.visible = visible;
        requestRender(2);
      },
      setAxes: (visible) => {
        axes.visible = visible;
        requestRender(2);
      },
      setAutoRotate: (enabled) => {
        controls.autoRotate = enabled;
        requestRender(4);
      },
      setBackdrop: (mode) => {
        scene.background = new THREE.Color(BACKDROPS[mode].hex);
        requestRender(2);
      },
    };

    requestRender(4);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender(2);
    });
    resizeObserver.observe(container);

    return () => {
      handleRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      controls.removeEventListener("change", onControlChange);
      resizeObserver.disconnect();
      controls.dispose();
      disposeObject(modelGroup);
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      container.replaceChildren();
    };
  }, []);

  // Load & parse only the selected model, aborting any previous download immediately.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    setError(null);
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
        handleRef.current?.setModel(gltf.scene);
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
  }, [modelUrl, expectedBytes]);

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

  const cycleBackdrop = () => {
    setBackdrop((prev) => (prev === "neutral" ? "dark" : prev === "dark" ? "light" : "neutral"));
  };

  const pct =
    status && status.total > 0
      ? Math.min(100, Math.round((status.loaded / status.total) * 100))
      : null;

  return (
    <div className="relative flex h-full w-full flex-col bg-canvas">
      <div ref={hostRef} className="h-full w-full" />

      {/* Camera presets */}
      <div className="pointer-events-auto absolute top-3 left-3 flex items-center gap-1 rounded-lg border border-hairline bg-surface-1/90 p-1 backdrop-blur-md">
        {(["iso", "front", "back", "left", "right", "top"] as const).map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => handleRef.current?.applyPreset(preset)}
            className="rounded-md px-2 py-1 text-[11px] font-medium capitalize text-ink-muted transition-colors hover:bg-surface-3 hover:text-ink"
          >
            {preset}
          </button>
        ))}
        <div className="mx-0.5 h-3.5 w-px bg-hairline" />
        <button
          type="button"
          onClick={() => handleRef.current?.applyPreset("iso")}
          title="Reset camera"
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-surface-3 hover:text-ink"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Viewport toggles */}
      <div className="pointer-events-auto absolute top-3 right-3 flex items-center gap-1 rounded-lg border border-hairline bg-surface-1/90 p-1 backdrop-blur-md">
        {previewAvailable && (
          <>
            <button
              type="button"
              onClick={() => setQuality((q) => (q === "preview" ? "full" : "preview"))}
              title={
                effectiveQuality === "preview"
                  ? `Fast WebP preview (${formatBytes(asset.previewBytes ?? asset.bytes)}). Click for full ${formatBytes(asset.bytes)} source.`
                  : `Full source (${formatBytes(asset.bytes)}). Click for fast preview (${formatBytes(asset.previewBytes ?? asset.bytes)}).`
              }
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                effectiveQuality === "full"
                  ? "bg-primary text-white"
                  : "text-ink-muted hover:bg-surface-3 hover:text-ink"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {effectiveQuality === "preview"
                  ? `Fast (${formatBytes(asset.previewBytes ?? asset.bytes)})`
                  : `Full (${formatBytes(asset.bytes)})`}
              </span>
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-hairline" />
          </>
        )}
        <button
          type="button"
          onClick={() => setWireframeState((v) => !v)}
          title="Wireframe"
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            wireframe ? "bg-primary text-white" : "text-ink-muted hover:bg-surface-3 hover:text-ink"
          }`}
        >
          <Triangle className="h-3.5 w-3.5" />
          <span>Wire</span>
        </button>
        <button
          type="button"
          onClick={() => setShowGrid((v) => !v)}
          title="Floor grid"
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            showGrid ? "bg-surface-3 text-ink" : "text-ink-subtle hover:bg-surface-3 hover:text-ink"
          }`}
        >
          <Grid3x3 className="h-3.5 w-3.5" />
          <span>Grid</span>
        </button>
        <button
          type="button"
          onClick={() => setShowAxes((v) => !v)}
          title="RGB axes (+X red, +Y green, +Z blue)"
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            showAxes ? "bg-surface-3 text-ink" : "text-ink-subtle hover:bg-surface-3 hover:text-ink"
          }`}
        >
          <Axis3d className="h-3.5 w-3.5" />
          <span>Axes</span>
        </button>
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          title="Turntable spin"
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            autoRotate
              ? "bg-primary text-white"
              : "text-ink-subtle hover:bg-surface-3 hover:text-ink"
          }`}
        >
          <RotateCw className="h-3.5 w-3.5" />
          <span>Spin</span>
        </button>
        <button
          type="button"
          onClick={cycleBackdrop}
          title="Cycle backdrop"
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:bg-surface-3 hover:text-ink"
        >
          <SunMedium className="h-3.5 w-3.5" />
          <span>{BACKDROPS[backdrop].label}</span>
        </button>
      </div>

      {/* Loading overlay */}
      {status && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/45 backdrop-blur-[2px]">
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
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-md rounded-lg border border-hairline-strong bg-surface-1 p-4 text-[12.5px] text-ink-muted">
            <div className="mb-1 font-medium text-ink">Failed to load model</div>
            <div className="font-mono text-[11.5px] text-ink-subtle">{error}</div>
          </div>
        </div>
      )}

      {/* Bottom coordinate legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-hairline bg-surface-1/85 px-2.5 py-1 font-mono text-[10.5px] text-ink-subtle backdrop-blur-md">
        Drag orbit · Scroll zoom · Right-drag pan · +Z front · Y=0 floor
      </div>
    </div>
  );
}
