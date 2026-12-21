import type { AssetEntry } from "@kaji-assets/catalog/types";
import { draftKey, storageKey, savedDraft } from "./drafts.ts";
type LocalFile = { entry: AssetEntry; blob: Blob };
type Revision = {
  key: string;
  id: string;
  time: number;
  file?: LocalFile;
  draft?: unknown;
  source: string;
};

async function transaction<T>(write: boolean, run: (tx: IDBTransaction) => IDBRequest<T>) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("kaji.assets", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("files", { keyPath: "entry.id" });
      req.result.createObjectStore("versions", { keyPath: "key" }).createIndex("asset", "id");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = database.transaction(["files", "versions"], write ? "readwrite" : "readonly");
      tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
      const req = run(tx);
      tx.oncomplete = () => resolve(req.result);
    });
  } finally {
    database.close();
  }
}
export function listLocal(): Promise<LocalFile[]> {
  return transaction(false, (t) => t.objectStore("files").getAll());
}
function revision(entry: AssetEntry, file?: LocalFile, draft?: unknown): Revision {
  return {
    key: crypto.randomUUID(),
    id: entry.id,
    time: Date.now(),
    file,
    draft,
    source: draftKey(entry),
  };
}
export function persist(files: LocalFile[]) {
  return transaction(true, (tx) => {
    const store = tx.objectStore("files");
    for (const file of files) {
      store.put(file);
      tx.objectStore("versions").put(revision(file.entry, file));
    }
    return store.count();
  });
}
export async function versions(entry: AssetEntry) {
  const items: Revision[] = await transaction(false, (tx) =>
    tx.objectStore("versions").index("asset").getAll(entry.id),
  );
  return items
    .sort((a, b) => b.time - a.time)
    .map(({ key, time, file, source }) => ({
      key,
      time,
      bytes: file?.entry.bytes,
      available: !!file || source === draftKey(entry),
    }));
}
export async function checkpoint(entry: AssetEntry) {
  const value = savedDraft(draftKey(entry));
  const file: LocalFile | undefined = await transaction(false, (t) =>
    t.objectStore("files").get(entry.id),
  );
  const item = revision(entry, file, value);
  await transaction(true, (t) => t.objectStore("versions").put(item));
  return { key: item.key };
}
export async function restore(entry: AssetEntry, key: string) {
  const item: Revision | undefined = await transaction(false, (t) =>
    t.objectStore("versions").get(key),
  );
  if (!item || item.id !== entry.id || (!item.file && item.source !== draftKey(entry)))
    throw new Error("Unknown or incompatible version");
  await checkpoint(entry);
  const id = storageKey(item.source);
  if (item.draft === undefined) localStorage.removeItem(id);
  else localStorage.setItem(id, JSON.stringify(item.draft));
  if (item.file) await transaction(true, (t) => t.objectStore("files").put(item.file));
  return item.file;
}
export async function blankFile(name: string, width = 1024, height = 1024) {
  if (!name.trim() || name.includes("/") || name.includes("\\")) throw new Error("Invalid name");
  const suffix = name.toLowerCase().split(".").pop();
  if (suffix === "glb") {
    const [{ Mesh, BoxGeometry, MeshStandardMaterial }, { GLTFExporter }] = await Promise.all([
      import("three"),
      import("three/examples/jsm/exporters/GLTFExporter.js"),
    ]);
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    mesh.name = name.slice(0, -4);
    try {
      const data = (await new GLTFExporter().parseAsync(mesh, { binary: true })) as ArrayBuffer;
      return new File([data], name);
    } finally {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  if (suffix === "png") {
    if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096))
      throw new Error("Invalid dimensions");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return new File(
      [
        await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject())),
        ),
      ],
      name,
    );
  }
  if (!["json", "yaml", "txt", "md"].includes(suffix ?? ""))
    throw new Error("Use .glb, .png, .json, .yaml, .txt or .md");
  return new File(
    [suffix === "json" ? "{}\n" : suffix === "yaml" ? "version: 1\n" : name + "\n"],
    name,
  );
}
