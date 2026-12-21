import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { registerWebMCP } from "./webmcp.ts";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root mount element");
}

const releaseTools = registerWebMCP();
if (releaseTools && import.meta.hot) import.meta.hot.dispose(releaseTools);

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (!import.meta.env.DEV && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  });
}
