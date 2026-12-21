#!/usr/bin/env python3
"""Lever experiments: do the lines Hush writes into a file do what Hush says they do?

Run through verify/experiments.sh, inside the harness image. Each experiment takes a committed
fixture, adds or rewrites the lines under test, runs every variant through the firmware and
reads the result back from what the firmware planned. The tables it prints are the ones kept
in verify/EVIDENCE.md between the "measured" markers; --check fails if they no longer match,
--update rewrites them.
"""
import argparse
import concurrent.futures
import json
import os
import re
import subprocess
import sys

RUN = "/opt/hush-verify/run.py"
TOOL = re.compile(r"^T(\d+)\s*(;.*)?$")
SLICER_ACCEL = re.compile(r"^SET_VELOCITY_LIMIT ACCEL=(\d+) ACCEL_TO_DECEL=(\d+)\s*$")
BLOCK = re.compile(r"<!-- measured:(\S+) -->\n(.*?)<!-- /measured:\1 -->\n", re.S)


def read_lines(path):
    # latin-1 maps every byte to itself, so a file with comments in any encoding is written
    # back unchanged apart from the lines added here.
    with open(path, encoding="latin-1", newline="") as f:
        return f.read().split("\n")


def body_start(lines):
    return next(i for i, line in enumerate(lines) if line.startswith(";LAYER_CHANGE"))


def around_tool_changes(lines, before=(), after=()):
    """Add lines before each T<n> of the print body, and after the tool change: after the
    pre-extrude call if one follows the T<n> directly, otherwise after the T<n> itself."""
    out, start, restore_at = [], body_start(lines), None
    for i, line in enumerate(lines):
        if i >= start and TOOL.match(line):
            out.extend(before)
            follows = i + 1 < len(lines) and lines[i + 1].startswith("SM_PRINT_PREEXTRUDE_FILAMENT")
            restore_at = i + 1 if follows else i
        out.append(line)
        if i == restore_at:
            out.extend(after)
    return out


def before_first_layer(lines, extra):
    start = body_start(lines)
    return lines[:start] + list(extra) + lines[start:]


def cap_slicer_accel(lines, cap):
    """What an acceleration cap does to a file: lower the slicer's own lines, keep their ratio."""
    out = []
    for line in lines:
        m = SLICER_ACCEL.match(line)
        if m and int(m.group(1)) > cap:
            ratio = int(m.group(2)) / int(m.group(1))
            line = "SET_VELOCITY_LIMIT ACCEL=%d ACCEL_TO_DECEL=%d" % (cap, round(cap * ratio))
        out.append(line)
    return out


class Variant:
    def __init__(self, experiment, name, lines, moves=False):
        self.experiment, self.name, self.lines, self.moves = experiment, name, lines, moves

    def run(self, out_root):
        folder = os.path.join(out_root, self.experiment)
        os.makedirs(folder, exist_ok=True)
        source = os.path.join(folder, self.name + ".gcode")
        with open(source, "w", encoding="latin-1", newline="") as f:
            f.write("\n".join(self.lines))
        self.out = os.path.join(folder, self.name)
        cmd = [sys.executable, RUN, source, "--out", self.out, "--prove-passive"]
        if self.moves:
            cmd.append("--moves")
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.rc, self.console = proc.returncode, proc.stdout.strip()
        for part in ("accept", "timeline", "detail", "passive"):
            path = os.path.join(self.out, part + ".json")
            data = None
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    data = json.load(f)
            setattr(self, part, data)
        return self

    def trace(self):
        with open(os.path.join(self.out, "trace.jsonl"), encoding="utf-8") as f:
            return [json.loads(line) for line in f if line.strip()]

    def verdict(self):
        accepted = "accepted" if self.accept and self.accept["ok"] else "REJECTED"
        passive = "identical" if self.passive and self.passive["identical"] else "DIFFERENT"
        return accepted, passive


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "|".join(["---"] * len(header)) + "|"]
    out += ["| " + " | ".join(str(c) for c in row) + " |" for row in rows]
    return "\n".join(out) + "\n"


def f3(value):
    return "%.3f" % value


def g(value):
    return "%g" % value


def mean(values):
    return sum(values) / len(values)


# --- dock speed ---------------------------------------------------------------------------

DOCK_CAPS = (500, 300, 200, 150)


def dock_variants(experiment, lines):
    yield Variant(experiment, "unmodified", lines)
    for cap in DOCK_CAPS:
        yield Variant(experiment, "velocity-%d" % cap, around_tool_changes(
            lines, ["SET_VELOCITY_LIMIT VELOCITY=%d" % cap], ["SET_VELOCITY_LIMIT VELOCITY=500"]))


def dock_table(variants):
    directions = []
    for v in variants:
        for change in v.detail["toolChanges"]:
            pair = (change["from"], change["to"])
            if pair not in directions:
                directions.append(pair)
    stock = mean([c["dockMotion"] for c in variants[0].detail["toolChanges"]])
    header = ["Line added before each `T<n>`", "Tool changes", "Firmware `max_velocity` at `T<n>`",
              "Fastest dock move (mm/s)"]
    header += ["Mean `dockMotion` T%d to T%d (s)" % pair for pair in directions]
    header += ["Mean `dockMotion` (s)", "Against unmodified", "File total (s)", "Firmware", "Tracer on/off"]
    rows = []
    for v in variants:
        changes = v.detail["toolChanges"]
        added = "none" if v.name == "unmodified" else "`SET_VELOCITY_LIMIT VELOCITY=%s`" % v.name.split("-")[1]
        row = [added, len(changes), "/".join(sorted({g(c["velocityCap"]) for c in changes})),
               g(max(m["cruiseSpeed"] for c in changes for m in c["dockMoves"]))]
        for pair in directions:
            row.append(f3(mean([c["dockMotion"] for c in changes if (c["from"], c["to"]) == pair])))
        everything = mean([c["dockMotion"] for c in changes])
        row += [f3(everything), "%+.3f s (%+.0f%%)" % (everything - stock, 100 * (everything / stock - 1)),
                f3(v.timeline["total"]), *v.verdict()]
        rows.append(row)
    return table(header, rows)


# --- Z ------------------------------------------------------------------------------------

Z_VARIANTS = (
    ("stock", []),
    ("z-accel-200", ["SET_MAX_Z_ACCEL A=200"]),
    ("z-velocity-15", ["SET_MAX_Z_VELOCITY V=15"]),
    ("z-accel-200-velocity-15", ["SET_MAX_Z_ACCEL A=200", "SET_MAX_Z_VELOCITY V=15"]),
    ("z-velocity-5", ["SET_MAX_Z_VELOCITY V=5"]),
)


def z_variants(lines):
    for name, extra in Z_VARIANTS:
        yield Variant("z", name, before_first_layer(lines, extra), moves=True)


def z_moves_by_layer(variant):
    """Every planned move that changes Z, grouped by layer: (duration, Z speed at cruise).

    Also returns the limits the firmware held when layer 1 began."""
    trace = variant.trace()
    layer_lines = [r["n"] for r in trace if r["k"] == "layer"]
    held = [r for r in trace if r["k"] == "limits" and r["n"] <= layer_lines[1]][-1]
    moves = sorted((r for r in trace if r["k"] == "move" and r["src"] == "gcode"), key=lambda r: r["end"])
    layers = [[] for _ in layer_lines]
    z = None
    for move in moves:
        dz = 0.0 if z is None else move["to"][2] - z
        z = move["to"][2]
        index = sum(1 for n in layer_lines if n <= move["n"]) - 1
        if index >= 0 and abs(dz) > 1e-9:
            layers[index].append((move["dur"], move["v"] * abs(dz) / move["dist"]))
    return layers, held


def z_table(variants):
    header = ["Lines added before the first layer", "Firmware `max_z_accel`", "Firmware `max_z_velocity`",
              "Layer 1, 24 spiral hops (s)", "of which in moves that change Z (s)",
              "Layer 2, 24 straight hops (s)", "of which in moves that change Z (s)",
              "Peak Z speed in a hop (mm/s)", "File total (s)", "Firmware", "Tracer on/off"]
    rows = []
    for v, (_name, extra) in zip(variants, Z_VARIANTS):
        by_layer, held = z_moves_by_layer(v)
        layers = v.timeline["layers"]
        rows.append([
            "<br>".join("`%s`" % line for line in extra) or "none",
            g(held["max_z_accel"]), g(held["max_z_velocity"]),
            f3(layers[1]["duration"]), f3(sum(d for d, _ in by_layer[1])),
            f3(layers[2]["duration"]), f3(sum(d for d, _ in by_layer[2])),
            "%.1f" % max(speed for layer in by_layer[1:3] for _, speed in layer),
            f3(v.timeline["total"]), *v.verdict(),
        ])
    return table(header, rows)


# --- acceleration ---------------------------------------------------------------------------

ACCEL_CAP = 2000


def accel_variants(lines):
    yield Variant("accel", "unmodified", lines, moves=True)
    yield Variant("accel", "capped-%d" % ACCEL_CAP, cap_slicer_accel(lines, ACCEL_CAP), moves=True)


def accel_effect_table(variant):
    """For each value the slicer lines ask for: what the firmware held, and what it planned with."""
    trace = variant.trace()
    asked = {}
    for r in trace:
        m = SLICER_ACCEL.match(r.get("cmd", "")) if r["k"] == "limits" else None
        if m:
            entry = asked.setdefault((int(m.group(1)), int(m.group(2))), {"lines": [], "held": set(), "planned": []})
            entry["lines"].append(r["n"])
            entry["held"].add((r["max_accel"], r["max_accel_to_decel"]))
    changes = sorted((r["n"], r["max_accel"]) for r in trace if r["k"] == "limits")
    slicer_lines = {n: key for key, entry in asked.items() for n in entry["lines"]}
    last = None
    for move in sorted((r for r in trace if r["k"] == "move" and r["src"] == "gcode"), key=lambda r: r["end"]):
        previous, last = last, move["to"]
        # max_accel only binds moves in the XY plane: a move with Z in it is held to
        # max_z_accel, and an extruder-only move (a retraction) to the extruder's own limit.
        if previous is None or abs(last[2] - previous[2]) > 1e-9:
            continue
        if abs(last[0] - previous[0]) < 1e-9 and abs(last[1] - previous[1]) < 1e-9:
            continue
        line = max((n for n, _ in changes if n <= move["n"]), default=None)
        if line in slicer_lines:
            asked[slicer_lines[line]]["planned"].append(move["a"])
    rows = []
    for (accel, decel), entry in sorted(asked.items()):
        held = "/".join("%s and %s" % (g(a), g(d)) for a, d in sorted(entry["held"]))
        planned = sorted(set(entry["planned"]))
        rows.append(["`SET_VELOCITY_LIMIT ACCEL=%d ACCEL_TO_DECEL=%d`" % (accel, decel), len(entry["lines"]),
                     held, len(entry["planned"]), ", ".join(g(a) for a in planned) or "-"])
    return table(["Slicer line", "Times it changed the limit", "Firmware `max_accel` and `max_accel_to_decel` after it",
                  "XY moves planned under it", "Acceleration those moves were planned with (mm/s²)"], rows)


def accel_cap_table(variants):
    header = ["File", "Highest `ACCEL=` in the body", "Layer 0 (s)", "Layer 1 (s)", "Layer 2 (s)", "Layer 3 (s)",
              "File total (s)", "Firmware", "Tracer on/off"]
    rows = []
    for v in variants:
        highest = max(int(m.group(1)) for m in map(SLICER_ACCEL.match, v.lines[body_start(v.lines):]) if m)
        rows.append([v.name.replace("capped-", "slicer lines capped at "), highest]
                    + [f3(layer["duration"]) for layer in v.timeline["layers"]]
                    + [f3(v.timeline["total"]), *v.verdict()])
    return table(header, rows)


RESET_ACCEL = 3000


def reset_variants(lines):
    yield Variant("accel-reset", "unmodified", lines)
    yield Variant("accel-reset", "accel-%d-before-tool-change" % RESET_ACCEL, around_tool_changes(
        lines, ["SET_VELOCITY_LIMIT ACCEL=%d ACCEL_TO_DECEL=%d" % (RESET_ACCEL, RESET_ACCEL // 2)]))


def reset_table(variant):
    pre_by_line = {p["line"]: p for p in variant.detail["preExtrudes"]}
    rows = []
    for p in variant.detail["preExtrudes"]:
        if p["inStartBlock"]:
            rows.append(["start block", "-", "-", "-", "-", "`%s` (line %d)" % (p["command"], p["line"]),
                         "yes, %s s" % f3(p["duration"]) if p["ran"] else "no, 0 s",
                         ", ".join(g(a) for a in p["moveAccels"]) or "-",
                         g(p["before"]["max_accel"]), g(p["after"]["max_accel"])])
    for change in variant.detail["toolChanges"]:
        p = pre_by_line[change["preExtrudeLine"]]
        rows.append(["line %d" % change["line"], "T%d to T%d" % (change["from"], change["to"]),
                     g(change["accelBefore"]), ", ".join(g(a) for a in sorted({m["accel"] for m in change["dockMoves"]})),
                     g(change["accelAfter"]), "`%s` (line %d)" % (p["command"], p["line"]),
                     "yes, %s s" % f3(p["duration"]) if p["ran"] else "no, 0 s",
                     ", ".join(g(a) for a in p["moveAccels"]) or "-",
                     g(p["before"]["max_accel"]), g(p["after"]["max_accel"])])
    return table(["`T<n>`", "Change", "`max_accel` before `T<n>`", "Acceleration of the dock moves",
                  "`max_accel` after `T<n>`", "Pre-extrude call", "Did it run?",
                  "Acceleration of its moves", "`max_accel` before the call", "`max_accel` after the call"], rows)


# --- main -----------------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fixtures", default="/verify/fixtures")
    ap.add_argument("--out", default="/out")
    ap.add_argument("--evidence", default="/verify/EVIDENCE.md")
    ap.add_argument("--check", action="store_true", help="fail if the tables in EVIDENCE.md differ")
    ap.add_argument("--update", action="store_true", help="rewrite the tables in EVIDENCE.md")
    ap.add_argument("--real", help="also run the dock speed experiment on this sliced file")
    args = ap.parse_args()

    tower = read_lines(os.path.join(args.fixtures, "tool-change-tower.gcode"))
    groups = {
        "dock": list(dock_variants("dock", tower)),
        "z": list(z_variants(read_lines(os.path.join(args.fixtures, "spiral-zhop.gcode")))),
        "accel": list(accel_variants(read_lines(os.path.join(args.fixtures, "single-tool.gcode")))),
        "accel-reset": list(reset_variants(tower)),
    }
    if args.real:
        groups["dock-real"] = list(dock_variants("dock-real", read_lines(args.real)))
    everything = [v for group in groups.values() for v in group]
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, os.cpu_count() or 1)) as pool:
        list(pool.map(lambda v: v.run(args.out), everything))
    failed = False
    for v in everything:
        print(v.console)
        if v.rc != 0 or not v.timeline or not v.passive or not v.passive["identical"]:
            print("experiments: %s/%s did not run cleanly (exit code %d)" % (v.experiment, v.name, v.rc))
            failed = True
    if failed:
        return 1

    blocks = {
        "dock": dock_table(groups["dock"]),
        "z": z_table(groups["z"]),
        "accel-effect": accel_effect_table(groups["accel"][0]),
        "accel-cap": accel_cap_table(groups["accel"]),
        "accel-reset-unmodified": reset_table(groups["accel-reset"][0]),
        "accel-reset": reset_table(groups["accel-reset"][1]),
    }
    local = {}
    if args.real:
        local["dock-real"] = dock_table(groups["dock-real"])
    report = "".join("<!-- measured:%s -->\n%s<!-- /measured:%s -->\n\n" % (name, text, name)
                     for name, text in list(blocks.items()) + list(local.items()))
    with open(os.path.join(args.out, "results.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write(report)
    print("\n" + report)

    if not (args.check or args.update):
        return 0
    with open(args.evidence, encoding="utf-8") as f:
        evidence = f.read()
    kept = dict(BLOCK.findall(evidence))
    if args.update:
        def fresh(match):
            name = match.group(1)
            text = blocks.get(name, local.get(name, match.group(2)))
            return "<!-- measured:%s -->\n%s<!-- /measured:%s -->\n" % (name, text, name)
        with open(args.evidence, "w", encoding="utf-8", newline="\n") as f:
            f.write(BLOCK.sub(fresh, evidence))
        missing = [name for name in blocks if name not in kept]
        if missing:
            print("experiments: EVIDENCE.md has no block for: " + ", ".join(missing))
            return 1
        print("experiments: EVIDENCE.md updated")
        return 0
    different = [name for name, text in blocks.items() if kept.get(name) != text]
    if different:
        print("experiments: EVIDENCE.md does not match what the firmware just did: " + ", ".join(different))
        return 1
    print("experiments: every table in EVIDENCE.md matches (%d tables)" % len(blocks))
    return 0


if __name__ == "__main__":
    sys.exit(main())
