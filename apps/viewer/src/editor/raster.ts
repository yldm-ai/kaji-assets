import type { AssetEntry } from "@kaji-assets/catalog/types";
import { assetUrl } from "../api.ts";

export type Stroke = { action: "brush" | "erase"; points: number[]; color: string; size: number };
export type RasterOp =
  | Stroke
  | { action: "crop" | "resize"; x: number; y: number; width: number; height: number };
export function dimensions(width: number, height: number) {
  return (
    [width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 8192) &&
    width * height <= 33554432
  );
}
export function validRaster(ops: RasterOp[]) {
  return (
    Array.isArray(ops) &&
    ops.length <= 2000 &&
    ops.every(
      (o) =>
        o &&
        ("points" in o
          ? ["brush", "erase"].includes(o.action) &&
            /^#[0-9a-f]{6}$/i.test(o.color) &&
            Number.isFinite(o.size) &&
            o.size >= 1 &&
            o.size <= 512 &&
            Array.isArray(o.points) &&
            o.points.length >= 2 &&
            o.points.length <= 40000 &&
            o.points.length % 2 === 0 &&
            o.points.every((n) => Number.isFinite(n) && n >= 0 && n <= 8192)
          : ["resize", "crop"].includes(o.action) &&
            dimensions(o.width, o.height) &&
            [o.x, o.y].every((n) => Number.isInteger(n) && n >= 0)),
    )
  );
}
export function stroke(canvas: HTMLCanvasElement, o: Stroke) {
  const ctx = canvas.getContext("2d")!;
  ctx.save();
  ctx.globalCompositeOperation = o.action === "erase" ? "destination-out" : "source-over";
  ctx.strokeStyle = ctx.fillStyle = o.color;
  ctx.lineWidth = o.size;
  ctx.lineCap = ctx.lineJoin = "round";
  const [x, y] = o.points;
  ctx.beginPath();
  if (o.points.length === 2) {
    ctx.arc(x, y, o.size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(x, y);
    for (let i = 2; i < o.points.length; i += 2) ctx.lineTo(o.points[i], o.points[i + 1]);
    ctx.stroke();
  }
  ctx.restore();
}
export function paint(
  image: HTMLImageElement,
  ops: RasterOp[],
  canvas = document.createElement("canvas"),
) {
  if (!validRaster(ops) || !dimensions(image.naturalWidth, image.naturalHeight))
    throw new Error("Invalid image size or operation");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  for (const op of ops) {
    if ("points" in op) {
      stroke(canvas, op);
      continue;
    }
    const { width, height, x, y } = op;
    if (op.action === "crop" && (x + width > canvas.width || y + height > canvas.height))
      throw new Error("Crop outside image");
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    const temp = copy.getContext("2d")!;
    temp.imageSmoothingQuality = "high";
    if (op.action === "crop") temp.drawImage(canvas, x, y, width, height, 0, 0, width, height);
    else temp.drawImage(canvas, 0, 0, width, height);
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(copy, 0, 0);
  }
  return canvas;
}
export async function loadImage(asset: AssetEntry) {
  const image = new Image();
  image.src = assetUrl(asset);
  await image.decode();
  return image;
}
export function encodeRaster(asset: AssetEntry, canvas: HTMLCanvasElement) {
  const suffix = asset.relativePath.split(".").pop()!.toLowerCase();
  const mime = suffix === "webp" ? "image/webp" : suffix === "png" ? "image/png" : "image/jpeg";
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob?.type === mime ? resolve(blob) : reject(new Error("Encoding failed"))),
      mime,
      0.95,
    ),
  );
}
