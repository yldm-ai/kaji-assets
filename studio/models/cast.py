"""Blender 5.2 mesh authoring for Skyport environment sets (horizon, star, spirit, bay, garden). Run through build.py."""

import math
import random
import sys
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cast_mesh import Piece, gleam, gold, save

bpy.ops.wm.read_factory_settings(use_empty=True)

# The panorama wraps around the playable terrace, with mirrored spans to close the seam behind the camera.
sky = Piece("cloudSea")
rows, uv = [], []
for i in range(2):
    row, coords = [], []
    for j in range(385):
        a = (j - 192) * math.tau / 384
        row.append((42 * math.sin(a), -17 + i * 38, -42 * math.cos(a)))
        coords.append((1 - abs(((j / 96 + 0.5) % 2) - 1), i))
    rows.append(row)
    uv.append(coords)
sky.grid("harbor.jpg", rows, uv=uv)

# Separate silhouettes from the painted horizon. Two belts of floating ports move past one another as the camera crosses the terrace.
for i in range(11):
    a = i * math.tau / 11 + .21
    distance = 32 if i % 2 == 0 else 38
    x, z = distance * math.sin(a), -distance * math.cos(a)
    y = -.4 + 2.4 * math.sin(i * 2.1)
    size = .74 + .28 * math.cos(i * 3.6)

    def port_profile(color, u, v, profile, sides=12):
        sky.rings(color, [(x + size*u, y + size*h, z + size*v, size*r, size*r) for h, r in profile], sides)

    port_profile("7186ab", 0, 0, [(-2.8, .02), (-1.2, .72), (-.3, 1.81), (0, 1.92)])
    port_profile("f7cd86", 0, 0, [(-.27, 1.91), (-.18, 1.97), (-.08, 1.97), (.02, 1.92), (.02, .001)])
    port_profile("d7e7f9", 0, 0, [(-1.29, .71), (-1.18, .78)])
    for j in range(7):
        b = j * math.tau / 6 + a
        u, v = (1.22*math.sin(b), 1.22*math.cos(b)) if j else (0, 0)
        h = .68 + .88 * abs(math.sin(j + i)) if j else 2.64
        r = .33 if j else .56
        port_profile("fff1da", u, v, [(0, r), (h, r), (h+.11, r*1.13)], 8)
        port_profile("779fc0", u, v, [(h+.11, r*1.13), (h+.2, r*1.18), (h+2.2*r, .01)], 8)
        port_profile("b18b72", u, v, [(h-.24, r*1.04), (h-.16, r*1.04)], 8)
        sky.gem(gleam, x+size*u, y+size*(h+2.2*r), z+size*v, .067, .21, .067)
        if j:
            sky.gem("9cafd0", x+size*u, y-size*.81, z+size*v, .24, size*(.87+.12*j), .24)

save("horizon")

ivory, marble, blue, azure, bronze = "fff5dc", "ccc9da", "60739a", "227285", "925e41"


def ring(piece, color, x, y, z, radius, wire, plane=False, start=0, end=math.tau, n=96):
    path = []
    for i in range(n + 1):
        a = start + (end - start) * i / n
        c, s = radius * math.cos(a), radius * math.sin(a)
        path.append((x + s, y + c if plane else y, z if plane else z + c))
    piece.seam(color, path, wire)


# The collectible and its companion share a faceted core. Each feather pivots with its wing.
for companion in (False, True):
    core = Piece("heart")
    core.gem("189999", 0, 0, 0, 0.105, 0.19, 0.105, 8)
    for j in range(8):
        a = j * math.tau / 8
        x, z = math.cos(a), math.sin(a)
        core.braid(
            gold,
            [
                (0, -0.212, 0, 0.007),
                (x * 0.124, 0, z * 0.124, 0.011),
                (0, 0.212, 0, 0.007),
            ],
        )
        core.gem(gleam, x * 0.113, 0, z * 0.113, 0.014, 0.057, 0.014)
    for s in (-1, 1):
        ring(core, gold, 0, s * .148, 0, .052, .007, n=32)
        core.gem("b4f7ff", 0, s * .173, 0, .035, .042, .035, 8)
    # Suspend the crown above the cage on three little gold stays.
    for i in range(3):
        a = math.tau * i / 3
        u, v = math.sin(a), math.cos(a)
        core.seam(gold, [(.037*u, .15, .037*v), (.069*u, .196, .069*v), (.129*u, .238, .129*v)], .004)
        core.gem(gleam, .129*u, .238, .129*v, .016, .019, .016)
    ring(core, gold, 0, 0.238, 0, 0.129, 0.008, n=64)
    core.gem(gleam, 0, 0.247, 0, 0.017, 0.042, 0.017)
    core.gem(gold, 0, -0.235, 0, 0.019, 0.06, 0.019)
    if companion:
        for s, tag in [(-1, "L"), (1, "R")]:
            wing = Piece("wing" + tag, (s * 0.084, 0, 0))
            for i in range(5):
                y = 0.125 - i * 0.056
                tip = 0.396 - 0.035 * i
                wing.braid(
                    gleam if i == 0 else "b4f7ff",
                    [
                        (s * 0.071, 0, 0, 0.018),
                        (s * 0.19, y * 0.57, -0.008, 0.026, 0.011),
                        (s * tip * 0.79, y, -0.034, 0.032, 0.014),
                        (s * tip, y * 1.67, -0.076, 0.0001),
                    ],
                    6,
                )
                wing.braid(gold, [(s * .106, y * .21, .012, .004), (s * .192, y * .57, .004, .005), (s * tip * .79, y, -.018, .001)], 6)
            wing.gem(gold, s * 0.115, 0.02, 0.017, 0.021, 0.056, 0.021)
            ring(wing, gold, s * .151, .024, .027, .039, .005, plane=True, n=24)
            wing.gem(azure, s * .151, .024, .029, .029, .029, .013)
            wing.gem(gleam, s * .146, .034, .04, .009, .009, .004)
    else:
        for radius, color in [(0.25, gleam), (0.303, gold)]:
            ring(core, color, 0, 0, 0, radius, 0.009, plane=True, n=48)
        for i in range(12):
            a = i * math.tau / 12
            x, y = math.cos(a), math.sin(a)
            reach = 0.42 if i % 3 == 0 else 0.317
            core.braid(
                gold,
                [
                    (0.152 * x, 0.152 * y, 0, 0.001),
                    (0.26 * x, 0.26 * y, 0, 0.033),
                    (reach * x, reach * y, 0, 0.001),
                ],
            )
            core.gem("189999", .26 * x, .26 * y, .032, .015, .015, .012)
        for i in range(12):
            a = (i + .5) * math.tau / 12
            core.gem(gleam, .304 * math.cos(a), .304 * math.sin(a), 0, .013, .013, .013)
        ring(core, gold, 0, 0, 0, 0.208, 0.01, n=64)
    save("spirit" if companion else "star")


def post(p, x, z, h):
    p.rings(
        ivory,
        [
            (x, 0, z, 0.22, 0.22),
            (x, 0.36, z, 0.21, 0.21),
            (x, 0.48, z, 0.137, 0.137),
            (x, h - 0.35, z, 0.112, 0.112),
            (x, h - 0.24, z, 0.206, 0.206),
            (x, h, z, 0.196, 0.196),
            (x, h + 0.2, z, 0.003, 0.003),
        ],
        12,
    )
    for y, r in [
        (0.14, 0.23),
        (0.4, 0.18),
        (0.6, 0.151),
        (h - 0.41, 0.124),
        (h - 0.24, 0.211),
        (h - 0.06, 0.206),
    ]:
        p.rings(gold, [(x, y - 0.033, z, r, r), (x, y + 0.033, z, r, r)], 12)
    for i in range(8):
        a = math.tau * i / 8
        p.seam(gold, [(x + r * math.sin(a), y, z + r * math.cos(a)) for r, y in ((.151, .6), (.124, h - .41))], .009)
    p.gem(azure, x, h + 0.25, z, 0.167, 0.58, 0.167)
    p.gem(gleam, x, h + 0.88, z, 0.038, 0.28, 0.038)


p = Piece("promenade")
p.rings(
    marble,
    [(0, -0.7, 0, 10, 10), (0, -0.045, 0, 10, 10), (0, -0.045, 0, 0.0001, 0.0001)],
    80,
)
rng = random.Random(116)
for j in range(-5, 6):
    for k in range(-5, 6):
        x, z = j * 1.69, k * 1.69
        if x * x + z * z > 81:
            continue
        p.rings(
            rng.choice(["ced1dc", "e6dcda", "d5d5e1", "d4d4e0"]),
            [
                (x, -0.046, z, 1.193, 1.193),
                (x, -0.006, z, 1.193, 1.193),
                (x, -0.006, z, 0.001, 0.001),
            ],
            4,
            math.pi / 4,
        )
# Inset compass rose with graduated rings and eight long diamond points.
for r, y, col in [
    (2.51, 0.001, blue),
    (2.45, 0.002, ivory),
    (2.41, 0.004, azure),
    (2.23, 0.006, gold),
    (2.21, 0.007, marble),
    (1.96, 0.008, blue),
    (1.93, 0.01, ivory),
    (1.91, 0.012, "b5bdd2"),
]:
    p.rings(col, [(0, y, 2.1, r, r), (0, y, 2.1, 0.001, 0.001)], 96)
for i in range(96):
    a = math.tau * i / 96
    x, z = math.cos(a), math.sin(a)
    p.seam(
        gold if i % 4 == 0 else gleam,
        [(r * x, 0.015, 2.1 + r * z) for r in (2.26, 2.39 if i % 4 == 0 else 2.32)],
        0.012,
    )
    if i % 6 == 0:
        long = 1.86 if i % 12 == 0 else 1.18
        for sign, c in [(1, gold), (-1, ivory)]:
            p.grid(
                c,
                [
                    [
                        (0.25 * x, 0.017, 2.1 + 0.25 * z),
                        (
                            0.45 * x + sign * z * 0.18,
                            0.017,
                            2.1 + 0.45 * z - sign * x * 0.18,
                        ),
                    ],
                    [
                        (long * x, 0.017, 2.1 + long * z),
                        (long * x + 0.001 * z, 0.017, 2.1 + long * z - 0.001 * x),
                    ],
                ],
                flip=sign == 1,
            )
for r in (0.24, 0.45, 1.45, 1.57):
    ring(p, gold, 0, 0.016, 2.1, r, 0.007)
for s in (-1, 1):
    for x in (3.8, 3.91, 4.02):
        p.seam(gold if x != 3.91 else blue, [(x * s, 0, -7), (x * s, 0, 7)], 0.021)
    for j in range(6):
        z = -6 + 2.5 * j
        post(p, s * 6.64, z, 4.8)
        if j == 5:
            continue
        # Pendants hang from the arch keystones above the outer walkway.
        p.seam(gold, [(s * 6.64, 4.46, z + 1.25), (s * 6.64, 4.12, z + 1.25)], .016)
        p.gem(azure, s * 6.64, 4.01, z + 1.25, .094, .184, .094, 8)
        ring(p, gold, s * 6.64, 4.01, z + 1.25, .105, .015, n=24)
        for h, r, c in [(4.71, 1.25, ivory), (4.71, 1.175, gold), (4.71, 1.052, azure)]:
            p.seam(
                c,
                [
                    (
                        s * 6.64,
                        h - 1.3 + r * math.sin(i * math.pi / 20),
                        z + 1.25 + r * math.cos(i * math.pi / 20),
                    )
                    for i in range(21)
                ],
                0.058,
            )
    for j in range(7):
        x = s * (j + 0.42)
        p.rings(
            ivory,
            [
                (x, 0, -6.7, 0.11, 0.11),
                (x, 0.68, -6.7, 0.061, 0.061),
                (x, 0.89, -6.7, 0.116, 0.116),
            ],
            8,
        )
        p.gem(gold, x, 0.935, -6.7, 0.071, 0.126, 0.071)
        # Keep the openwork between the balusters below the upper rail.
        if j < 6:
            u = x + s * .5
            p.seam(gold, [(x, .49, -6.7), (u, .2, -6.7), (x+s, .49, -6.7), (u, .77, -6.7), (x, .49, -6.7)], .021)
            ring(p, gold, u, .49, -6.7, .235, .017, plane=True, n=24)
            p.seam(gold, [(u, .22, -6.7), (u, .755, -6.7)], .012)
            p.gem(azure, u, .49, -6.7, .077, .132, .066)
for y, w, c in [
    (0.77, 0.032, gold),
    (0.85, 0.061, ivory),
    (0.912, 0.012, gold),
    (0.18, 0.035, ivory),
]:
    p.seam(c, [(-6.6, y, -6.7), (6.6, y, -6.7)], w)
save("bay")

# Cut crystal cherry sprays: individual boughs, petals, long leaves and hanging racemes.
p = Piece("sakura")


def bloom(x, y, z, angle, radius, flip):
    # Bow each cluster around the branch and stagger the tips to preserve parallax from the path.
    rows, uv = [], []
    for i in range(5):
        row, tex = [], []
        for j in range(9):
            u, v = j / 8, i / 4
            lateral = (u - 0.5) * radius * 2
            forward = (1 - (2 * u - 1) ** 2 - (2 * v - 1) ** 2) * radius * 0.25
            row.append(
                (
                    x + lateral * math.cos(angle) - forward * math.sin(angle),
                    y + (v - 0.5) * radius * 1.23 + 0.08 * lateral,
                    z + lateral * math.sin(angle) + forward * math.cos(angle),
                )
            )
            tex.append((1 - u if flip else u, v))
        rows.append(row)
        uv.append(tex)
    p.grid("blossom.png", rows, uv=uv)


def spray(x, y, z, r, count, colors):
    for _ in range(count):
        a = rng.random() * math.tau
        u = rng.random() ** 0.45 * r
        px, pz = x + math.cos(a) * u, z + math.sin(a) * u
        py = y + rng.uniform(-0.17, 0.18) * r - 0.13 * u
        w = rng.uniform(0.065, 0.17) * r
        tilt = rng.uniform(-0.68, 0.68)
        p.braid(
            rng.choice(colors),
            [
                (px - w * 1.36, py - tilt * w, pz, 0.001),
                (px, py, pz, w, w * 0.61),
                (px + w * 1.36, py + tilt * w, pz, 0.001),
            ],
            5,
        )
        if rng.random() < 0.46:
            p.gem(
                rng.choice(colors),
                px + w,
                py + tilt * w,
                pz + w * 0.6,
                w * 0.44,
                w * 0.35,
                w * 0.53,
                5,
            )


for s in (-1, 1):
    x = 5.3 * s
    bark = "513147"
    p.braid(
        bark,
        [
            (x, 0, -3.5, 0.315),
            (x - 0.29 * s, 1.45, -3.6, 0.244),
            (x + 0.14 * s, 2.45, -3.43, 0.19),
            (x - 0.26 * s, 3.4, -3.36, 0.134),
            (x - 1.2 * s, 4.4, -3.8, 0.014),
        ],
        9,
    )
    for j in range(9):
        a = 2.4 * j
        tip = x + 2.18 * math.sin(a) - 0.84 * s
        z = -3.7 + 1.41 * math.cos(a)
        y = 3.8 + math.sin(a * 0.6) * 0.73
        fork = 1.62 + 0.097 * j
        p.braid(
            bark,
            [
                (x + (fork - 2.1) * 0.38 * s, fork, -3.52, 0.103),
                (x + 0.23 * (tip - x), fork + 0.46, -3.42, 0.079),
                ((x + tip) * 0.5, 2.73 + 0.23 * math.cos(a), z * 0.42 - 2, 0.059),
                (tip - 0.24 * s, y - 0.36, z, 0.057),
                (tip, y, z, 0.009),
            ],
        )
        # Model individual foreground blooms on the twigs silhouetted against the flat canopy.
        for k in range(5):
            t = (k - 2) * .3
            bx, by, bz = tip + t, y - .33 + .16 * math.sin(k * 4 + a), z + .35 - .15 * t * t
            p.seam(bark, [(tip - .24*s, y - .36, z), (bx, by, bz)], .008)
            r = .058 + .015 * math.cos(a + k)
            for l in range(5):
                angle = l * math.tau / 5 + a
                u, v = r * math.cos(angle), r * math.sin(angle)
                p.braid("ffdae2" if l % 2 else "ffb5cd", [(bx, by, bz, .006), (bx+u, by+v, bz+.016, r*.77, .016), (bx+1.55*u, by+1.55*v, bz+.036, .009)], 6)
            p.gem("f7b653", bx, by, bz+.026, .021, .021, .015)
        bloom(tip, y, z, 0.39 * math.sin(a), 1.31 + 0.16 * math.cos(a), s < 0)
        bloom(tip + 0.16 * s, y + 0.08, z - 0.24, a + 1.4, 1.09, s > 0)
        for k in range(3):
            u, z0 = tip + rng.uniform(-0.68, 0.68), z + rng.uniform(-0.77, 0.77)
            h = rng.uniform(0.24, 1.19)
            p.seam(bark, [(tip, y, z), (u, y - 0.21, z0), (u, y - h, z0)], 0.009)
            for l in range(12):
                p.gem(
                    rng.choice(["faa3bb", "fff1db", "e276a6"]),
                    u + rng.uniform(-0.046, 0.046),
                    y - h * l / 12,
                    z0,
                    0.055,
                    0.067,
                    0.044,
                    4,
                )
    for j in range(9):
        xc, zc = x + rng.uniform(-0.6, 0.6), rng.uniform(-5, -1.1)
        p.rings(
            blue,
            [
                (xc, 0, zc, 0.67, 0.67),
                (xc, 0.33, zc, 0.63, 0.63),
                (xc, 0.36, zc, 0.01, 0.01),
            ],
            10,
        )
        ring(p, gold, xc, .324, zc, .655, .034, n=40)
        ring(p, gold, xc, .056, zc, .66, .019, n=40)
        for i in range(10):
            a = math.tau * i / 10
            p.gem(gleam, xc + .65 * math.sin(a), .19, zc + .65 * math.cos(a), .025, .066, .025)
        for k in range(34):
            u, v = rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5)
            p.braid(
                rng.choice(["194c56", "45968b", "77b394"]),
                [
                    (xc + u, 0.28, zc + v, 0.015),
                    (xc + u * 1.27, 0.48, zc + v, 0.054, 0.018),
                    (xc + u * 1.52, rng.uniform(0.5, 0.76), zc + v * 1.34, 0.001),
                ],
                4,
            )
        spray(xc, 0.71, zc, 0.66, 28, ["fff3df", "fbaeb4", "e095a9"])
        for angle in (0.12, 1.38, 2.34):
            bloom(xc, 0.675, zc, angle, 0.5, s < 0)
save("garden")
