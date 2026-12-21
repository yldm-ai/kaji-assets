# Kaji Studio Asset & Character Production Specification

This specification defines the authoritative geometry, rigging, material, UV, and budget contracts for all 3D assets in `yldm-ai/kaji-assets` consumed by [`yldm-ai/kaji`](https://github.com/yldm-ai/kaji) Studio (`apps/kaji/internal/ui/studio/`).

Every asset under `studio/cast/` and `studio/props/` is validated against these rules by `pnpm studio:audit` (`python3 studio/audit_spec.py`), `kiln check -pbr-ranges`, and the clean-room rebuild (`python3 studio/rebuild.py`).

---

## 1. Coordinate System, Units & Grounding

| Rule | Standard |
| --- | --- |
| Format | Binary glTF 2.0 (`.glb`) |
| Units | Metres (`1 unit = 1 m`) |
| Coordinate Frame | Right-handed glTF: `+Y` up, `+Z` front (character/prop faces `+Z`), `+X` character's left |
| Grounding | Lowest vertex rests on `Y = 0` (`|minY| <= 0.01 m`; runtime cast soles sit at `SOLE = 0.004 m`) |
| Horizontal Centering | Centered on `X = 0`, `Z = 0` unless an explicit `props_ai.py` origin rule (`front` / `foot`) applies |
| Transforms | Baked identity transforms on root/mesh nodes (no unapplied scale or negative determinant) |

---

## 2. Character Production Standard (`studio/cast/`)

### 2.1 Why Standard A-Pose Parted Characters Are Required

The initial 7 showcase meshes (`01-Tide.glb` – `07-Coral.glb`) were generated as single fused sculptures (`~120k` tris, single `baseColorTexture`, duplicate `emissiveTexture`, posed arms holding fused props). That workflow creates five production defects:

1. Fused hair, hands, clothes, and props cannot articulate cleanly during walk/sit/type cycles (`chibi.py` had to restrict arm swing to keep hands near fused props).
2. Painted facial features on a shared UV atlas lose texel density and cannot blink or animate expressions.
3. Missing `normalTexture` / `metallicRoughnessTexture` gives every surface the same porcelain sheen.
4. Showcase `emissiveTexture == baseColorTexture` (`emissiveFactor: 0.68`) doubles diffuse brightness and blows out faces/hair in PBR viewers.
5. Non-standard poses (`04-Nova`, `05-Eclipse`, `07-Coral`) cause asymmetric skinning distortion.

All **new or rebuilt characters** must follow the **Standard Rigged A-Pose Parted Character** contract below. `studio/models/chibi.py` supports both standard pre-rigged/multi-part A-Pose GLBs and the legacy single-mesh showcase sculptures during migration.

### 2.2 Role Scale & Pivot Reference

Runtime heights (`TOP`, `SOLE`) and shoulder widths (`SHOULDER`) are defined by `studio/models/rig/<role>.py` and matched by `kaji`'s camera framing (`officeplan.go`) and seating (`pose_test.go`):

| Role | Current Source File | Runtime Height (`TOP`) | Sole (`SOLE`) | Shoulder `|X|` | Profile |
| --- | --- | --- | --- | --- | --- |
| `ceo` | `06-Moon.glb` | `1.900 m` | `0.004 m` | `0.208 m` | Broad |
| `mira` | `01-Tide.glb` | `1.889 m` | `0.004 m` | `0.166 m` | Slender |
| `scout` | `02-Marigold.glb` | `1.907 m` | `0.004 m` | `0.166 m` | Slender |
| `luna` | `03-Frost.glb` | `1.8885 m` | `0.004 m` | `0.166 m` | Slender |
| `maker` | `04-Nova.glb` | `1.926 m` | `0.004 m` | `0.208 m` | Broad |
| `pilot` | `05-Eclipse.glb` | `1.9249 m` | `0.004 m` | `0.166 m` | Slender |
| `ken` | `07-Coral.glb` | `1.941 m` | `0.004 m` | `0.208 m` | Broad |

> Note: Source showcase files may be authored at normalized `1.0 m` or runtime `~1.9 m`; `chibi.py` rescales to `(TOP - SOLE)` with soles planted at `SOLE`.

### 2.3 Canonical A-Pose & Mesh Separation

- **Rest Pose**: Neutral symmetrical **A-Pose**:
  - Arms lowered `35°–45°` from horizontal, clear of the torso and skirt so shoulders and armpits never fuse.
  - Hands empty and relaxed with separated fingers (thumb + 4 fingers). Any character prop (wand, book, axe, badge) must be a **separate detached asset**, never welded into the hands or chest.
  - Legs straight, hip-width apart, feet flat on `Y = 0` facing `+Z`.
- **Required Part / Material Separation**:
  1. `face` — Dedicated mesh or material slot for the face (eyes, brows, mouth, cheeks). Must allocate **≥ 25% of its texture atlas** (or its own dedicated 1024–2048 px texture). Exported with `KHR_materials_unlit` by `rig.py`/`chibi.py` (verified by `kaji`'s `TestSkyportCast`).
  2. `costume` — Main body, outfit, shoes, and upper hair (cel-shaded with outline on hero models, cel-shaded without outline on `*_staff` models).
  3. `lining` (or `cape`) — Lower flowing skirt/cloak inner layers marked `doubleSided: true` so seated camera angles never clip through single-sided cloth (verified by `kaji`'s `TestSkyportCast`).
  4. `hair` (optional separate mesh/slot during authoring) — Layered hair locks or hair cards cleanly separated from shoulders and cheeks so `head` and `mantle` rotations do not tear the face.
  5. `accessories` (optional metallic trims/pins) — May include `normalTexture` + `metallicRoughnessTexture` (ORM).
- **Facial Expressions (BlendShapes / Morph Targets)**:
  - Standard characters should include VRM 1.0 facial morph targets on the `face` primitive: at minimum `blink`, `blinkLeft`, `blinkRight`, `aa`, `ih`, `ou`, `ee`, `oh`, `happy`, `angry`, `sad`, `relaxed`, `surprised`.

### 2.4 Runtime 13-Joint Skeleton (`CAST_JOINTS`) & VRM 1.0 Mapping

`kaji`'s `pose.go` and `world_test.go` require **exact** 13 joint names, rooted at `coat`, with identity rest rotations (`[0, 0, 0, 1]`) and unit scales (`[1, 1, 1]`) at each pivot:

```text
coat (root)
├── head
├── mantle          # back hair / cape sway
├── armL ── cuffL   # left upper arm -> left forearm & hand
├── armR ── cuffR   # right upper arm -> right forearm & hand
├── legL ── bootL   # left thigh -> left shin & foot
├── legR ── bootR   # right thigh -> right shin & foot
├── sashL           # left coat-tail / ribbon
└── sashR           # right coat-tail / ribbon
```

Artists and `kiln character` pipelines author on standard **VRM 1.0 Humanoid** skeletons (or directly on `CAST_JOINTS`). When `chibi.py` imports a pre-rigged character, it deterministically folds VRM 1.0 / Mixamo humanoid weights into `CAST_JOINTS` using this canonical mapping (implemented in `chibi.py:VRM_TO_KAJI_BONES`):

| Kaji Joint | Mapped VRM 1.0 / Humanoid Bones |
| --- | --- |
| `coat` | `Hips`, `Spine`, `Chest`, `UpperChest`, `Neck` (lower blend) |
| `head` | `Head`, `Neck`, `Jaw`, `LeftEye`, `RightEye`, head/front hair bones |
| `mantle` | Back hair spring chains (`HairBack*`, `Cape*`, `Mantle*`, `Tail*`) |
| `armL` | `LeftShoulder`, `LeftUpperArm` |
| `cuffL` | `LeftLowerArm`, `LeftHand`, `LeftThumb*`, `LeftIndex*`, `LeftMiddle*`, `LeftRing*`, `LeftLittle*` |
| `armR` | `RightShoulder`, `RightUpperArm` |
| `cuffR` | `RightLowerArm`, `RightHand`, `RightThumb*`, `RightIndex*`, `RightMiddle*`, `RightRing*`, `RightLittle*` |
| `legL` | `LeftUpperLeg` |
| `bootL` | `LeftLowerLeg`, `LeftFoot`, `LeftToes` |
| `legR` | `RightUpperLeg` |
| `bootR` | `RightLowerLeg`, `RightFoot`, `RightToes` |
| `sashL` | Left skirt / ribbon chains (`SkirtL*`, `SashL*`) |
| `sashR` | Right skirt / ribbon chains (`SkirtR*`, `SashR*`) |

> Note on handedness in `studio/models/rig/*.py`: `armL`/`legL` pivots sit at `-X` and `armR`/`legR` at `+X` in `rig/<role>.py` (viewer-left / viewer-right convention inherited from `cast.py`). `chibi.py` maps vertex positions consistently with `JOINTS` pivots so left/right limbs never cross-bind.

### 2.5 Character Material & Texture Rules

- **No Duplicate Albedo-Emissive**: Never copy `baseColorTexture` into `emissiveTexture` with a non-zero `emissiveFactor`. Use `emissiveTexture` exclusively for genuinely glowing elements (LEDs, magic runes). Verified by `kiln check -pbr-ranges` (`pbr-duplicate-emissive`) and `studio/audit_spec.py`.
- **No Unhandled Extensions**: Avoid `KHR_materials_specular` (dropped by Kiln export). Bake specular response into `metallicRoughnessTexture` (ORM: `R=AO, G=Roughness, B=Metallic`).
- **Max Skin Influences**: `<= 4` joints per vertex, normalized weight sum `1.0 ± 0.001` (verified by `kiln rigcheck -strict`).

---

## 3. Prop Production Standard (`studio/props/` & `*.cad.yaml`)

### 3.1 Art Direction Continuity

All Studio furniture and exhibits share a cohesive **Art Nouveau / Warm Studio** look:
- Soft stylized hand-painted shading paired with subtle brushed brass filigree/corner trims, warm walnut/oak wood, slate navy metal, cream enamel, and jewel-tone fabrics (jade teal, rose velvet, saffron gold).
- Avoid mixing stark raw CAD blocks or hyper-photorealistic PBR scans into the stylized furniture set unless textured to match the studio palette.

### 3.2 Technical Contract for `studio/props/*-ai.glb`

- **Mesh Structure**: Single welded mesh object (`props_ai.py` welds UV seam duplicates at `1e-6`), watertight where possible, grounded at `Y = 0`, facing `+Z`.
- **Required PBR Maps**: Every prop material must provide all three maps:
  1. `baseColorTexture` (sRGB)
  2. `normalTexture` (glTF `+Y` tangent-space normal map, valid `TANGENT` attribute on mesh)
  3. `metallicRoughnessTexture` (linear packed ORM: `R=AO, G=Roughness, B=Metallic`)
- **Runtime Node Contracts** (enforced by `kaji`'s `detail_test.go` and `objects_test.go`):
  - Every normal-mapped prop built by `props_ai.py` exports a `fittings` node.
  - `prop_monitor*` exports `screen` (and `strip` on desk monitors).
  - `prop_arcade` exports `screen` and `lamp` (marquee).
  - `prop_kiosk` exports `screen`.
  - `prop_camera` exports `lamp` (ring light).
  - `beanbag-ai.glb` keeps saturated jade-teal fabric distinct from brass piping so `props_ai.py:tinted()` cleanly generates `prop_beanbag_gold` and `prop_beanbag_rose`.

### 3.3 Technical Contract for Kiln CAD Props (`studio/models/props/*.cad.yaml`)

- Use Kiln's declarative `materials.<name>.texture` procedural PBR presets (`wood`, `brushed-metal`, `painted-metal`, `leather`, `fabric`, `stone`, etc.) wherever flat untextured surfaces would look plastic at close range.
- Maintain valid UVs (`-unwrap-uv`) and tangent frames on all textured CAD outputs.

---

## 4. Asset Budgets

| Asset Class | Target Triangles | Max Triangles | Max Texture Edge | Max Materials / Draw Calls |
| --- | --- | --- | --- | --- |
| Source Cast (`studio/cast/*.glb`) | `30k–60k` | `125k` (legacy max) | `4096 px` | `<= 6` |
| Runtime Hero Cast (`ceo.glb`, etc.) | `25k–45k` | `125k` | `4096 px` | `<= 6` |
| Runtime Staff Pool (`*_staff.glb`) | `15k–40k` | `44k` (enforced by `chibi.py`) | `2048 px` | `<= 6` |
| Source Props (`studio/props/*-ai.glb`) | `4k–32k` | `50k` | `2048–4096 px` | `1` (source) |
| Runtime Props (`prop_*.glb`) | `4k–35k` | `50k` | `3072 px` albedo / `2048 px` maps | `<= 5` |
| Static Viewer Previews (`build:pages`) | Meshopt compressed | Same as source | `2048 px` cast / `1536 px` props (WebP) | Same as source |

---

## 5. Authoring & Verification Workflow

### 5.1 Producing a New Standard Character with Kiln

```sh
# 1. Generate or assemble from concept turnarounds (A-Pose, parted face/body/hair)
kiln character <role>.character.yaml

# 2. Score facial fidelity, iris sharpness, blink cleanliness, and VRM presets
kiln score out/<role>/export/<role>.glb -concept out/<role>/views/front.png -vrm out/<role>/export/<role>.vrm

# 3. Validate glTF, PBR ranges, and skin weights
kiln check -pbr-ranges -require-uv -require-grounded out/<role>/export/<role>.glb
kiln rigcheck -humanoid -strict out/<role>/export/<role>.glb

# 4. Render 6-view turnaround for visual inspection
kiln views out/<role>/export/<role>.glb -o review/<role>-views.png
```

### 5.2 Integrating into `kaji-assets`

1. Place the verified `.glb` in `studio/cast/` or `studio/props/` and update exact `bytes` + `sha256` in `studio/sources.json`.
2. Run the automated spec audit and manifest checks:
   ```sh
   pnpm sources:verify
   pnpm studio:audit
   ```
3. Run a full clean-room rebuild and visually inspect runtime outputs with `kiln views` and `pnpm dev`:
   ```sh
   python3 studio/rebuild.py --output /tmp/kaji-studio-verify
   ```
4. Commit and open a PR on `yldm-ai/kaji-assets`, then sync `REVISION` in `yldm-ai/kaji/assets/studio/rebuild.py` after merge.
