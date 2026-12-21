import { unzipSync, Zip, ZipPassThrough } from "fflate";
export const maxFileBytes = 64 * 1024 * 1024;
export const maxArchiveBytes = 512 * 1024 * 1024;
export function safePath(path: string) {
  return (
    path.length <= 320 &&
    !/[\\:]/.test(path) &&
    Array.from(path).every((c) => c.charCodeAt(0) >= 32) &&
    path
      .split("/")
      .every(
        (part) =>
          part.length > 0 && ![".", "..", "__proto__", "prototype", "constructor"].includes(part),
      )
  );
}
export function unpack(bytes: Uint8Array) {
  if (bytes.length > maxArchiveBytes) throw new Error("Archive too large");
  let total = 0;
  const names = new Set<string>();
  const entries = unzipSync(bytes, {
    filter: (f) => {
      if (f.name.endsWith("/") && !f.originalSize && !f.size) return false;
      if (!safePath(f.name) || names.has(f.name) || names.size >= 1000)
        throw new Error("Unsafe or duplicate archive path");
      if (f.originalSize > maxFileBytes || (total += f.originalSize) > maxArchiveBytes)
        throw new Error("Archive expands beyond limit");
      if (f.compression === 0 && f.size !== f.originalSize)
        throw new Error("Invalid stored file length");
      names.add(f.name);
      return true;
    },
  });
  if (!names.size || Object.keys(entries).length !== names.size)
    throw new Error("Empty or incomplete archive");
  return entries;
}

export async function pack(files: Map<string, () => Promise<Uint8Array>>, signal?: AbortSignal) {
  const chunks: BlobPart[] = [];
  let total = 0;
  const zip = new Zip((err, part) => {
    if (err) throw err;
    chunks.push(new Blob([part.slice()]));
  });
  for (const [path, read] of files) {
    if (!safePath(path)) throw new Error("Invalid path");
    signal?.throwIfAborted();
    const bytes = await read();
    if (bytes.length > maxFileBytes || (total += bytes.length) > maxArchiveBytes)
      throw new Error("Export size limit exceeded");
    const file = new ZipPassThrough(path);
    zip.add(file);
    file.push(bytes, true);
  }
  zip.end();
  if (!files.size) throw new Error("No files to export");
  return new Blob(chunks, { type: "application/zip" });
}
