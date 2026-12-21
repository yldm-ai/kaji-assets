import type { AssetEntry } from "@kaji-assets/catalog/types";
import scene from "./maps/scene.json";
export const officeDraft = "office." + scene.officeRevision;
export const layoutDraft = "layout." + scene.revision + "." + scene.officeRevision;
export const storageKey = (id: string) => "kaji.editor.1." + id;
export const draftKey = (asset: AssetEntry) =>
  asset.id + "." + (asset.contentHash ?? asset.modifiedAt);
export function savedDraft(id: string) {
  const raw = localStorage.getItem(storageKey(id));
  return raw === null ? undefined : (JSON.parse(raw) as unknown);
}

export function restoreDraft<T>(id: string, initial: T, valid: (value: T) => boolean): T {
  try {
    const saved = savedDraft(id) as T | undefined;
    if (saved !== undefined && valid(saved)) return saved;
  } catch {
    // Storage access can be denied, or a draft may predate the current schema.
  }
  return initial;
}
