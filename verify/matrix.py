#!/usr/bin/env python3
"""Hush's output for every sample file, level and plan, checked with Snapmaker's firmware code.

    bash verify/matrix.sh                  fixtures/corpus/; writes verify/evidence/matrix.json and
                                           the "matrix:fixtures" section of verify/EVIDENCE.md
    bash verify/matrix.sh --corpus         every print file under corpus/ (git-ignored); writes
                                           verify/evidence/matrix-corpus.json and "matrix:corpus"
    bash verify/matrix.sh --firmware 2.1.0 the same on an older firmware; writes
                                           verify/evidence/matrix-2.1.0.json and "matrix:firmwares"
    bash verify/matrix.sh FILE...          only these files; results stay in the output folder
    bash verify/matrix.sh --prove-checks   break a Hush output on purpose, once per check, and
                                           require each check to catch its defect

Options: --only LEVEL-PLAN (one run of each FILE, such as silent-every), --jobs N (firmware runs
in parallel), --out DIR (default verify/out/matrix), --keep (keep traces and outputs of passing
runs too).

Each file is run through Hush at three levels (evening, night, silent) with four plans: the
whole print, quiet hours over the middle of the print, an A/B test, and every option together
(own limits, speeds to avoid, two windows with a level each, light off, fans as sliced, a limit
on the added time). matrix_hush.ts runs Hush. This script runs the input and every output through the firmware in batch mode with every
planned move recorded (verify.sh --moves), and checks each run:

  hush           Hush wrote a file without an error
  plan           the quiet layers are where the plan puts them, and the file's own header agrees
  firmware       accepted: no error and no unknown command
  hush lines     every command Hush wrote was run by the firmware
  timing         the simulator against the firmware's planner, with compare.py's limits
  caps           in quiet layers, every move the firmware planned is at or under the level's
                 caps, and none is asked for at a speed to avoid (from the firmware trace and
                 the file's layer markers only)
  normal layers  layers the plan leaves as sliced take exactly as long as in the input
  unhush         unhush gives back the input byte for byte
  container      .gcode.3mf: every plate's .md5 member matches it, every other member is untouched

Exit code: 0 every check passed, 1 a check failed, 2 the matrix itself could not run.
"""
import argparse
import concurrent.futures
import glob
import hashlib
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
import zipfile
from bisect import bisect_left

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from harness import prep_gcode  # noqa: E402
import compare as timeline_compare  # noqa: E402

# Snapmaker's release commits. The first is the one verify.sh builds by default.
FIRMWARES = {"2.2.0": "ec74215", "2.1.0": "7ac453b", "2.0.0": "93cb12f", "1.6.0": "10f2f697"}
LEVELS = ("evening", "night", "silent")
PLANS = ("whole", "hours", "ab", "every")
PLAN_NAMES = {"whole": "whole print", "hours": "quiet hours", "ab": "A/B test", "every": "every option"}
CHECKS = ("hush", "plan", "firmware", "hush lines", "timing", "caps", "normal layers", "unhush", "container")
MOTION_CAPS = ("travelSpeed", "printSpeed", "accel", "squareCornerVelocity", "zAccel", "zVelocity", "dockSpeed")
# Float noise only: the planner's numbers are compared with whole-number caps.
EPS = 1e-9
# Layer durations are written with 4 decimals; two equal times can round 0.0001 apart.
SAME_LAYER_SECONDS = 0.00011
# How far a print may be over a limit on the added time: Hush keeps it by its own simulator.
ADDED_SECONDS = 1.0
# Seconds of added time an owner can allow at the least: a minute. Half of what a small print would take can be
# less, and Hush leaves the print alone when there is no room for 20.
LEAST_LIMIT = 60.0
PLATE_MEMBER = re.compile(r"^Metadata/plate_(\d+)\.gcode$")
HUSH_MARK = re.compile(rb" ; hush[+ ]")
NOT_RUN = "; [not run in batch mode] "
FIRST_USE = "SM_PRINT_PREEXTRUDE_FILAMENT"
TOOL = re.compile(r"^T\d+$")
# Start-block lines the harness does not run and that move nothing: fans, the fan of the top
# cover (firmware/test, U1 to U3, runs the firmware's own code for that), and the progress
# figure for the screen. A Hush line of any other kind there would go unchecked.
NO_MOTION = ("M106", "M107", "M73", "SET_PURIFIER_MODE")
BASH = os.environ.get("HUSH_BASH", "bash")


def posix(path):
    return os.path.abspath(path).replace("\\", "/")


def write_json(path, data):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def plate_numbers(path):
    """Plate numbers of a container, or [None] for a bare G-code file."""
    if not zipfile.is_zipfile(path):
        return [None]
    with zipfile.ZipFile(path) as z:
        return sorted(int(m.group(1)) for m in map(PLATE_MEMBER.match, z.namelist()) if m)


def plate_bytes(path, number):
    if number is None:
        with open(path, "rb") as f:
            return f.read()
    with zipfile.ZipFile(path) as z:
        return z.read("Metadata/plate_%d.gcode" % number)


def plate_label(number):
    return "plate_%d.gcode" % number if number is not None else None


# --- running things --------------------------------------------------------------------------

def firmware(path, out_base, number, moves=True):
    """verify.sh, by default with every move recorded. Returns (exit code, result folder, console)."""
    cmd = [BASH, posix(os.path.join(HERE, "verify.sh"))] + (["--moves"] if moves else []) + ["--out", posix(out_base)]
    if number is not None:
        cmd += ["--plate", str(number)]
    cmd.append(posix(path))
    proc = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return proc.returncode, os.path.join(out_base, os.path.basename(path)), proc.stdout.decode("utf-8", "replace")


def sim_timeline(gcode_path, out_path):
    cmd = ["bun", os.path.join("packages", "sim", "scripts", "sim-timeline.ts"), gcode_path, "--out", out_path]
    proc = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if proc.returncode != 0:
        raise RuntimeError("sim-timeline.ts failed: " + proc.stdout.decode("utf-8", "replace")[-2000:])
    return read_json(out_path)


def bun_hush(input_path, out_dir):
    cmd = ["bun", os.path.join("verify", "matrix_hush.ts"), input_path, out_dir]
    proc = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if proc.returncode != 0:
        raise RuntimeError("matrix_hush.ts failed on %s: %s" % (
            os.path.basename(input_path), proc.stdout.decode("utf-8", "replace")[-3000:]))


def bun_unhush(gcode_path, original_path):
    cmd = ["bun", os.path.join("verify", "matrix_hush.ts"), "--unhush", gcode_path, original_path]
    proc = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    text = proc.stdout.decode("utf-8", "replace").strip()
    if proc.returncode != 0:
        raise RuntimeError("matrix_hush.ts --unhush failed: " + text[-2000:])
    return text.splitlines()[-1]


def clean_firmware_folder(folder, failed):
    """The trace of a long print is hundreds of MB; what the checks need is already taken from it."""
    for name in ("trace.jsonl", "input.gcode"):
        path = os.path.join(folder, name)
        if os.path.exists(path):
            os.remove(path)
    shutil.rmtree(os.path.join(folder, "cfg"), ignore_errors=True)
    if not failed and os.path.exists(os.path.join(folder, "detail.json")):
        os.remove(os.path.join(folder, "detail.json"))


# --- what the firmware was given ---------------------------------------------------------------

class Scan:
    """Per line of the firmware's input (input.gcode, numbered as the tracer numbers them): the
    layer it belongs to, the slicer's feature type in force and the command word."""

    def __init__(self, path):
        self.layer, self.ftype, self.word = [-1], [None], [""]
        self.print_end = None
        self.not_run_hush = []
        layer, ftype = -1, None
        with open(path, "rb") as f:
            for n, raw in enumerate(f, 1):
                line = raw.rstrip(b"\r\n").decode("latin-1")
                if line.startswith(";LAYER_CHANGE"):
                    layer += 1
                elif line.startswith(";TYPE:"):
                    ftype = line[6:].strip()
                elif line.startswith(NOT_RUN) and HUSH_MARK.search(raw):
                    command = prep_gcode.code_of(line[len(NOT_RUN):])
                    self.not_run_hush.append((n, command))
                code = prep_gcode.code_of(line)
                word = code.split(None, 1)[0].upper() if code else ""
                if word == "PRINT_END" and layer >= 0 and self.print_end is None:
                    self.print_end = n
                self.layer.append(layer)
                self.ftype.append(ftype)
                self.word.append(word)
        self.layers = layer + 1

    def layer_of(self, n):
        """Layer of input line n; -1 before the first layer, None from PRINT_END on."""
        if self.print_end is not None and n > self.print_end:
            return None
        if n == self.print_end:
            return self.layers - 1
        return self.layer[n]


def trace_records(path):
    with open(path, encoding="utf-8") as f:
        for raw in f:
            if raw.startswith('{"k":"move"') or raw.startswith('{"k":"limits"'):
                yield json.loads(raw)


# --- the cap check ---------------------------------------------------------------------------

def cap_of(caps, key):
    value = caps.get(key)
    return None if value is None else float(value)


def over(value, cap):
    return cap is not None and value > cap * (1 + EPS) + EPS


def judge(move, scan, caps, protect):
    """(category, broken caps) for one planned move inside a layer.

    Only the firmware trace and the file's markers are used: the move's own distances, cruise
    speed and acceleration as planned, the ;TYPE: in force on its line and the command it came from.
    """
    n = move["n"]
    dx, dy, dz, de = move["d"]
    xy = math.hypot(dx, dy)
    v, a, dist = move["v"], move["a"], move["dist"]
    broken = []
    if move["src"] == "firmware":
        word = scan.word[n]
        if TOOL.match(word):
            if over(v, cap_of(caps, "dockSpeed")):
                broken.append("dock speed")
            return "dock", broken
        if word == FIRST_USE:
            return "first-use purge and wipe", broken
        if word == "PRINT_END":
            if over(v, cap_of(caps, "dockSpeed")):
                broken.append("PRINT_END speed")
            return "PRINT_END", broken
        category = "firmware routine " + word
        if over(v, cap_of(caps, "travelSpeed")):
            broken.append("speed")
        if over(a, cap_of(caps, "accel")):
            broken.append("accel")
        return category, broken
    if xy == 0 and dz == 0:
        # Retract and prime: Hush never changes them, and the extruder's own limits apply.
        return "extrude only", broken
    if xy == 0:
        category = "Z only"
    elif de > 0:
        category = "outer wall" if scan.ftype[n] == "Outer wall" else "print"
    elif de < 0:
        category = "wipe"
    else:
        category = "travel"
    protected = protect and category == "outer wall"
    if category != "Z only" and not protected:
        cap = cap_of(caps, "printSpeed" if category in ("print", "outer wall") else "travelSpeed")
        if over(v, cap):
            broken.append("speed")
        # What the line asks for: every move passes through the speeds below the one it reaches.
        # A wipe is let off, because its speed is also the speed of its retract.
        if category != "wipe" and any(b["from"] < move["req"] - EPS * b["from"] and move["req"] < b["to"] * (1 - EPS)
                                      for b in caps.get("avoidSpeeds") or ()):
            broken.append("speed to avoid")
    if not protected and over(a, cap_of(caps, "accel")):
        broken.append("accel")
    if dz:
        share = abs(dz) / dist
        if over(v * share, cap_of(caps, "zVelocity")):
            broken.append("Z speed")
        if over(a * share, cap_of(caps, "zAccel")):
            broken.append("Z accel")
    if protected:
        category = "outer wall, left as sliced"
    return category, broken


def check_moves(trace_path, scan, line_map, quiet, caps_at, protect):
    """Every planned move in a quiet layer against that layer's caps, and the limits in force there."""
    limit_lines, limit_values = [], []
    categories, violations, examples = {}, {}, []
    checked = 0
    in_force = {"square_corner_velocity": 0.0, "max_z_velocity": 0.0, "max_z_accel": 0.0}
    in_force_over = {}
    last_quiet = bool(quiet) and quiet[-1]
    for r in trace_records(trace_path):
        if r["k"] == "limits":
            limit_lines.append(r["n"])
            limit_values.append(r)
            continue
        n = r["n"]
        layer = scan.layer_of(n)
        if layer is None or layer < 0 or layer >= len(quiet):
            continue
        is_end = n == scan.print_end and r["src"] == "firmware"
        if is_end and not last_quiet:
            continue
        if not is_end and not quiet[layer]:
            continue
        caps = caps_at[layer]
        category, broken = judge(r, scan, caps, protect)
        entry = categories.setdefault(category, {"moves": 0, "maxSpeed": 0.0, "maxAccel": 0.0})
        entry["moves"] += 1
        entry["maxSpeed"] = max(entry["maxSpeed"], round(r["v"], 3))
        entry["maxAccel"] = max(entry["maxAccel"], round(r["a"], 3))
        if category != "extrude only":
            checked += 1
        for b in broken:
            violations[b] = violations.get(b, 0) + 1
        if broken and len(examples) < 20:
            examples.append({"layer": layer, "line": line_map[n - 1] if n <= len(line_map) else 0,
                             "category": category, "broken": broken, "speed": round(r["v"], 3),
                             "accel": round(r["a"], 3), "requestedSpeed": round(r["req"], 3),
                             "distances": [round(x, 5) for x in r["d"]]})
        if r["src"] == "gcode":
            i = bisect_left(limit_lines, n) - 1
            held = limit_values[i] if i >= 0 else None
            if held:
                for key, cap_key in (("square_corner_velocity", "squareCornerVelocity"),
                                     ("max_z_velocity", "zVelocity"), ("max_z_accel", "zAccel")):
                    in_force[key] = max(in_force[key], held[key])
                    if over(held[key], cap_of(caps, cap_key)):
                        name = key + " in force"
                        in_force_over[name] = in_force_over.get(name, 0) + 1
    for name, count in in_force_over.items():
        violations[name] = count
    return {"checked": checked, "violations": sum(violations.values()), "byCap": violations,
            "categories": dict(sorted(categories.items())), "maxInForce": in_force, "examples": examples}


def stock_counts(trace_path, scan, level_caps, own_caps):
    """For the input file: per level, protect on and off, and layer, the planned moves that break
    that level's caps. Shows how much each run's cap check had to catch. `own_caps` adds plans
    with caps of their own: name -> (caps of each layer or None, protect)."""
    counts = {(level, protect): [0] * scan.layers for level in level_caps for protect in (True, False)}
    counts.update({name: [0] * scan.layers for name in own_caps})
    avoided = {name: 0 for name in own_caps}
    for r in trace_records(trace_path):
        if r["k"] != "move":
            continue
        layer = scan.layer_of(r["n"])
        if layer is None or layer < 0:
            continue
        for level, caps in level_caps.items():
            for protect in (True, False):
                if judge(r, scan, caps, protect)[1]:
                    counts[(level, protect)][layer] += 1
        for name, (caps_at, protect) in own_caps.items():
            if layer < len(caps_at) and caps_at[layer] is not None:
                broken = judge(r, scan, caps_at[layer], protect)[1]
                counts[name][layer] += bool(broken)
                avoided[name] += "speed to avoid" in broken
    return counts, avoided


def caps_by_layer(record_plate):
    """The caps Hush says it applied to each layer; None for a layer it left as sliced."""
    policies = {p["id"]: p for p in record_plate["policies"]}
    return [policies.get(level) for level in record_plate["levels"]]


# --- reading what Hush wrote -----------------------------------------------------------------

def header_of(gcode):
    lines = []
    for raw in gcode.split(b"\n", 400)[:400]:
        if raw.startswith(b"; hush:"):
            lines.append(raw[len(b"; hush:"):].strip().decode("ascii", "replace"))
    return lines


def header_plan(lines):
    """The per-layer flags the `plan=` lines of the header spell out."""
    flags = []
    for line in lines:
        if not line.startswith("plan="):
            continue
        for run in line[len("plan="):].split(","):
            span, _, level = run.partition(":")
            first, _, last = span.partition("-")
            count = int(last or first) - int(first) + 1
            flags += [level != "normal"] * count
    return flags


def header_value(lines, key):
    for line in lines:
        for word in line.split():
            if word.startswith(key + "="):
                return word[len(key) + 1:]
    return None


HEADER_CAPS = (("travelSpeed", "travel"), ("printSpeed", "print"), ("accel", "accel"),
               ("squareCornerVelocity", "corner"), ("zAccel", "z_accel"), ("zVelocity", "z_velocity"),
               ("dockSpeed", "dock"))


def header_policies(lines):
    """Every `policy id=...` line of the header: id -> its words."""
    found = {}
    for line in lines:
        if line.startswith("policy "):
            words = dict(word.split("=", 1) for word in line.split() if "=" in word)
            found[words.get("id")] = words
    return found


def same_cap(written, cap):
    if written is None:
        return False
    if cap is None:
        return written == "sliced"
    try:
        return float(written) == float(cap)
    except ValueError:
        return False


def not_in_the_middle(q):
    """What is wrong with quiet layers that should be one stretch with normal ones on both sides."""
    if not any(q):
        return ["no quiet layer"]
    problems = []
    first = q.index(True)
    last = len(q) - 1 - q[::-1].index(True)
    if not all(q[first:last + 1]):
        problems.append("the quiet layers are not one stretch")
    if first == 0 or last == len(q) - 1:
        problems.append("no normal layer on one side of the quiet stretch (layers %d to %d of %d)"
                        % (first, last, len(q)))
    return problems


def check_every_option(problems, quiet, header, record_plate):
    """The caps may be loosened ones, so the file has to state those Hush reported, for each level in use."""
    budget = record_plate.get("budget") or {}
    if not any(quiet) and budget.get("requested", LEAST_LIMIT) < LEAST_LIMIT:
        if record_plate.get("changed"):
            problems = problems + ["Hush said the time allowed is too short for a quieter print, but changed the file"]
        return {"ok": not problems, "problems": problems, "note": "%.0f s allowed are too few for limits that make a "
                "difference; Hush said so and changed nothing" % budget["requested"]}
    problems = problems + not_in_the_middle(list(quiet))
    used = {level for level in record_plate["levels"] if level != "normal"}
    written = header_policies(header)
    for policy in record_plate["policies"]:
        if policy["id"] not in used:
            continue
        words = written.get(policy["id"])
        if words is None:
            problems.append("the header has no policy line for %s" % policy["id"])
            continue
        for key, header_key in HEADER_CAPS:
            if not same_cap(words.get(header_key), policy[key]):
                problems.append("header says %s=%s for %s, Hush reported %s"
                                % (header_key, words.get(header_key), policy["id"], policy[key]))
        bands = ",".join("%g-%g" % (b["from"], b["to"]) for b in policy.get("avoidSpeeds") or ())
        if words.get("avoid", "") != bands:
            problems.append("header says avoid=%s for %s, Hush reported %s" % (words.get("avoid"), policy["id"], bands))
    if "own" not in used:
        problems.append("no layer has the own limits")
    return {"ok": not problems, "problems": problems, "note": None if len(used) > 1 else "one level only: the layers "
            "are longer than the second window"}


def check_plan(plan, quiet, header, fw_layers, record_plate, caps):
    problems = []
    if fw_layers != len(quiet):
        problems.append("Hush planned %d layers, the firmware ran %d" % (len(quiet), fw_layers))
    if any(quiet) and header_plan(header) != list(quiet):
        problems.append("the file's plan= header does not match the plan Hush reported")
    if plan == "every":
        return check_every_option(problems, quiet, header, record_plate)
    policy = record_plate.get("policy") or {}
    for key in MOTION_CAPS:
        if policy.get(key) != caps.get(key):
            problems.append("reported %s %s, the level says %s" % (key, policy.get(key), caps.get(key)))
    if any(quiet):
        for key, header_key in HEADER_CAPS:
            written = header_value(header, header_key)
            if not same_cap(written, caps[key]):
                problems.append("header says %s=%s, the level says %s" % (header_key, written, caps[key]))
    q = list(quiet)
    warnings = [w["code"] for w in record_plate.get("warnings", [])]
    note = None
    if plan == "whole":
        if not all(q):
            problems.append("not every layer is quiet")
    elif plan == "hours":
        problems += not_in_the_middle(q)
    elif plan == "ab":
        if not any(q) and "ab-test-too-short" in warnings:
            note = "print too short for an A/B test; Hush said so and changed nothing"
            if record_plate.get("changed"):
                problems.append("Hush said the print is too short for an A/B test, but changed the file")
        elif not any(q):
            problems.append("no quiet block")
        elif any(q[:2]):
            problems.append("the first two layers are not left as sliced")
    return {"ok": not problems, "problems": problems, "note": note}


def check_container(original_path, saved_path, plates, record_plates):
    """.md5 members, untouched members, and the prediction written for each plate."""
    problems = []
    with zipfile.ZipFile(original_path) as zo, zipfile.ZipFile(saved_path) as zs:
        before, after = set(zo.namelist()), set(zs.namelist())
        if before != after:
            problems.append("members differ: added %s, removed %s" % (sorted(after - before), sorted(before - after)))
        replaced = set()
        for number in plates:
            member = "Metadata/plate_%d.gcode" % number
            body = zs.read(member)
            replaced |= {member, member + ".md5"}
            if member + ".md5" in before:
                stored = zs.read(member + ".md5")
                if stored != hashlib.md5(body).hexdigest().upper().encode():
                    problems.append("%s.md5 is %r, the member's MD5 is %s"
                                    % (member, stored[:40], hashlib.md5(body).hexdigest().upper()))
        replaced.add("Metadata/slice_info.config")
        for name in sorted(before & after - replaced):
            if zo.read(name) != zs.read(name):
                problems.append("member %s changed" % name)
        if "Metadata/slice_info.config" in after:
            info = zs.read("Metadata/slice_info.config").decode("utf-8", "replace")
            for number, rec in zip(plates, record_plates):
                block = next((b for b in re.findall(r"<plate>.*?</plate>", info, re.S)
                              if re.search(r'key="index" value="%d"' % number, b)), "")
                m = re.search(r'key="prediction" value="(\d+)"', block)
                want = round(rec["predicted"]["after"])
                if m is None or abs(int(m.group(1)) - want) > 1:
                    problems.append("plate %d: slice_info prediction %s, Hush predicted %d s"
                                    % (number, m.group(1) if m else None, want))
    for rec in record_plates:
        if rec.get("reopened") != "identical":
            problems.append("%s: opening the saved file again gives different G-code" % rec["plate"])
    return {"ok": not problems, "problems": problems}


# --- one input file ----------------------------------------------------------------------------

class Original:
    """The input file's own firmware run, per plate: its timeline and how many of its moves each
    level's caps would have caught."""

    def __init__(self, input_path, number, out_base, level_caps, own_caps):
        self.input_path, self.number = input_path, number
        rc, folder, console = firmware(input_path, out_base, number)
        self.console = console.strip()
        self.accept = read_json(os.path.join(folder, "accept.json"))
        self.timeline = read_json(os.path.join(folder, "timeline.json"))
        self.ok = rc == 0 and self.accept["ok"]
        self.counts, self.avoided = stock_counts(
            os.path.join(folder, "trace.jsonl"), Scan(os.path.join(folder, "input.gcode")), level_caps,
            own_caps) if self.ok else (None, None)
        clean_firmware_folder(folder, not self.ok)


INSERTED = b" ; hush+"
CHANGED = b" ; hush "


def sliced_in_output_layout(original_gcode, output_gcode):
    """The input's commands at the output's byte positions.

    In batch mode, after the firmware has waited for its moves (end of the start block, a
    toolhead's first-use purge), the next moves it plans depend on where klippy's 4096-byte reads
    of the input fall (see verify/README.md). Every line Hush adds moves them. So normal layers
    are timed against this file: a line Hush added becomes a comment of the same length, a line
    Hush changed becomes the sliced line padded with a comment to the same length, and comment
    lines (the `; hush:` header, the estimates Hush rewrites) stay as Hush wrote them, since the
    firmware reads nothing in them. Its moves are the input's, its read boundaries the output's.
    Returns (bytes, None) or (None, why it cannot be built).
    """
    source = original_gcode.split(b"\n")
    out = []
    k = 0
    for line in output_gcode.split(b"\n"):
        if line.startswith(b"; hush:"):
            out.append(line)
            continue
        if line.endswith(INSERTED):
            out.append(b";" + b" " * (len(line) - 1))
            continue
        if k >= len(source):
            return None, "the output has more unmarked lines than the input"
        sliced = source[k]
        k += 1
        if line == sliced or (line.lstrip().startswith(b";") and sliced.lstrip().startswith(b";")):
            out.append(line)
        elif CHANGED in line and len(line) >= len(sliced) + 2:
            out.append(sliced + b" ;" + b" " * (len(line) - len(sliced) - 2))
        else:
            return None, "output line %d differs from the input without a Hush mark long enough to pad" % len(out)
    if k != len(source):
        return None, "the input has %d lines the output does not" % (len(source) - k)
    layout = b"\n".join(out)
    if len(layout) != len(output_gcode):
        return None, "the layout is %d bytes, the output %d" % (len(layout), len(output_gcode))
    return layout, None


def check_normal_layers(gcode, quiet, timeline, original, run_dir, suffix):
    if all(quiet):
        return {"ok": True, "compared": 0, "different": [], "note": "every layer is quiet"}
    control, why = None, None
    if any(quiet):
        control, why = sliced_in_output_layout(plate_bytes(original.input_path, original.number), gcode)
        if control is None:
            return {"ok": False, "problems": ["cannot lay the input out like the output: " + why]}
    reference = original.timeline
    if control is not None:
        path = os.path.join(run_dir, "input-as-laid-out%s.gcode" % suffix)
        with open(path, "wb") as f:
            f.write(control)
        rc, folder, console = firmware(path, os.path.join(run_dir, "fw-input-as-laid-out" + suffix), None, moves=False)
        os.remove(path)
        if rc != 0:
            return {"ok": False, "problems": ["the firmware did not accept the input laid out like the output: "
                                              + console.strip()[-300:]]}
        reference = read_json(os.path.join(folder, "timeline.json"))
        clean_firmware_folder(folder, False)
    fw_layers = [l["duration"] for l in timeline["layers"]]
    ref_layers = [l["duration"] for l in reference["layers"]]
    if not len(fw_layers) == len(ref_layers) == len(quiet):
        return {"ok": False, "problems": ["layer counts differ: input %d, output %d, plan %d"
                                          % (len(ref_layers), len(fw_layers), len(quiet))]}
    compared, differ = 0, []
    for i, q in enumerate(quiet):
        if q or (i > 0 and quiet[i - 1]) or (i + 1 < len(quiet) and quiet[i + 1]):
            continue
        compared += 1
        if abs(fw_layers[i] - ref_layers[i]) > SAME_LAYER_SECONDS:
            differ.append({"layer": i, "input": ref_layers[i], "output": fw_layers[i]})
    return {"ok": not differ, "compared": compared, "different": differ[:10],
            "reference": "the input laid out like the output" if control is not None else "the input",
            "note": "layers next to a quiet one are left out: the planner looks ahead across the layer change"}


def check_plate(*, plan, level, input_path, output_path, number, run_dir, record_plate, original, level_caps,
                sim_scale=1.0, unhush_result=None):
    """Every check of one plate of one run. Returns the row matrix.json keeps."""
    caps = level_caps[level]
    label = plate_label(number)
    suffix = "" if number is None else "-plate-%d" % number
    checks = {}
    gcode = plate_bytes(output_path, number)
    if number is None:
        gcode_path = output_path
    else:
        gcode_path = os.path.join(run_dir, "plate-%d.gcode" % number)
        with open(gcode_path, "wb") as f:
            f.write(gcode)
    quiet = record_plate["quiet"]
    header = header_of(gcode)

    rc, folder, console = firmware(output_path, os.path.join(run_dir, "fw" + suffix), number)
    accept = read_json(os.path.join(folder, "accept.json"))
    timeline = read_json(os.path.join(folder, "timeline.json"))
    errors = accept["errors"]
    checks["firmware"] = {"ok": rc == 0 and accept["ok"] and not errors, "exitCode": rc,
                          "commit": accept.get("firmware"), "errors": errors[:10]}

    checks["plan"] = check_plan(plan, quiet, header, len(timeline["layers"]), record_plate, caps)
    if quiet and not any(quiet):
        checks["plan"]["quietLayers"] = 0

    scan = Scan(os.path.join(folder, "input.gcode"))
    commands = sorted({c.split(None, 1)[0].upper() for _, c in scan.not_run_hush if c})
    moving = [c for _, c in scan.not_run_hush if c and c.split(None, 1)[0].upper() not in NO_MOTION]
    checks["hush lines"] = {"ok": not moving, "notRun": len(scan.not_run_hush), "notRunCommands": commands,
                            "note": "lines Hush changed or added before the first layer that the harness does not "
                                    "run; they set fans or the progress figure and move nothing"
                                    if commands and not moving else None}

    _, line_map, _ = prep_gcode.prepare(prep_gcode.read_gcode(gcode_path), settle_seconds=0)
    protect = header_value(header, "protect_surface")
    if not any(quiet) and not header:
        # Hush left the file as sliced (an A/B test on a print too short for one); the plan
        # check holds it to that, and no move is quiet.
        checks["caps"] = {"ok": True, "checked": 0, "violations": 0, "aboveCapsInInput": 0,
                          "note": "no quiet layer: Hush wrote no header and changed nothing"}
    elif checks["firmware"]["ok"] and protect in ("0", "1"):
        moves = check_moves(os.path.join(folder, "trace.jsonl"), scan, line_map, quiet,
                            caps_by_layer(record_plate) if plan == "every" else [caps] * len(quiet), protect == "1")
        moves["protectSurface"] = protect == "1"
        if original.counts is not None:
            if plan == "every":
                moves["avoidedInInput"] = original.avoided[level]
            counts = original.counts[level if plan == "every" else (level, protect == "1")]
            moves["aboveCapsInInput"] = sum(c for c, q in zip(counts, quiet) if q)
        moves["ok"] = moves["violations"] == 0
        checks["caps"] = moves
    else:
        checks["caps"] = {"ok": False, "problems": ["not run: the firmware rejected the file"
                                                    if not checks["firmware"]["ok"]
                                                    else "the header has no protect_surface=0 or 1"]}

    sim_path = os.path.join(run_dir, "sim%s.json" % suffix)
    sim = sim_timeline(gcode_path, sim_path)
    if sim_scale != 1.0:
        sim["total"] *= sim_scale
        for layer in sim["layers"]:
            layer["duration"] *= sim_scale
    result = timeline_compare.compare(timeline, sim)
    write_json(os.path.join(run_dir, "compare%s.json" % suffix), result)
    judged = [l for l in result["layers"] if l["judged"]]
    worst = max(judged, key=lambda l: abs(l["errorPct"] or 0), default=None)
    checks["timing"] = {"ok": result["pass"], "failures": result["failures"][:5],
                        "firmwareTotal": timeline["total"], "simulatorTotal": round(sim["total"], 4),
                        "error": result.get("total", {}).get("error"), "errorPct": result.get("total", {}).get("errorPct"),
                        "worstLayer": None if worst is None else {"index": worst["index"], "errorPct": worst["errorPct"],
                                                                  "error": worst["error"]}}

    allowed = record_plate["options"].get("addAtMost")
    if allowed is not None and checks["firmware"]["ok"]:
        # The limit is on the time by the clock, with the waits for a nozzle to heat, and those get
        # shorter in a slower print: the next one is told to heat as many moves ahead as before. The
        # firmware in batch mode has no heat. So its moves take the place of the simulator's, and the
        # waits stay the ones Hush worked out.
        predicted = record_plate["predicted"]
        added = predicted["after"] - predicted["before"] + timeline["total"] - sim["total"]
        checks["plan"].update(addedSeconds=round(added, 3), allowedSeconds=round(allowed, 3),
                              addedMotionSeconds=round(timeline["total"] - original.timeline["total"], 3))
        if added > allowed + ADDED_SECONDS:
            checks["plan"]["ok"] = False
            checks["plan"]["problems"].append("takes %.1f s longer, %.1f s were allowed" % (added, allowed))

    checks["normal layers"] = check_normal_layers(gcode, quiet, timeline, original, run_dir, suffix)

    restored = unhush_result if unhush_result is not None else record_plate.get("unhush")
    checks["unhush"] = {"ok": restored == "identical", "result": restored}
    checks["hush"] = {"ok": True, "changed": record_plate.get("changed"),
                      "warnings": sorted({w["code"] for w in record_plate.get("warnings", [])})}
    if plan == "whole" and not record_plate.get("changed"):
        checks["hush"] = dict(checks["hush"], ok=False, problems=["the whole-print output is the input unchanged"])

    failed = [name for name in CHECKS if name in checks and not checks[name]["ok"]]
    clean_firmware_folder(folder, bool(failed))
    if number is not None and not failed:
        os.remove(gcode_path)
    quiet_count = sum(1 for q in quiet if q)
    return {"plate": label, "layers": len(quiet), "quietLayers": quiet_count, "checks": checks, "failed": failed}


def harness_error(input_name, level, plan, plate, error):
    return {"input": input_name, "level": level, "plan": plan, "plate": plate, "layers": None,
            "quietLayers": None, "checks": {}, "failed": ["harness"], "harnessError": error}


def own_caps(hush_dir, number):
    """level -> the caps of each layer and `protect` of its run with every option."""
    found = {}
    for level in LEVELS:
        record = read_json(os.path.join(hush_dir, "%s-every" % level, "hush.json"))
        plate = next((p for p in record["plates"] if number is None or p["plate"] == plate_label(number)), None)
        if plate:
            found[level] = (caps_by_layer(plate), plate["protectSurface"])
    return found


def input_firmware_dir(out_root, path, number):
    return os.path.join(out_root, os.path.basename(path), "input-fw" + ("" if number is None else "-plate-%d" % number))


def run_matrix(inputs, out_root, jobs, keep, only=None):
    started = time.monotonic()
    os.makedirs(out_root, exist_ok=True)
    level_caps = {}
    for path in inputs:
        hush_dir = os.path.join(out_root, os.path.basename(path))
        shutil.rmtree(hush_dir, ignore_errors=True)
        os.makedirs(hush_dir)
    # Big files first, so that no long run is left to start when the others are done.
    by_size = sorted(inputs, key=os.path.getsize, reverse=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        list(pool.map(lambda path: bun_hush(path, os.path.join(out_root, os.path.basename(path))), by_size))
    for path in inputs:
        level_caps.update(read_json(os.path.join(out_root, os.path.basename(path), "levels.json"))["levels"])
    print("matrix: Hush ran on %d file(s) in %.0f s" % (len(inputs), time.monotonic() - started), flush=True)

    originals = {}
    plates = [(path, number) for path in by_size for number in plate_numbers(path)]
    # One run builds the firmware image if it is missing, and the others wait for it: the smallest file.
    if plates:
        path, number = plates.pop()
        originals[(path, number)] = Original(path, number, input_firmware_dir(out_root, path, number), level_caps,
                                              own_caps(os.path.join(out_root, os.path.basename(path)), number))
    # Processes, not threads: judging the moves is Python work, and threads would take turns at it.
    with concurrent.futures.ProcessPoolExecutor(max_workers=jobs) as pool:
        futures = {pool.submit(Original, path, number, input_firmware_dir(out_root, path, number), level_caps,
                               own_caps(os.path.join(out_root, os.path.basename(path)), number)): (path, number) for path, number in plates}
        for future in concurrent.futures.as_completed(futures):
            originals[futures[future]] = future.result()
    print("matrix: the firmware ran the %d input plate(s), %.0f s so far" % (len(originals), time.monotonic() - started),
          flush=True)

    rows = []
    runs = [(level, plan) for level in LEVELS for plan in PLANS if only in (None, "%s-%s" % (level, plan))]
    with concurrent.futures.ProcessPoolExecutor(max_workers=jobs) as pool:
        futures = {}
        for path in by_size:
            name = os.path.basename(path)
            for level, plan in runs:
                run_dir = os.path.join(out_root, name, "%s-%s" % (level, plan))
                record = read_json(os.path.join(run_dir, "hush.json"))
                for number in plate_numbers(path):
                    futures[pool.submit(one_plate, path, name, level, plan, run_dir, record, number,
                                        originals[(path, number)], level_caps)] = (name, level, plan, number)
        done = 0
        for future in concurrent.futures.as_completed(futures):
            rows.append(future.result())
            done += 1
            row = rows[-1]
            print("matrix: %3d/%d  %-34s %-8s %-6s %s" % (done, len(futures), row["input"], row["level"], row["plan"],
                                                         "ok" if not row["failed"] else "FAILED: " + ", ".join(row["failed"])),
                  flush=True)

    for path in inputs:
        for level in LEVELS:
            for plan in PLANS:
                run_dir = os.path.join(out_root, os.path.basename(path), "%s-%s" % (level, plan))
                failed = any(r["failed"] for r in rows if r["input"] == os.path.basename(path)
                             and r["level"] == level and r["plan"] == plan)
                if not keep and not failed:
                    for out in glob.glob(os.path.join(run_dir, "output.*")):
                        os.remove(out)
    rows.sort(key=lambda r: (r["input"], LEVELS.index(r["level"]), PLANS.index(r["plan"]), r["plate"] or ""))
    return rows, level_caps, time.monotonic() - started


def one_plate(path, name, level, plan, run_dir, record, number, original, level_caps):
    plate = plate_label(number)
    try:
        if record.get("error"):
            return {"input": name, "level": level, "plan": plan, "plate": plate, "layers": None, "quietLayers": None,
                    "checks": {"hush": {"ok": False, "problems": [record["error"]]}}, "failed": ["hush"]}
        if not original.ok:
            return harness_error(name, level, plan, plate, "the firmware rejected the input file itself: "
                                 + original.console[-300:])
        record_plate = next(p for p in record["plates"] if number is None or p["plate"] == plate)
        output = os.path.join(run_dir, record["output"])
        row = check_plate(plan=plan, level=level, input_path=path, output_path=output, number=number, run_dir=run_dir,
                          record_plate=record_plate, original=original, level_caps=level_caps)
        if number is not None:
            plates = plate_numbers(path)
            container = check_container(path, output, plates, [p for p in record["plates"]])
            row["checks"]["container"] = container
            if not container["ok"]:
                row["failed"].append("container")
        row.update(input=name, level=level, plan=plan, slicedTotal=original.timeline["total"])
        return row
    except Exception as e:  # noqa: BLE001 - one broken run must not hide the others
        return harness_error(name, level, plan, plate, "%s: %s\n%s" % (type(e).__name__, e, traceback.format_exc()[-1500:]))


# --- evidence ----------------------------------------------------------------------------------

def fmt_int(n):
    return "{:,}".format(n)


def summary(rows):
    plates = [r for r in rows if "harness" not in r["failed"]]
    timing = [r for r in plates if "timing" in r["checks"] and r["checks"]["timing"].get("error") is not None]
    worst_total = max(timing, key=lambda r: abs(r["checks"]["timing"]["error"]), default=None)
    worst_pct = max(timing, key=lambda r: abs(r["checks"]["timing"]["errorPct"] or 0), default=None)
    layered = [r for r in timing if r["checks"]["timing"]["worstLayer"]]
    worst_layer = max(layered, key=lambda r: abs(r["checks"]["timing"]["worstLayer"]["errorPct"] or 0), default=None)
    caps = [r["checks"]["caps"] for r in plates if r["checks"].get("caps", {}).get("checked") is not None]
    containers = [r for r in plates if "container" in r["checks"]]
    normal = [r["checks"]["normal layers"] for r in plates if "compared" in r["checks"].get("normal layers", {})]
    return {
        "files": len({r["input"] for r in rows}),
        "runs": len(rows),
        "accepted": sum(1 for r in plates if r["checks"].get("firmware", {}).get("ok")),
        "failedRuns": sum(1 for r in rows if r["failed"]),
        "failedChecks": sorted({c for r in rows for c in r["failed"]}),
        "worstTotalError": None if worst_total is None else {
            "run": run_name(worst_total), "seconds": worst_total["checks"]["timing"]["error"],
            "pct": worst_total["checks"]["timing"]["errorPct"], "firmwareTotal": worst_total["checks"]["timing"]["firmwareTotal"]},
        "worstTotalErrorPct": None if worst_pct is None else {
            "run": run_name(worst_pct), "seconds": worst_pct["checks"]["timing"]["error"],
            "pct": worst_pct["checks"]["timing"]["errorPct"], "firmwareTotal": worst_pct["checks"]["timing"]["firmwareTotal"]},
        "worstLayerErrorPct": None if worst_layer is None else dict(
            worst_layer["checks"]["timing"]["worstLayer"], run=run_name(worst_layer)),
        "movesChecked": sum(c["checked"] for c in caps),
        "aboveCapsInInput": sum(c.get("aboveCapsInInput", 0) for c in caps),
        "avoidedInInput": sum(c.get("avoidedInInput", 0) for c in caps),
        "capViolations": sum(c["violations"] for c in caps),
        "normalLayersCompared": sum(n["compared"] for n in normal),
        "normalLayersDifferent": sum(len(n["different"]) for n in normal),
        "unhushIdentical": sum(1 for r in plates if r["checks"].get("unhush", {}).get("ok")),
        "containers": len(containers),
        "containersOk": sum(1 for r in containers if r["checks"]["container"]["ok"]),
    }


def run_name(row):
    return "%s%s %s %s" % (row["input"], " " + row["plate"] if row["plate"] and row["input"].endswith(".3mf") else "",
                           row["level"], PLAN_NAMES[row["plan"]])


def git_state():
    try:
        out = subprocess.run(["git", "describe", "--always", "--dirty"], cwd=ROOT, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, timeout=30)
        return out.stdout.decode().strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def firmware_commit(rows):
    return next((r["checks"]["firmware"]["commit"] for r in rows if r["checks"].get("firmware", {}).get("commit")),
                None)


def evidence_section(kind, data):
    s = data["summary"]
    lines = []
    w = lines.append
    w("Written by `bash verify/matrix.sh%s`; do not edit by hand. Rows: `verify/evidence/%s`."
      % (" --corpus" if kind == "corpus" else "", os.path.basename(data["file"])))
    w("")
    w("Engine: the working tree at `%s`, Hush version %s. Firmware: u1-klipper `%s` in batch mode, which is the "
      "firmware's code on a PC, not a printer: no sound, no heat, no hardware." % (
          data["engine"]["git"], data["engine"]["hushVersion"], data["firmware"]))
    w("")
    w("| | |")
    w("|---|---|")
    w("| Files | %d |" % s["files"])
    w("| Runs (file or plate × 3 levels × 4 plans) | %d |" % s["runs"])
    w("| Accepted by the firmware, no error, no unknown command | %d |" % s["accepted"])
    if s["worstTotalError"]:
        t = s["worstTotalError"]
        w("| Largest simulator error, whole print | %+.3f s (%+.3f %%) of %.1f s, %s |" % (
            t["seconds"], t["pct"], t["firmwareTotal"], t["run"]))
    if s["worstTotalErrorPct"] and s["worstTotalErrorPct"]["run"] != (s["worstTotalError"] or {}).get("run"):
        t = s["worstTotalErrorPct"]
        w("| Largest simulator error in per cent, whole print | %+.3f %% (%+.3f s of %.1f s), %s |" % (
            t["pct"], t["seconds"], t["firmwareTotal"], t["run"]))
    if s["worstLayerErrorPct"]:
        t = s["worstLayerErrorPct"]
        w("| Largest simulator error, one layer of 5 s or more | %+.3f %% (%+.4f s), layer %d of %s |" % (
            t["errorPct"], t["error"], t["index"], t["run"]))
    w("| Planned moves in quiet layers checked against the caps | %s |" % fmt_int(s["movesChecked"]))
    w("| Moves in the same layers of the input that break the caps | %s |" % fmt_int(s["aboveCapsInInput"]))
    w("| Moves there that ask for a speed to avoid (plan \"every option\") | %s |" % fmt_int(s["avoidedInInput"]))
    w("| Cap violations in Hush's output, speeds to avoid included | %s |" % fmt_int(s["capViolations"]))
    w("| Normal layers timed against the input | %s, %s different |" % (
        fmt_int(s["normalLayersCompared"]), fmt_int(s["normalLayersDifferent"])))
    w("| `unhush` gives back the input byte for byte | %d of %d |" % (s["unhushIdentical"], s["runs"]))
    if s["containers"]:
        w("| `.gcode.3mf`: `.md5` matches, other members untouched | %d of %d |" % (s["containersOk"], s["containers"]))
    w("| Failed runs | %d%s |" % (s["failedRuns"], " (" + ", ".join(s["failedChecks"]) + ")" if s["failedChecks"] else ""))
    w("")
    w(time_cost_table(data))
    if kind == "fixtures":
        w("| File | Level | Plan | Quiet layers | Firmware | Firmware total (s) | Simulator error | "
          "Moves checked | Breaking the caps in the input | Violations | Normal layers equal | unhush | Result |")
        w("|---|---|---|---:|---|---:|---:|---:|---:|---:|---|---|---|")
        for r in data["rows"]:
            c = r["checks"]
            t, caps, normal = c.get("timing", {}), c.get("caps", {}), c.get("normal layers", {})
            w("| %s | %s | %s | %s of %s | %s | %s | %s | %s | %s | %s | %s | %s | %s |" % (
                r["input"] + (" " + r["plate"] if r["plate"] and len(plate_set(data, r["input"])) > 1 else ""),
                r["level"], PLAN_NAMES[r["plan"]], r["quietLayers"], r["layers"],
                "accepted" if c.get("firmware", {}).get("ok") else "REJECTED",
                "%.3f" % t["firmwareTotal"] if t.get("firmwareTotal") is not None else "-",
                "%+.3f s (%+.3f %%)" % (t["error"], t["errorPct"]) if t.get("error") is not None else "-",
                fmt_int(caps["checked"]) if "checked" in caps else "-",
                fmt_int(caps["aboveCapsInInput"]) if "aboveCapsInInput" in caps else "-",
                fmt_int(caps["violations"]) if "violations" in caps else "-",
                ("%d of %d" % (normal["compared"] - len(normal["different"]), normal["compared"])
                 if "compared" in normal else "-") if r["plan"] != "whole" else "none left",
                "identical" if c.get("unhush", {}).get("ok") else "DIFFERENT",
                "pass" if not r["failed"] else "FAIL: " + ", ".join(r["failed"])))
    else:
        w("| File | Runs | Accepted | Largest simulator error, whole print | Moves checked | Violations | Result |")
        w("|---|---:|---:|---:|---:|---:|---|")
        names = sorted({r["input"] for r in data["rows"]})
        for name in names:
            group = [r for r in data["rows"] if r["input"] == name]
            timed = [r["checks"]["timing"] for r in group if r["checks"].get("timing", {}).get("error") is not None]
            worst = max(timed, key=lambda t: abs(t["errorPct"]), default=None)
            caps = [r["checks"]["caps"] for r in group if "checked" in r["checks"].get("caps", {})]
            failed = sorted({c for r in group for c in r["failed"]})
            w("| %s | %d | %d | %s | %s | %s | %s |" % (
                name, len(group), sum(1 for r in group if r["checks"].get("firmware", {}).get("ok")),
                "%+.3f %% (%+.3f s)" % (worst["errorPct"], worst["error"]) if worst else "-",
                fmt_int(sum(c["checked"] for c in caps)), fmt_int(sum(c["violations"] for c in caps)),
                "pass" if not failed else "FAIL: " + ", ".join(failed)))
    return "\n".join(lines) + "\n"


def firmwares_section():
    """One row for each firmware version the sample files were run on, newest first."""
    lines = ["Written by `bash verify/matrix.sh --firmware <version>`; do not edit by hand. The same files, levels, "
             "plans and checks as above, on the code of each release.", "",
             "| Firmware | Commit | Runs | Accepted | Moves checked | Cap violations | Largest simulator error, "
             "whole print | `unhush` identical | Failed runs |",
             "|---|---|---:|---:|---:|---:|---:|---:|---:|"]
    for version, commit in FIRMWARES.items():
        path = os.path.join(HERE, "evidence", evidence_name(version))
        if not os.path.exists(path):
            continue
        data = read_json(path)
        s = data["summary"]
        worst = s["worstTotalErrorPct"]
        lines.append("| %s | `%s` | %d | %d | %s | %s | %s | %d | %d |" % (
            version, (data["firmware"] or commit)[:8], s["runs"], s["accepted"], fmt_int(s["movesChecked"]),
            fmt_int(s["capViolations"]), "%+.3f %%" % worst["pct"] if worst else "-", s["unhushIdentical"],
            s["failedRuns"]))
    return "\n".join(lines) + "\n"


def evidence_name(version):
    return "matrix.json" if version == next(iter(FIRMWARES)) else "matrix-%s.json" % version


def time_cost_table(data):
    """What a whole quiet print costs, in the firmware's own planner time for both files, so the
    figure owners care about most does not rest on our simulator."""
    whole = [r for r in data["rows"] if r["plan"] == "whole" and r.get("slicedTotal")
             and r["checks"].get("timing", {}).get("firmwareTotal") is not None]
    keys = sorted({(r["input"], r["plate"]) for r in whole})
    if not keys:
        return ""
    out = ["Time cost of a whole quiet print: firmware planner time from the first layer to `PRINT_END`, "
           "heating not counted.", "",
           "| File | As sliced | " + " | ".join(level.capitalize() for level in LEVELS) + " |",
           "|---|---:|" + "---:|" * len(LEVELS)]
    for name, plate in keys:
        group = {r["level"]: r for r in whole if r["input"] == name and r["plate"] == plate}
        sliced = next(iter(group.values()))["slicedTotal"]
        cells = []
        for level in LEVELS:
            r = group.get(level)
            if r is None:
                cells.append("-")
                continue
            total = r["checks"]["timing"]["firmwareTotal"]
            cells.append("%s (%+.1f %%)" % (minutes(total), 100.0 * (total - sliced) / sliced))
        label = name + (" " + plate if plate and len(plate_set(data, name)) > 1 else "")
        out.append("| %s | %s | %s |" % (label, minutes(sliced), " | ".join(cells)))
    return "\n".join(out) + "\n"


def minutes(seconds):
    whole = int(round(seconds))
    return "%d h %02d min" % (whole // 3600, (whole % 3600) // 60) if whole >= 3600 else "%d min %02d s" % (whole // 60, whole % 60)


def plate_set(data, name):
    return {r["plate"] for r in data["rows"] if r["input"] == name}


def update_evidence(marker, text):
    path = os.path.join(HERE, "EVIDENCE.md")
    with open(path, encoding="utf-8") as f:
        evidence = f.read()
    block = re.compile(r"(<!-- %s -->\n)(.*?)(<!-- /%s -->\n)" % (re.escape(marker), re.escape(marker)), re.S)
    if not block.search(evidence):
        raise SystemExit("matrix: verify/EVIDENCE.md has no <!-- %s --> block" % marker)
    evidence = block.sub(lambda m: m.group(1) + text + m.group(3), evidence)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(evidence)


def hush_version():
    with open(os.path.join(ROOT, "packages", "core", "src", "marker.ts"), encoding="utf-8") as f:
        text = f.read()
    version = re.search(r"HUSH_VERSION = '([^']+)'", text)
    form = re.search(r"HUSH_FORMAT = (\d+)", text)
    return "%s, format %s" % (version.group(1) if version else "unknown", form.group(1) if form else "unknown")


# --- proving the checks can fail ---------------------------------------------------------------

def lines_of(gcode):
    return gcode.split(b"\n")


def layer_starts(lines):
    return [i for i, line in enumerate(lines) if line.startswith(b";LAYER_CHANGE")]


def edit_lines(gcode, edit):
    lines = lines_of(gcode)
    edit(lines, layer_starts(lines))
    return b"\n".join(lines)


def span(starts, lines, layer):
    return starts[layer], starts[layer + 1] if layer + 1 < len(starts) else len(lines)


def insert_after_layer_change(lines, starts, layer, text):
    # After ;LAYER_CHANGE and its ;Z: and ;HEIGHT: comments, where a command is part of the layer.
    at = starts[layer] + 1
    while at < len(lines) and lines[at].startswith((b";Z:", b";HEIGHT:")):
        at += 1
    lines.insert(at, text.encode() + b" ; hush+")


TRAVEL_CAPPED = re.compile(rb"^(G[01] (?:X\S+ )?(?:Y\S+ )?(?:Z\S+ )?)F(\d+(?:\.\d+)?)( ; hush F=(\d+(?:\.\d+)?))$")
ACCEL_LINE = re.compile(rb"^SET_VELOCITY_LIMIT ACCEL=\d+(?:\.\d+)?(?: ACCEL_TO_DECEL=\d+(?:\.\d+)?)?( ; hush.*)$")
PLAIN_XY_MOVE = re.compile(rb"^G1 X(-?\d+\.\d+) (Y\S+ E\S+)$")


def defects(quiet):
    """Each defect: (name, what it does, the check that has to fail, how the plate is changed)."""
    first = quiet.index(True)
    last = len(quiet) - 1 - quiet[::-1].index(True)
    normal = last + 3 if last + 3 < len(quiet) - 1 else first - 3

    def unknown(lines, starts):
        insert_after_layer_change(lines, starts, first, "HUSH_NO_SUCH_COMMAND")

    def travel(lines, starts):
        a, b = span(starts, lines, first)
        for i in range(a, b):
            m = TRAVEL_CAPPED.match(lines[i])
            if m and b" E" not in m.group(1):
                lines[i] = m.group(1) + b"F" + m.group(4) + m.group(3)

    def accel(lines, starts):
        a, b = span(starts, lines, first)
        for i in range(a, b):
            m = ACCEL_LINE.match(lines[i])
            if m:
                lines[i] = b"SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000" + m.group(1)

    def z_accel(lines, starts):
        insert_after_layer_change(lines, starts, first, "SET_MAX_Z_ACCEL A=500")

    def slow_normal(lines, starts):
        a, b = span(starts, lines, normal)
        lines.insert(b, b"SET_VELOCITY_LIMIT VELOCITY=500 ; hush+")
        insert_after_layer_change(lines, starts, normal, "SET_VELOCITY_LIMIT VELOCITY=40")

    def start_block(lines, starts):
        lines.insert(starts[0], b"G1 X100 Y100 F30000 ; hush+")

    def coordinate(lines, starts):
        a, b = span(starts, lines, first)
        for i in range(a, b):
            m = PLAIN_XY_MOVE.match(lines[i])
            if m:
                x = float(m.group(1)) + 0.001
                lines[i] = b"G1 X%.3f %s" % (x, m.group(2))
                return

    return [
        ("unknown command", "a command the firmware does not know, in the first quiet layer", "firmware", unknown),
        ("travel too fast", "the sliced F put back on the travel moves of the first quiet layer", "caps", travel),
        ("acceleration too high", "ACCEL=10000 on every acceleration line of the first quiet layer", "caps", accel),
        ("Z acceleration too high", "SET_MAX_Z_ACCEL A=500 at the start of the first quiet layer", "caps", z_accel),
        ("normal layer slowed", "SET_VELOCITY_LIMIT VELOCITY=40 over normal layer %d" % normal, "normal layers",
         slow_normal),
        ("move in the start block", "a travel move marked as Hush's before the first layer", "hush lines", start_block),
        ("coordinate changed", "X of one extrusion in the first quiet layer moved by 0.001 mm, without a mark",
         "unhush", coordinate),
    ]


def ask_for_an_avoided_speed(gcode, record_plate):
    """The first travel Hush kept out of a band, asked for in the middle of that band again. It stays
    under the travel limit, so only the check of the speeds to avoid can see it."""
    own = next(p for p in record_plate["policies"] if p["id"] == "own")
    band = next(b for b in own["avoidSpeeds"] if b["from"] < own["travelSpeed"] < b["to"])
    speed = (band["from"] + own["travelSpeed"]) / 2.0
    lines = lines_of(gcode)
    starts = layer_starts(lines)
    a, b = span(starts, lines, record_plate["levels"].index("own"))
    for i in range(a, b):
        m = TRAVEL_CAPPED.match(lines[i])
        if m and b" E" not in m.group(1) and float(m.group(2)) == band["from"] * 60:
            lines[i] = m.group(1) + b"F%d" % round(speed * 60) + m.group(3)
            return b"\n".join(lines)
    raise SystemExit("matrix: no travel move at the edge of a speed to avoid, nothing to break")


def rebuild_container(source_container, number, gcode, target, md5=None):
    member = "Metadata/plate_%d.gcode" % number
    with zipfile.ZipFile(source_container) as zi, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zo:
        for info in zi.infolist():
            data = zi.read(info.filename)
            if info.filename == member:
                data = gcode
            elif info.filename == member + ".md5":
                data = md5 if md5 is not None else hashlib.md5(gcode).hexdigest().upper().encode()
            zo.writestr(info, data)


def prove_checks(out_root, jobs):
    """Run the checks on Hush outputs broken on purpose. Every defect has to be caught by the
    check it is aimed at, and the unbroken output has to pass every check."""
    source = os.path.join(ROOT, "fixtures", "corpus", "box-1t-pla.gcode.3mf")
    name = os.path.basename(source)
    root = os.path.join(out_root, "prove-checks")
    shutil.rmtree(root, ignore_errors=True)
    os.makedirs(root)
    bun_hush(source, root)
    level_caps = read_json(os.path.join(root, "levels.json"))["levels"]
    level, number = "night", plate_numbers(source)[0]
    original = Original(source, number, os.path.join(root, "input-fw"), level_caps, own_caps(root, number))
    if not original.ok:
        raise SystemExit("matrix: the firmware rejected %s itself" % name)
    hours = read_json(os.path.join(root, "night-hours", "hush.json"))
    whole = read_json(os.path.join(root, "night-whole", "hush.json"))
    every = read_json(os.path.join(root, "night-every", "hush.json"))
    every_container = os.path.join(root, "night-every", every["output"])
    every_gcode = plate_bytes(every_container, number)
    base_container = os.path.join(root, "night-hours", hours["output"])
    record_plate = hours["plates"][0]
    gcode = plate_bytes(base_container, number)
    original_plate = os.path.join(root, "input-plate.gcode")
    with open(original_plate, "wb") as f:
        f.write(plate_bytes(source, number))

    cases = []
    for title, what, target, edit in defects(record_plate["quiet"]):
        cases.append({"name": title, "what": what, "target": target, "gcode": edit_lines(gcode, edit),
                      "plan": "hours", "record": record_plate, "scale": 1.0, "md5": None})
    cases.insert(0, {"name": "unbroken", "what": "Hush's output as written", "target": None, "gcode": gcode,
                     "plan": "hours", "record": record_plate, "scale": 1.0, "md5": None})
    cases.append({"name": "simulator 3 % slow", "what": "every layer of the simulator's timeline 3 % longer",
                  "target": "timing", "gcode": gcode, "plan": "hours", "record": record_plate, "scale": 1.03,
                  "md5": None})
    cases.append({"name": "wrong .md5", "what": "the .md5 member of the plate replaced by zeros",
                  "target": "container", "gcode": gcode, "plan": "hours", "record": record_plate, "scale": 1.0,
                  "md5": b"0" * 32})
    cases.append({"name": "whole print as quiet hours",
                  "what": "the whole-print output checked against the quiet-hours plan",
                  "target": "plan", "gcode": plate_bytes(os.path.join(root, "night-whole", whole["output"]), number),
                  "plan": "hours", "record": record_plate, "scale": 1.0, "md5": None})
    cases.append({"name": "unbroken, every option", "what": "Hush's output with every option, as written",
                  "target": None, "gcode": every_gcode, "plan": "every", "record": every["plates"][0], "scale": 1.0,
                  "md5": None, "container": every_container})
    cases.append({"name": "a speed to avoid", "what": "with every option: one travel asked for inside a speed to avoid, "
                  "under the travel limit", "target": "caps",
                  "gcode": ask_for_an_avoided_speed(every_gcode, every["plates"][0]), "plan": "every",
                  "record": every["plates"][0], "scale": 1.0, "md5": None, "container": every_container})

    def run_case(case):
        folder = os.path.join(root, "case-" + re.sub(r"[^a-z0-9]+", "-", case["name"].lower()).strip("-"))
        os.makedirs(folder)
        container = os.path.join(folder, name)
        rebuild_container(case.get("container", base_container), number, case["gcode"], container, case["md5"])
        plate_path = os.path.join(folder, "edited.gcode")
        with open(plate_path, "wb") as f:
            f.write(case["gcode"])
        restored = bun_unhush(plate_path, original_plate)
        row = check_plate(plan=case["plan"], level=level, input_path=source, output_path=container, number=number,
                          run_dir=folder, record_plate=case["record"], original=original, level_caps=level_caps,
                          sim_scale=case["scale"], unhush_result=restored)
        container_check = check_container(source, container, [number], [case["record"]])
        row["checks"]["container"] = container_check
        if not container_check["ok"]:
            row["failed"].append("container")
        caught = row["failed"] == [] if case["target"] is None else case["target"] in row["failed"]
        return {"defect": case["name"], "what": case["what"], "mustFail": case["target"], "failed": row["failed"],
                "caught": caught, "detail": {c: row["checks"][c] for c in row["failed"]}}

    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        results = list(pool.map(run_case, cases))
    return {"file": name, "level": level, "plan": "hours", "results": results}


def prove_section(data):
    lines = ["Written by `bash verify/matrix.sh --prove-checks`; do not edit by hand. Each row takes Hush's "
             "night quiet-hours output of `fixtures/corpus/%s`, breaks it in one way, and runs every check of the "
             "matrix on it. Edits carry Hush's marks where that keeps `unhush` exact, and the `.md5` member is "
             "rewritten for every edit but the one aimed at it, so each defect is seen by the check it is aimed at."
             % data["file"], "",
             "| Defect | What was done to the file | Check that has to fail | Checks that failed | Caught |",
             "|---|---|---|---|---|"]
    for r in data["results"]:
        lines.append("| %s | %s | %s | %s | %s |" % (
            r["defect"], r["what"], r["mustFail"] or "none (control)", ", ".join(r["failed"]) or "none",
            "yes" if r["caught"] else "**NO**"))
    return "\n".join(lines) + "\n"


# --- main ----------------------------------------------------------------------------------------

def find_inputs(corpus):
    if corpus:
        found = []
        for pattern in ("*.gcode", "*.gcode.3mf", "*.3mf"):
            found += glob.glob(os.path.join(ROOT, "corpus", "**", pattern), recursive=True)
        return sorted(set(found))
    found = glob.glob(os.path.join(ROOT, "fixtures", "corpus", "*.gcode")) + \
        glob.glob(os.path.join(ROOT, "fixtures", "corpus", "*.gcode.3mf"))
    return sorted(found)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*", help="print files (default: fixtures/corpus/)")
    ap.add_argument("--corpus", action="store_true", help="every print file under corpus/")
    ap.add_argument("--prove-checks", action="store_true", help="break an output on purpose, once per check")
    ap.add_argument("--firmware", choices=list(FIRMWARES), default=next(iter(FIRMWARES)), help="firmware release to run on")
    ap.add_argument("--jobs", type=int, default=max(1, min(os.cpu_count() or 1, 8)))
    ap.add_argument("--out", default=os.path.join(HERE, "out", "matrix"))
    ap.add_argument("--keep", action="store_true", help="keep outputs of passing runs")
    ap.add_argument("--only", choices=["%s-%s" % (l, p) for l in LEVELS for p in PLANS], help="one run of files you name")
    args = ap.parse_args()
    if args.only and not args.files:
        ap.error("--only goes with files you name")
    out_root = os.path.abspath(args.out)
    started = time.monotonic()
    stock = args.firmware == next(iter(FIRMWARES))
    if not stock:
        if args.corpus or args.prove_checks:
            ap.error("--firmware goes with the files in fixtures/corpus/ or files you name")
        os.environ["U1_KLIPPER_REF"] = FIRMWARES[args.firmware]

    if args.prove_checks:
        data = prove_checks(out_root, args.jobs)
        write_json(os.path.join(HERE, "evidence", "prove-checks.json"), data)
        update_evidence("matrix:prove-checks", prove_section(data))
        for r in data["results"]:
            print("prove-checks: %-28s must fail: %-14s failed: %-30s %s" % (
                r["defect"], r["mustFail"] or "nothing", ", ".join(r["failed"]) or "nothing",
                "caught" if r["caught"] else "NOT CAUGHT"))
        print("prove-checks: %.0f s" % (time.monotonic() - started))
        return 0 if all(r["caught"] for r in data["results"]) else 1

    inputs = [os.path.abspath(f) for f in args.files] or find_inputs(args.corpus)
    if not inputs:
        print("matrix: no input files", file=sys.stderr)
        return 2
    rows, level_caps, seconds = run_matrix(inputs, out_root, args.jobs, args.keep, args.only)
    kind = "corpus" if args.corpus else "fixtures"
    data = {
        "what": "Hush's output checked with Snapmaker's firmware code in Klipper batch mode. One row per run and "
                "plate. See verify/matrix.py for each check.",
        "engine": {"git": git_state(), "hushVersion": hush_version()},
        "firmware": firmware_commit(rows),
        "levels": level_caps,
        "summary": summary(rows),
        "rows": rows,
    }
    if args.files:
        target = os.path.join(out_root, "matrix.json")
    else:
        target = os.path.join(HERE, "evidence", "matrix-corpus.json" if args.corpus else evidence_name(args.firmware))
        os.makedirs(os.path.dirname(target), exist_ok=True)
    data["file"] = os.path.relpath(target, ROOT).replace("\\", "/")
    write_json(target, data)
    if not args.files:
        if stock:
            update_evidence("matrix:" + kind, evidence_section(kind, data))
        if not args.corpus:
            update_evidence("matrix:firmwares", firmwares_section())
    s = data["summary"]
    print("matrix: %d runs, %d accepted, %d cap violations in %s moves, %d failed run(s), %.0f s" % (
        s["runs"], s["accepted"], s["capViolations"], fmt_int(s["movesChecked"]), s["failedRuns"], seconds))
    print("matrix: wrote %s" % data["file"])
    if any("harness" in r["failed"] for r in rows):
        for r in rows:
            if "harness" in r["failed"]:
                print("matrix: harness error in %s: %s" % (run_name(r), r.get("harnessError", "")[:2000]),
                      file=sys.stderr)
        return 2
    return 1 if s["failedRuns"] else 0


if __name__ == "__main__":
    sys.exit(main())
