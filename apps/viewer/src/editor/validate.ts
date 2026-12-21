import { parseDocument } from "yaml";

type Problem = "invalid" | "invalidYaml" | "invalidScene" | "invalidFile";
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validateText(name: string, text: string): Problem | undefined {
  if (!text.trim()) return "invalidFile";
  if (name.toLowerCase().endsWith(".json")) {
    try {
      JSON.parse(text);
    } catch {
      return "invalid";
    }
    return;
  }
  if (!/\.ya?ml$/i.test(name)) return;
  let value: unknown;
  try {
    const doc = parseDocument(text, { strict: true, uniqueKeys: true });
    if (doc.errors.length || doc.warnings.length) return "invalidYaml";
    value = doc.toJS({ maxAliasCount: 32 });
  } catch {
    return "invalidYaml";
  }
  if (!/\.(cad|scene)\.yaml$/i.test(name)) return;
  if (!record(value) || !Number.isInteger(value.version)) return "invalidScene";
  if (name.toLowerCase().endsWith(".cad.yaml")) {
    if (
      !Array.isArray(value.parts) ||
      !value.parts.length ||
      !record(value.materials) ||
      !value.parts.every(record)
    )
      return "invalidScene";
  }
  if (name.toLowerCase().endsWith(".scene.yaml")) {
    const ids = new Set<string>();
    const valid = (obj: unknown, depth = 0): boolean => {
      if (!record(obj) || depth > 64 || typeof obj.id !== "string" || !obj.id || ids.has(obj.id))
        return false;
      ids.add(obj.id);
      for (const key of ["x", "y", "posZ", "rotX", "rotY", "rotZ", "scaleX", "scaleY", "scaleZ"])
        if (key in obj && !Number.isFinite(obj[key])) return false;
      if (
        "model" in obj &&
        (typeof obj.model !== "string" || !/^models\/[\w.-]+\.glb$/.test(obj.model))
      )
        return false;
      return (
        obj.children == null ||
        (Array.isArray(obj.children) && obj.children.every((c) => valid(c, depth + 1)))
      );
    };
    if (
      !Array.isArray(value.layers) ||
      !value.layers.length ||
      !value.layers.every(
        (l) =>
          record(l) &&
          typeof l.name === "string" &&
          Array.isArray(l.objects) &&
          l.objects.every((o) => valid(o)),
      )
    )
      return "invalidScene";
  }
}
