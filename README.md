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

### Character playback

The viewer opens on the runtime CEO walking. Runtime actors and the seven registered source characters start with Walk unless reduced motion is enabled. Choose Idle for the standing pose. Use the playback bar to select a clip, pause, scrub, change speed, toggle looping or return to the rest pose. Both views offer idle, walk, run, jump, sit down, seated, stand up, typing, wave, present and drink. The source view also keeps the embedded Idle clip. Choose Runtime model to open the corresponding game asset. The camera stays centred on the actor. During calibrated Walk and Run clips the ground grid tracks each footfall. Imported GLBs use their embedded clips. Comparisons have independent players. Playback leaves the original file and editor drafts untouched.

Source previews use temporary skeletons for the paths and hashes in `studio/preview-rigs.json`. Walk and Run also use calibrated preview rigs for the registered Ken, Ken staff and CEO runtime meshes. Switching away restores the shipped bindings. Downloads retain their original animation data. After calibrating a replacement sculpt in `studio/models/chibi.py`, regenerate the preview profiles with `blender -b --factory-startup --python-exit-code 1 -P studio/models/chibi.py -- --preview-rigs studio/preview-rigs.json`.

Call `kaji_animation` with an open preview's asset ID to list clips. Pass a returned `clip` ID with `playing: true` to play it. Set `time` in seconds, `loop`, `speed` (0.25–2) or `reset: true` to restore the rest pose.

The bundled samples in `studio/actions.json` come from Kaji's Studio pose functions. Run `python3 studio/export_actions.py /path/to/kaji` to resample after changing game poses. The exporter uses a temporary Go test overlay and requires a working Kaji build environment. The viewer itself needs no game checkout.

### Editing and transfer

Edit a GLB to adjust transforms, materials, textures, individual vertices, UVs and skin weights. Bind a two-bone rig to an unskinned mesh or use existing bones. Add rotation keys on named animation tracks, scrub the timeline, play the clip and export a GLB. Raster tools support drawing, erasing, cropping and resizing. SVG is preview-only. On office maps, select and move furniture, drag out walls, add doors and windows, and create named floor variants for the five game floors. Room positions vary by floor, while partitions and furniture are shared. Game-controlled placements stay locked.

Asset transfer creates new models, images and documents, imports files or ZIPs, and exports selected originals or saved edits. Include map edits to bundle furniture and layout files. Local imports and version snapshots persist in IndexedDB for the same browser and origin. Drafts are scoped to the asset revision. Keep an exported copy before clearing browser storage.

On browsers with WebMCP enabled, start with `kaji_status` for the available tools, then `kaji_search`, `kaji_open_asset` or `kaji_open_map`. Use `edit: true` for editing and check readiness before sending changes. Use `kaji_draft` for the ID required by undo, export and scene import. `kaji_import_assets` takes raw base64. `kaji_export_batch` downloads a ZIP. Use `kaji_mesh`, `kaji_edit_mesh`, `kaji_timeline`, `kaji_edit_image`, `kaji_floor` and `kaji_furniture_selection` for authoring. Use `kaji_versions` for checkpoints and `kaji_sync` to check, save or publish with a paired server.

### Save to a checkout and preview live

Run `pnpm studio:serve` in this checkout. Open `http://127.0.0.1:5269` or pair the hosted viewer at `https://kaji.yldm.ai/models/` using the terminal session code under Asset transfer → Kaji Studio. Check the proposed paths first. Save writes validated files to a clean feature branch without committing or pushing. Commit or move those changes before saving again. The browser has no repository credentials.

Launch Kaji with `KAJI_LIVE_ASSETS=/absolute/path/to/kaji-assets/build/live` in its environment. Publish prepares a local revision and switches `CURRENT` when ready. The Studio view reloads the scene after validating the new revision. Choose an existing game target for a new file. Include all desired edits in each publish, as revisions start from the checkout. Runtime-only previews copy the existing runtime. Source or layout changes require the rebuild tools below. Old revision directories remain available for rollback. Without the environment variable Kaji uses its embedded assets. This workflow does not release a runtime module.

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

For Viewer exports, run `pnpm studio:apply /path/to/kaji-assets.zip` to inspect the proposed files and hashes. Add `--write --rebuild` on a clean feature branch to apply validated edits, refresh the source manifest, rebuild the runtime and map previews, and run the checks below. Blender, Kiln, yq v4 and Go are required for rebuilding. A single file can target an existing catalog path using `--replace=studio/props/award-ai.glb`. Runtime GLB and raster image replacements live in `studio/overrides/` and take precedence over generated files. Review these overrides when changing the corresponding sources. New, single-level filenames from imports are stored in `studio/library/files/`. Derived documents and arbitrary paths cannot be overwritten. Use `--live` to publish a local preview without writing to the source tree.

To make the same changes manually, follow these steps.

1. Edit the source assets and update `studio/sources.json` for changed source files.
2. Run `python3 studio/rebuild.py --output runtime` to refresh the embedded files. Review removed outputs separately and run `cd runtime && GOWORK=off go test ./...`.
3. From `apps/viewer`, run `node scripts/export-maps.mjs` with yq v4 installed to refresh map previews from the same runtime files.
4. Run `pnpm check`, `pnpm test` and `pnpm build:pages`, then review and merge the changes.
5. Run `pnpm studio:release runtime/vX.Y.Z` from the clean merged commit to verify the main deployment, runtime tests and tag availability. Add `--push` to publish the tag. In Kaji, update the runtime requirement in `apps/kaji/go.mod` and the source revision in `assets/studio/rebuild.py` together.

## License

Code, build scripts, and viewer packages are licensed under the MIT License. Source artwork, 3D meshes, and brand marks are All Rights Reserved. See [LICENSE](./LICENSE) for details.
