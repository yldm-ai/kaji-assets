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
