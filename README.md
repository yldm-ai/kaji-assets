# Kaji Assets

Source artwork, 3D meshes, reproducible Studio build scripts, and local asset browser for [Kaji](https://github.com/yldm-ai/kaji).

Building and running Kaji does **not** require cloning this repository—the main repository ships prebuilt runtime models and illustrations under `apps/kaji/internal/ui/`. This repository is used to inspect source assets, verify source integrity, or rebuild and update Studio artwork.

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

Opens at `http://127.0.0.1:4173`. Streams `.glb` and 2D artwork on demand directly from `studio/`, `motion/`, and (after running `pnpm assets:rebuild`) `build/studio/models/` so source meshes and built runtime outputs can be inspected side by side.

### Workspace Checks & Tests

```sh
pnpm check          # Format, lint, and type-check all workspace packages
pnpm test           # Run unit tests (@kaji-assets/catalog)
pnpm build          # Production build of apps/viewer
pnpm build:pages    # Static GitHub Pages bundle (apps/viewer/dist-pages)
pnpm sources:verify # Verify all 34 source files against studio/sources.json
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

### Sync into `yldm-ai/kaji`

Run from the root of the main [`yldm-ai/kaji`](https://github.com/yldm-ai/kaji) repository:

```sh
# Verify pinned revision inputs only
python3 assets/studio/rebuild.py --sources-only

# Rebuild pinned revision and compare against apps/kaji/internal/ui/
python3 assets/studio/rebuild.py

# Rebuild and overwrite apps/kaji/internal/ui/ with updated outputs
python3 assets/studio/rebuild.py --write
```

Set `KAJI_ASSETS` to a local clone containing the pinned commit to avoid fetching over the network:

```sh
KAJI_ASSETS=../kaji-assets python3 assets/studio/rebuild.py --write
```

Note that `assets/studio/rebuild.py` always checks out the exact `REVISION` commit in an isolated temporary directory—uncommitted changes in `KAJI_ASSETS` are never executed.

## Updating Assets

1. Add, replace, or remove files under `studio/cast/`, `studio/props/`, `studio/models/`, or `motion/art/`.
2. Update `studio/sources.json` with the exact `bytes` and `sha256` values for every changed or added source file (unregistered `.glb` files fail verification).
3. Run `make check && pnpm test && make rebuild` and inspect updated models in `make dev`.
4. Commit and open a pull request on `yldm-ai/kaji-assets`.
5. In `yldm-ai/kaji`, update `REVISION` in `assets/studio/rebuild.py` to the new commit SHA and run `KAJI_ASSETS=../kaji-assets python3 assets/studio/rebuild.py --write`.

## License

Code, build scripts, and viewer packages are licensed under the MIT License. Source artwork, 3D meshes, and brand marks are All Rights Reserved. See [LICENSE](./LICENSE) for details.
