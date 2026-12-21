import { defineConfig } from "vite-plus";

const ignore = [
  "**/node_modules/**",
  "**/dist/**",
  "**/dist-pages/**",
  "build/**",
  "studio/**",
  "motion/**",
  "runtime/**",
  "DESIGN.md",
];

export default defineConfig({
  run: {
    cache: true,
  },
  test: {
    projects: ["apps/*", "packages/*"],
  },
  fmt: {
    ignorePatterns: ignore,
    printWidth: 100,
  },
  lint: {
    ignorePatterns: ignore,
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
});
