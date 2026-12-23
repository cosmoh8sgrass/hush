#!/usr/bin/env python3
"""Generate the Hush test models as binary STL.

The models are written by this script so the project can redistribute them without
depending on anybody else's files. Output is deterministic: running it again gives
byte-identical files, which keeps the sliced corpus reproducible.

    python3 tools/slice/models/make_models.py            # write next to this script
    python3 tools/slice/models/make_models.py --check    # fail if committed files differ

Every solid is an extrusion of a 2-D outline (with holes) along one axis. A model may
hold several such solids; they overlap by a small amount where they join, which the
slicer unions cleanly, whereas faces that only touch can leave a gap or a seam.
All models sit on Z = 0 and are centred on the origin in X and Y. The two `pair` models are
centred as a set: each stands 50 mm to one side, so one job can place both with one offset.
"""
import argparse
import hashlib
import math
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
EPS = 1e-9


# ---------------------------------------------------------------- 2-D outlines

def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def circle(cx, cy, r, n=64):
    # Rounded so a last-digit difference between maths libraries cannot change the files.
    return [(round(cx + r * math.cos(2 * math.pi * i / n), 6), round(cy + r * math.sin(2 * math.pi * i / n), 6))
            for i in range(n)]


def area2(poly):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1]))


def ccw(poly):
    return list(poly) if area2(poly) > 0 else list(reversed(poly))


def cw(poly):
    return list(poly) if area2(poly) < 0 else list(reversed(poly))


def cross(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def blocks(p, q, a, b):
    """True if edge a-b gets in the way of a bridge from p to q."""
    if a in (p, q) or b in (p, q):
        other = b if a in (p, q) else a
        if other in (p, q):
            return False
        # An edge that starts at one end of the bridge cannot cross it, but one that runs along the
        # same line would leave a row of collinear points, which ear clipping handles badly.
        return abs(cross(p, q, other)) < EPS
    d1, d2 = cross(a, b, p), cross(a, b, q)
    d3, d4 = cross(p, q, a), cross(p, q, b)
    if abs(d1) < EPS and abs(d2) < EPS:
        axis = 0 if abs(p[0] - q[0]) >= abs(p[1] - q[1]) else 1
        return max(min(p[axis], q[axis]), min(a[axis], b[axis])) <= min(max(p[axis], q[axis]), max(a[axis], b[axis]))
    return d1 * d2 <= EPS and d3 * d4 <= EPS


def faces(loop, i, s):
    """True if point s lies in the interior angle at loop[i].

    A vertex that already carries a bridge appears more than once in the loop; a new bridge
    must leave from the occurrence whose corner opens towards it, or the loop crosses itself.
    """
    prev, cur, nxt = loop[i - 1], loop[i], loop[(i + 1) % len(loop)]
    left_in, left_out = cross(prev, cur, s) > EPS, cross(cur, nxt, s) > EPS
    return (left_in and left_out) if cross(prev, cur, nxt) > EPS else (left_in or left_out)


def merge_holes(outer, holes):
    """Join each hole to the outline with a two-way bridge so one loop describes the area."""
    loop = ccw(outer)
    pending = sorted((cw(h) for h in holes), key=lambda h: -max(p[0] for p in h))
    while pending:
        hole = pending.pop(0)
        hi = max(range(len(hole)), key=lambda i: hole[i][0])
        start = hole[hi]
        edges = []
        for ring in [loop, hole] + pending:
            edges += list(zip(ring, ring[1:] + ring[:1]))
        best = None
        for li in sorted(range(len(loop)), key=lambda i: (loop[i][0] - start[0]) ** 2 + (loop[i][1] - start[1]) ** 2):
            if faces(loop, li, start) and not any(blocks(start, loop[li], a, b) for a, b in edges):
                best = li
                break
        if best is None:
            raise RuntimeError("no bridge found for hole")
        loop = loop[:best + 1] + hole[hi:] + hole[:hi + 1] + loop[best:]
    return loop


def earclip(loop):
    idx = list(range(len(loop)))
    tris = []
    while len(idx) > 3:
        n = len(idx)
        for k in range(n):
            ia, ib, ic = idx[k - 1], idx[k], idx[(k + 1) % n]
            a, b, c = loop[ia], loop[ib], loop[ic]
            if cross(a, b, c) <= EPS:
                continue
            clear = True
            for j in idx:
                p = loop[j]
                # Bridge vertices appear twice in the loop; the twin of a corner is not "inside".
                if j in (ia, ib, ic) or p == a or p == b or p == c:
                    continue
                if cross(a, b, p) >= -EPS and cross(b, c, p) >= -EPS and cross(c, a, p) >= -EPS:
                    clear = False
                    break
            if clear:
                tris.append((a, b, c))
                del idx[k]
                break
        else:
            raise RuntimeError("triangulation stuck")
    tris.append(tuple(loop[i] for i in idx))
    return tris


def triangulate(outer, holes):
    tris = earclip(merge_holes(outer, holes))
    want = abs(area2(outer)) - sum(abs(area2(h)) for h in holes)
    got = sum(cross(a, b, c) for a, b, c in tris)
    if abs(want - got) > 1e-6 * max(1.0, want):
        raise RuntimeError("triangulation area mismatch: %r vs %r" % (want, got))
    return tris


# ---------------------------------------------------------------- 3-D solids

def prism(outer, holes, lo, hi, axis="z"):
    """Extrude an outline from lo to hi.

    axis "z": outline is (x, y). axis "y": outline is (x, z), extruded along Y.
    """
    outer, holes = ccw(outer), [cw(h) for h in holes]
    tris = []
    for a, b, c in triangulate(outer, holes):
        tris.append(((a[0], a[1], hi), (b[0], b[1], hi), (c[0], c[1], hi)))
        tris.append(((a[0], a[1], lo), (c[0], c[1], lo), (b[0], b[1], lo)))
    for ring in [outer] + holes:
        for a, b in zip(ring, ring[1:] + ring[:1]):
            tris.append(((a[0], a[1], lo), (b[0], b[1], lo), (b[0], b[1], hi)))
            tris.append(((a[0], a[1], lo), (b[0], b[1], hi), (a[0], a[1], hi)))
    if axis == "z":
        return tris
    if axis == "y":
        # Swapping two axes mirrors the solid, so the winding is reversed to keep normals outward.
        return [tuple((p[0], p[2], p[1]) for p in (t[0], t[2], t[1])) for t in tris]
    raise ValueError(axis)


def check_solid(tris, name):
    """Each solid must be closed and consistently wound, or the slicer has to guess."""
    key = lambda p: (round(p[0], 6), round(p[1], 6), round(p[2], 6))
    edges = {}
    for t in tris:
        k = [key(p) for p in t]
        for i in range(3):
            e = (k[i], k[(i + 1) % 3])
            edges[e] = edges.get(e, 0) + 1
    for (a, b), n in edges.items():
        if n != 1 or edges.get((b, a), 0) != 1:
            raise RuntimeError("%s: open or doubled edge %r-%r" % (name, a, b))
    vol = sum(
        a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
        for a, b, c in tris) / 6.0
    if vol <= 0:
        raise RuntimeError("%s: inside-out solid" % name)
    return vol


def stl_bytes(name, solids):
    tris = []
    for i, s in enumerate(solids):
        check_solid(s, "%s[%d]" % (name, i))
        tris += s
    # A binary STL whose header starts with "solid" is mistaken for the ASCII format.
    out = [("hush test model %s" % name).encode("ascii").ljust(80, b"\0"), struct.pack("<I", len(tris))]
    for a, b, c in tris:
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        ln = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
        out.append(struct.pack("<12fH", nx / ln, ny / ln, nz / ln, *a, *b, *c, 0))
    return b"".join(out)


# ---------------------------------------------------------------- the models

def box():
    """Calibration-style block: vertical holes, a horizontal hole, a bridge and two overhangs."""
    base = prism(rect(-20, -20, 20, 20),
                 [circle(-12, -12, 2.0, 32), circle(12, -12, 3.0, 48), circle(-11, 12, 4.0, 48), rect(9, 9, 15, 15)],
                 0, 6)
    # Outline in (x, z). Right arm overhangs at 45 degrees from vertical, left arm at about 55.
    wall_outline = [(-12, 5.5), (12, 5.5), (12, 14), (20, 22), (20, 26), (-20, 26), (-20, 19.6), (-12, 14)]
    wall = prism(wall_outline, [circle(-5, 11, 3.5, 48), rect(3, 8, 9, 12)], -3, 3, axis="y")
    return [base, wall]


def boxes():
    """Two of the blocks, 70 mm apart: twice the time a layer, and a long travel between them twice a layer."""
    return [[tuple((x + dx, y, z) for x, y, z in tri) for tri in solid] for dx in (-35, 35) for solid in box()]


def tower():
    """Ladder 100 mm tall: 500 layers at 0.2 mm, two islands per layer, a bridge at every rung."""
    windows = [rect(-4, z, 4, z + 13) for z in (3, 19, 35, 51, 67)] + [rect(-4, 83, 4, 97)]
    return [prism(rect(-9, 0, 9, 100), windows, -4, 4, axis="y")]


def plate():
    """Wide and flat: a 200 mm frame with nine pads inside, so every layer has long travels."""
    solids = [prism(rect(-100, -100, 100, 100), [rect(-92, -92, 92, 92)], 0, 2)]
    for ix in (-60, 0, 60):
        for iy in (-60, 0, 60):
            pad = circle(0, 0, 8, 48) if (ix, iy) == (0, 0) else rect(ix - 6, iy - 6, ix + 6, iy + 6)
            solids.append(prism(pad, [], 0, 2))
    return solids


def duo(h=12.0):
    """Two nested parts that share every layer: a square body and a round core."""
    return {
        "duo_body": [prism(rect(-18, -18, 18, 18), [circle(0, 0, 10)], 0, h)],
        "duo_core": [prism(circle(0, 0, 10), [], 0, h)],
    }


def nested4(prefix, half, radii, h):
    """Four nested parts that share every layer, one per toolhead."""
    r1, r2, r3 = radii
    return {
        prefix + "_a": [prism(rect(-half, -half, half, half), [circle(0, 0, r1)], 0, h)],
        prefix + "_b": [prism(circle(0, 0, r1), [circle(0, 0, r2)], 0, h)],
        prefix + "_c": [prism(circle(0, 0, r2), [circle(0, 0, r3)], 0, h)],
        prefix + "_d": [prism(circle(0, 0, r3), [], 0, h)],
    }


def mini():
    """The block at a third of the volume, for jobs that vary one slicer setting: a round and a
    square hole, a 6 mm bridge, two 45 degree overhangs and a flat top for ironing."""
    base = prism(rect(-12, -12, 12, 12), [circle(-6, -7, 2.5, 32), rect(3, 4, 8, 9)], 0, 4)
    wall_outline = [(-8, 3.5), (8, 3.5), (8, 9), (12, 13), (12, 15), (-12, 15), (-12, 13), (-8, 9)]
    wall = prism(wall_outline, [rect(-3, 5.5, 3, 8.5)], -2.5, 2.5, axis="y")
    return [base, wall]


def cup():
    """Solid cylinder 30 mm across and 30 mm tall. Spiral vase mode prints it as one wall."""
    return [prism(circle(0, 0, 15), [], 0, 30)]


def tee():
    """A stem with a cap that overhangs it all round by 5 mm: the cap cannot print without support."""
    return [prism(rect(-3, -3, 3, 3), [], 0, 6), prism(rect(-8, -8, 8, 8), [], 5.5, 8)]


def pair(h=8.0):
    """Two separate objects 100 mm apart. Printing by object needs the first one out of reach of
    the toolhead while the second prints (extruder_clearance_radius is 72.5 mm on the U1)."""
    return {
        "pair_a": [prism(rect(-57, -7, -43, 7), [], 0, h)],
        "pair_b": [prism(circle(50, 0, 7, 48), [], 0, h)],
    }


def all_models():
    models = {"box": box(), "boxes": boxes(), "tower": tower(), "plate": plate(), "mini": mini(), "cup": cup(), "tee": tee()}
    models.update(duo())
    models.update(nested4("quad", 22, (17, 12, 7), 8.0))
    models.update(nested4("long", 40, (32, 23, 13), 36.0))
    models.update(pair())
    return models


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=HERE, help="directory to write the STL files to")
    ap.add_argument("--check", action="store_true", help="compare with the files on disk instead of writing")
    args = ap.parse_args()
    bad = 0
    for name, solids in sorted(all_models().items()):
        data = stl_bytes(name, solids)
        path = os.path.join(args.out, name + ".stl")
        digest = hashlib.sha256(data).hexdigest()
        if args.check:
            same = os.path.exists(path) and open(path, "rb").read() == data
            bad += not same
            print("%-10s %s %s" % (name, digest[:16], "ok" if same else "DIFFERS"))
        else:
            with open(path, "wb") as f:
                f.write(data)
            print("%-10s %6d triangles %7d bytes sha256 %s" % (name, (len(data) - 84) // 50, len(data), digest[:16]))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
