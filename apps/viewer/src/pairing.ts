let transient: string | undefined;
export function studioCode() {
  if (import.meta.env.KAJI_STUDIO) return "local";
  if (transient !== undefined) return transient;
  try {
    return sessionStorage.getItem("kaji.studio") ?? "";
  } catch {
    return "";
  }
}
export function pairStudio(code: string) {
  transient = code;
  try {
    if (code) sessionStorage.setItem("kaji.studio", code);
    else sessionStorage.removeItem("kaji.studio");
  } catch {
    // Keep the session in memory if the browser blocks storage.
  }
}
