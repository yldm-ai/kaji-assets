# Kaji Assets

Source artwork, 3D meshes, reproducible Studio build scripts, and local asset browser for [Kaji](https://github.com/yldm-ai/kaji).

Kaji imports the versioned Go module `github.com/yldm-ai/kaji-assets/runtime`. Go downloads the prebuilt assets at build time and embeds them in the application. Running Kaji requires no asset checkout or network access for these files.

## Monorepo Layout

| Path                       | Contents                                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/viewer/`             | `@kaji-assets/viewer` — Local Three.js + React 19 + Tailwind CSS v4 + Vite+ Web browser for inspecting 3D `.glb` meshes (camera presets, wireframe, floor grid, axes, turntable spin, backdrop switch, material/node/bounds inspector) and 2D artwork. |
| `packages/catalog/`        | `@kaji-assets/catalog` — Shared TypeScript library for zero-copy GLB binary JSON chunk parsing, asset directory scanning (`studio/`, `motion/`, optional `build/`), and `sources.json` manifest verification.                                          |
| `motion/art/`              | 11 portrait and gallery illustrations (`ceo`, `ken`, `luna`, `maker`, `mira`, `pilot`, `scout`, three guide portraits, and `harbor.jpg`), copied directly into Kaji's runtime UI.                                                                      |
| `studio/cast/`             | 7 high-resolution character source meshes (`01-Tide.glb` – `07-Coral.glb`) mapped to `mira`, `scout`, `luna`, `maker`, `pilot`, `ceo`, and `ken`.                                                                                                      |
| `studio/props/`            | 14 PBR AI-generated prop meshes (`*-ai.glb`) for Studio rooms and exhibits.                                                                                                                                                                            |
| `studio/models/`           | Blender and Kiln build pipeline (`chibi.py`, `cast.py`, `cast_mesh.py`, `rig.py`, `rig/*.py`, `build.py`, `props_ai.py`, `props/*.cad.yaml`, `props/build_props.sh`, `props/build_*.py`, `blossom.png`, and `props/yldm-horizontal-reverse.svg`).      |
| `studio/office.scene.yaml` | Studio office scene definition exported directly into runtime assets.                                                                                                                                                                                  |
| `studio/sources.json`      | Manifest (`version: 1`) pinning tested tool versions and exact byte sizes + SHA-256 digests for all 34 source inputs (7 cast meshes, 14 props, 13 artwork/texture files).                                                                              |
| `runtime/`                 | Go module with the finished scenes, models, layouts, wordmark and artwork used by Kaji.                                                                                                                                                                |
| `studio/SPEC.md`           | Production specification for Kaji Studio characters (A-Pose, 13-joint `CAST_JOINTS` & VRM 1.0 mapping, parted face/BlendShapes, material channels) and props (`*-ai.glb` and `*.cad.yaml` PBR contracts, budgets, Kiln QA workflow).                   |
| `studio/audit_spec.py`     | Fast zero-dependency GLB auditor validating `studio/cast/` and `studio/props/` against `studio/SPEC.md` (budgets, PBR maps, duplicate emissive blowout, grounding, rig/face readiness).                                                                |
| `studio/rebuild.py`        | Standalone input verifier and clean-room runtime asset builder.                                                                                                                                                                                        |

## Requirements

- **Web asset viewer (`apps/viewer`)**: Node.js `>=24.11` and `pnpm`
- **Source verification only (`--sources-only`)**: Python 3
- **Full asset rebuild**:
  - Python 3, Git, and a POSIX shell
  - **Blender** (tested with `5.2.0`; auto-detected via `PATH` or `/Applications/Blender.app/Contents/MacOS/Blender`)
  - **Kiln** (tested with commit `e8f2a060bb6aa46696cba4f467916b2585ba4ba4`, available as `kiln` in `PATH`)

Exact tested versions are recorded in `studio/sources.json`.

## Usage

### Launch the Web GLB & Asset Browser

Online viewer (auto-deployed from `main` via GitHub Pages): <https://kaji.yldm.ai/models/> (direct Pages origin: <https://yldm-ai.github.io/kaji-assets/>)

Run locally:

```sh
pnpm install
pnpm dev
```

Opens at `http://127.0.0.1:4173`. Switch between Sources and Runtime to inspect the source assets and the files embedded by Kaji. Runtime includes models, illustrations, the wordmark, floor layouts and the scene document. Compare a source mesh with its runtime counterpart, or open Maps to explore the office and Skyport. Local rebuilds under `build/studio/models/` remain available in the Build category.

### Editing and transfer

Use Edit on a GLB to adjust its transform, materials, base color texture or node rotations. A duration creates a rest–pose–rest clip. Edit on Maps opens furniture, room, partition and Skyport tools. Game-controlled placements stay locked. Drafts use browser storage scoped to the asset revision. Use Asset transfer to load embedded GLBs, images, documents or ZIPs into the current tab and download selected originals or saved edits. Include map edits to bundle furniture and layout files. Reloading drops imported files. Export before leaving the page.

On browsers with WebMCP enabled, start with `kaji_status` for the available tools, then `kaji_search`, `kaji_open_asset` or `kaji_open_map`. Use `edit: true` for editing and check readiness before sending changes. Use `kaji_draft` for the ID required by undo, export and scene import. `kaji_import_assets` takes raw base64. `kaji_export_batch` downloads a ZIP. The browser has no repository credentials.

### Workspace Checks & Tests

```sh
pnpm check          # Format, lint, and type-check all workspace packages
pnpm test           # Run unit tests (@kaji-assets/catalog)
pnpm build          # Production build of apps/viewer
pnpm build:pages    # Static GitHub Pages bundle (apps/viewer/dist-pages)
pnpm sources:verify # Verify all 34 source files against studio/sources.json
pnpm studio:audit   # Audit studio/cast and studio/props GLBs against studio/SPEC.md
pnpm studio:test    # Run Python unit tests for bone mapping and spec auditor
```

`Makefile` provides matching shortcuts (`make dev`, `make build`, `make check`, `make test`, `make verify`, `make rebuild`).

### Build runtime assets locally

```sh
# Output to ./build/
python3 studio/rebuild.py

# Or specify a separate output directory
python3 studio/rebuild.py --output /tmp/kaji-studio-out
```

The builder stages sources into a temporary directory, runs Blender and Kiln from scratch without reading previous outputs, and exports the final `.glb`, `.layout.json`, `office.scene.yaml`, illustrations, and brand SVG.

### Use local runtime changes in Kaji

From the Kaji workspace root, run `go work use ./kaji-assets/runtime` with this checkout at `./kaji-assets`. Keep the workspace override local. Run `go work edit -dropuse=./kaji-assets/runtime` to return to the pinned module.

## Updating Assets

For Viewer exports, run `pnpm studio:apply /path/to/kaji-assets.zip` to inspect the proposed files and hashes. Add `--write --rebuild` on a clean feature branch to apply validated edits, refresh the source manifest, rebuild the runtime and map previews, and run the checks below. Blender, Kiln, yq v4 and Go are required for rebuilding. A single file can target an existing catalog path using `--replace=studio/props/award-ai.glb`. Runtime GLB and raster image replacements live in `studio/overrides/` and take precedence over generated files. Review these overrides when changing the corresponding sources. Derived documents and new unregistered paths cannot be overwritten through the importer.

To make the same changes manually, follow these steps.

1. Edit the source assets and update `studio/sources.json` for changed source files.
2. Run `python3 studio/rebuild.py --output runtime` to refresh the embedded files. Review removed outputs separately and run `cd runtime && GOWORK=off go test ./...`.
3. From `apps/viewer`, run `node scripts/export-maps.mjs` with yq v4 installed to refresh map previews from the same runtime files.
4. Run `pnpm check`, `pnpm test` and `pnpm build:pages`, then review and merge the changes.
5. Run `pnpm studio:release runtime/vX.Y.Z` from the clean merged commit to verify the main deployment, runtime tests and tag availability. Add `--push` to publish the tag. In Kaji, update the runtime requirement in `apps/kaji/go.mod` and the source revision in `assets/studio/rebuild.py` together.

## License

Code, build scripts, and viewer packages are licensed under the MIT License. Source artwork, 3D meshes, and brand marks are All Rights Reserved. See [LICENSE](./LICENSE) for details.
