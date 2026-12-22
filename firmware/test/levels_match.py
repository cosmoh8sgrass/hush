#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Fail when the levels in firmware/hush.cfg drift from the G-code rewriter's levels.

The rewriter (packages/core/src/levels.ts) and the macro pack (firmware/hush.cfg) both offer
evening, night and silent. An owner who uses both must get the same ceilings for the same name.
This test reads:

  - the rewriter's LEVELS, by importing levels.ts with bun, so no TypeScript is parsed here;
  - hush.cfg's variable_levels and floors, the way Klipper reads them (configparser with
    Klipper's options, then ast.literal_eval, as klippy/extras/gcode_macro.py does);
  - the ceilings run_tests.py expects to find in force on the firmware;
  - the level table in firmware/README.md.

Runs on the host, not in the firmware image, because the image holds nothing from this
repository but firmware/. Needs python3 and bun.

    python3 firmware/test/levels_match.py

Exit status: 0 when everything matches, 1 on any drift, 2 when a file could not be read.
"""

import ast
import configparser
import importlib.util
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FW = os.path.dirname(HERE)
REPO = os.path.dirname(FW)
LEVELS_TS = os.path.join(REPO, "packages", "core", "src", "levels.ts")
QUIET = ("evening", "night", "silent")

# hush.ts CAUTIOUS_AUX_FAN: the rewriter limits the auxiliary fan to half instead of switching it
# off when it cannot tell that the filament allows it. A console command never knows the
# filament, so the macro pack always takes that branch.
CAUTIOUS_AUX_FAN = 0.5

README_ROWS = {
    "XY top speed, mm/s": "velocity",
    "XY acceleration, mm/s²": "accel",
    "Corner speed, mm/s": "corner",
    "Bed speed, mm/s": "z_velocity",
    "Bed acceleration, mm/s²": "z_accel",
}


class Unreadable(Exception):
    pass


def rewriter_levels():
    script = "import { LEVELS } from %s; console.log(JSON.stringify(LEVELS));" % json.dumps(
        LEVELS_TS.replace(os.sep, "/"))
    try:
        done = subprocess.run(["bun", "-e", script], capture_output=True, text=True, timeout=60)
    except FileNotFoundError:
        raise Unreadable("bun is not on PATH")
    if done.returncode != 0:
        raise Unreadable("bun could not import %s: %s" % (LEVELS_TS, done.stderr.strip()[-400:]))
    return json.loads(done.stdout)


def cfg_settings():
    # klippy/configfile.py reads every config file with these options.
    parser = configparser.RawConfigParser(strict=False, inline_comment_prefixes=(";", "#"))
    with open(os.path.join(FW, "hush.cfg"), encoding="utf-8") as f:
        parser.read_string(f.read())
    section = "gcode_macro _HUSH_SETTINGS"
    if not parser.has_section(section):
        raise Unreadable("hush.cfg has no [%s]" % section)
    get = lambda name: ast.literal_eval(parser.get(section, "variable_" + name))
    return get("levels"), float(get("min_velocity")), float(get("min_z_velocity"))


def expected_by_run_tests():
    # Importing run_tests.py would otherwise leave a __pycache__ folder in the repository.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("run_tests", os.path.join(HERE, "run_tests.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.LEVELS


def readme_table():
    with open(os.path.join(FW, "README.md"), encoding="utf-8") as f:
        text = f.read()
    rows = {}
    for label, key in README_ROWS.items():
        m = re.search(r"^\| %s \| ([^|]+) \| ([^|]+) \| ([^|]+) \|" % re.escape(label), text, re.M)
        if not m:
            raise Unreadable("firmware/README.md has no level table row %r" % label)
        rows[key] = [float(v.strip().replace(",", "")) for v in m.groups()]
    return rows


def main():
    try:
        ts = rewriter_levels()
        cfg, min_velocity, min_z_velocity = cfg_settings()
        tests = expected_by_run_tests()
        readme = readme_table()
    except (Unreadable, OSError, ValueError, SyntaxError, configparser.Error) as e:
        print("levels_match: could not read: %s" % e)
        return 2

    drift = []

    def same(where, level, key, got, want):
        if got is None or abs(float(got) - float(want)) > 1e-9:
            drift.append("%s, %s %s: %s, levels.ts gives %s" % (where, level, key, got, want))

    if set(cfg) != set(QUIET):
        drift.append("hush.cfg levels are %s, levels.ts has %s" % (sorted(cfg), list(QUIET)))
    for level in QUIET:
        policy = ts[level]
        aux = policy["auxFanMax"]
        # One XY top speed on the firmware for print and travel moves: the macro pack holds the
        # travel speed (README "Limitations" 2).
        want = {
            "velocity": policy["travelSpeed"],
            "accel": policy["accel"],
            "corner": policy["squareCornerVelocity"],
            "z_velocity": policy["zVelocity"],
            "z_accel": policy["zAccel"],
            "aux_fan": 100.0 if aux is None else 100.0 * max(aux, CAUTIOUS_AUX_FAN),
            "cover_fan": 100.0 if policy["coverFanMax"] is None else 100.0 * policy["coverFanMax"],
        }
        row = cfg.get(level, {})
        for key, value in want.items():
            same("hush.cfg", level, key, row.get(key), value)
        extra = set(row) - set(want)
        if extra:
            drift.append("hush.cfg, %s has keys levels.ts has no counterpart for: %s" % (level, sorted(extra)))

        in_force = (max(want["velocity"], min_velocity), want["accel"], want["corner"],
                    max(want["z_velocity"], min_z_velocity), want["z_accel"])
        for key, got, value in zip(("velocity", "accel", "corner", "z_velocity", "z_accel"),
                                   tests.get(level, (None,) * 5), in_force):
            same("run_tests.py LEVELS (after the hush.cfg floors)", level, key, got, value)

        column = QUIET.index(level)
        for key, values in readme.items():
            value = in_force[("velocity", "accel", "corner", "z_velocity", "z_accel").index(key)]
            same("firmware/README.md level table (after the floors)", level, key, values[column], value)

    if drift:
        print("levels_match: %d difference(s) between levels.ts and the macro pack:" % len(drift))
        for line in drift:
            print("  " + line)
        return 1
    print("levels_match: hush.cfg, run_tests.py and firmware/README.md hold the levels.ts ceilings "
          "for %s (top speed and bed speed after the %g and %g mm/s floors)."
          % (", ".join(QUIET), min_velocity, min_z_velocity))
    return 0


if __name__ == "__main__":
    sys.exit(main())
