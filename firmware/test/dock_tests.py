#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Run firmware/hush_dock.cfg and firmware/extras/hush_dock.py against Snapmaker's U1 firmware code.

Runs in the u1-hush-fwtest image (see Dockerfile), with firmware/ mounted at /fw:

    docker run --rm --entrypoint python3 -v <repo>/firmware:/fw:ro u1-hush-fwtest /fw/test/dock_tests.py

Options: --undo, --jinja new|old, --jobs N, --only D1,D3.

--undo runs every check with none of the dock files installed and hush.cfg without its HUSH_DOCK
lines. Every test must then fail: that is how this runner shows that its checks would catch the
change being taken away.

It reuses run_tests.py: the same firmware in batch mode, the same shipped config, fixture print
and harness. What is checked is what the firmware's motion planner decided for each move of each
tool change. Nothing here has moved a motor or been compared with a physical printer.
"""
import argparse
import os
import re
import shutil
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_tests as rt  # noqa: E402

FW = rt.FW
STOCK = 5000.0      # switch_accel of every toolhead in lava/printer.cfg
SHIPPED = 2500.0    # switch_accel in firmware/hush_dock.cfg
FLOOR = 1000.0      # FLOOR in firmware/extras/hush_dock.py
MAX_SPEED = 12000.0  # the Extended Firmware's Max Speed tweak, Balanced tier
AUTOSAVE = "#*# <---------------------- SAVE_CONFIG ---------------------->"
DOCK_Y = 320.0      # the dock strokes start at Y 327.2 and end at 332.2 (xy_park_position - 5)
SLOW = 60.0         # slow_move_speed: the fastest of the strokes into and inside the dock
RECORDS = {"move", "mark", "say", "error", "problem", "raised", "done", "typed", "print_end"}
UNDO = False
STRIP_PROBLEMS = []

# The lines in hush.cfg that hand the level's acceleration to the live module. Removing them
# gives hush.cfg as it was before the module existed, which owners without the module must still
# get move for move.
ENTER_ADD = ('        {% if printer["hush_dock"] is defined %}\n'
             '            HUSH_DOCK ACCEL={hush.cap_accel}\n'
             '        {% endif %}\n')
LEAVE_ADD = ('        {% if printer["hush_dock"] is defined %}\n'
             '            HUSH_DOCK RESET=1\n'
             '        {% endif %}\n')


def bare(text):
    for add in (ENTER_ADD, LEAVE_ADD):
        if text.count(add) != 1:
            STRIP_PROBLEMS.append("hush.cfg does not hold this block exactly once: %s"
                                  % add.split("\n")[1].strip())
            continue
        text = text.replace(add, "")
    return text


# ---- building a run ---------------------------------------------------------------------------

make_base_config = rt.make_config


def make_config(dst, variant, sd_dir, extra="", vibration=None):
    """variant: words joined by '+'.
    ext       the Extended Firmware's layout: extended/klipper/*.cfg included at the end of
              printer.cfg, above the SAVE_CONFIG block, as its 01-add-klipper-includes.patch does
    maxspeed  with ext: a 10_max_speed.cfg in that folder, as the Max Speed tweak installs it
    end       stock layout: [include hush_dock.cfg] above the SAVE_CONFIG block
    top       stock layout, wrong place: [include hush_dock.cfg] below [include fluidd.cfg]
    live      [hush_dock] loaded, through extras/hush_dock_live.cfg
    hush      hush.cfg installed as firmware/README.md says
    bare      with hush: hush.cfg without its HUSH_DOCK lines (every hush run gets this under --undo)"""
    words = set(variant.split("+"))
    make_base_config(dst, "hush" if "hush" in words else "stock", sd_dir, extra, vibration)
    path = os.path.join(dst, "printer.cfg")
    with open(path) as f:
        lines = f.read().split("\n")
    at_top, at_end = [], []
    if "ext" in words:
        folder = os.path.join(dst, "extended", "klipper")
        os.makedirs(folder)
        if not UNDO:
            shutil.copy(os.path.join(FW, "hush_dock.cfg"), folder)
        if "maxspeed" in words:
            # Only the option that competes with hush_dock.cfg; the tweak's speeds do not matter here.
            with open(os.path.join(folder, "10_max_speed.cfg"), "w") as f:
                f.write("".join("[%s]\nswitch_accel: %g\n\n" % (s, MAX_SPEED)
                                for s in ("extruder", "extruder1", "extruder2", "extruder3")))
        at_end.append("[include extended/klipper/*.cfg]")
    for word, where in (("end", at_end), ("top", at_top)):
        if word in words and not UNDO:
            shutil.copy(os.path.join(FW, "hush_dock.cfg"), dst)
            where.append("[include hush_dock.cfg]")
    if "live" in words and not UNDO:
        shutil.copy(os.path.join(FW, "extras", "hush_dock_live.cfg"), dst)
        at_end.append("[include hush_dock_live.cfg]")
    if "hush" in words and ("bare" in words or UNDO):
        with open(os.path.join(FW, "hush.cfg")) as f:
            text = bare(f.read())
        with open(os.path.join(dst, "hush.cfg"), "w") as f:
            f.write(text)
    first = next(i for i, line in enumerate(lines) if line.startswith("[include "))
    end = lines.index(AUTOSAVE)
    lines[end:end] = at_end
    lines[first + 1:first + 1] = at_top
    with open(path, "w") as f:
        f.write("\n".join(lines))


def run_specs():
    night = ["HUSH LEVEL=night"]
    bad = ["HUSH_DOCK ACCEL=abc", "HUSH_DOCK ACCEL=-5", "HUSH_DOCK ACCEL=0", "HUSH_DOCK ACCEL=nan",
           "HUSH_DOCK ACCEL=inf", "HUSH_DOCK ACCEL=", "HUSH_DOCK RESET=yes"]
    levels = {"A": night, "B": ["HUSH LEVEL=silent"], "D": ["HUSH_OFF"]}
    return {
        "stock": dict(variant="stock", script=rt.play()),
        # -- the config file, in each place it can be loaded from
        "ext": dict(variant="ext", script=rt.play()),
        "ext_maxspeed": dict(variant="ext+maxspeed", script=rt.play()),
        "end": dict(variant="end", script=rt.play()),
        "top": dict(variant="top", script=rt.play()),
        # -- the live module typed at the console; the fixture changes tool after A and after B2,
        #    and PRINT_END parks the tool after D2
        "live_a": dict(variant="live", script=rt.play({
            "A": ["HUSH_DOCK ACCEL=2500"] + bad + ["HUSH_DOCK"], "B": ["HUSH_DOCK ACCEL=500"],
            "D": ["HUSH_DOCK RESET=1"]})),
        "live_b": dict(variant="live", script=rt.play({
            "A": ["HUSH_DOCK ACCEL=9000"], "B": ["HUSH_DOCK ACCEL=1200"]})),
        "time_1200": dict(variant="live", script=rt.play({"A": ["HUSH_DOCK ACCEL=1200"]})),
        "time_1000": dict(variant="live", script=rt.play({"A": ["HUSH_DOCK ACCEL=1000"]})),
        # -- the live module driven by hush.cfg
        "hush_levels": dict(variant="hush+live", script=rt.play(levels)),
        "hush_levels_plain": dict(variant="hush", script=rt.play(levels)),
        "hush_end": dict(variant="hush+live", script=rt.play(
            {"A": night}, after=["T1", "@mark idle_change"])),
        "hush_nomodule": dict(variant="hush", script=rt.play({"A": night})),
        "hush_bare": dict(variant="hush+bare", script=rt.play({"A": night})),
    }


# ---- reading a run ----------------------------------------------------------------------------

def changes(run, after=None, before=None):
    """The moves of each tool change, by the firmware command that made them: T0, T1, and PARK
    for PARK_EXTRUDER in PRINT_END. Every move these commands make uses switch_accel."""
    out = {}
    for m in run.moves(after, before):
        if not m["kin"]:
            continue
        if re.match(r"T\d+$", m["inner"]):
            out.setdefault(m["inner"], []).append(m)
        elif m["inner"].startswith("PARK_EXTRUDER"):
            out.setdefault("PARK", []).append(m)
    return out


def seconds(moves):
    return sum(sum(m["times"]) for m in moves)


def is_stroke(m):
    return m["y0"] > DOCK_Y and m["cruise_v"] <= SLOW + 1e-6


def accel_is(t, run, want, what, after=None, before=None):
    """Every move of each named tool change was planned at exactly this acceleration."""
    found = changes(run, after, before)
    for name, value in want.items():
        moves = found.get(name, [])
        # a park alone is 7 moves here, a pick alone 8, a full change 14
        if not t.need(len(moves) >= 6, "%s: only %d moves in %s" % (what, len(moves), name)):
            continue
        got = sorted({m["accel"] for m in moves})
        t.need(all(rt.near(m["accel"], value, 1e-9) for m in moves),
               "%s: %s was planned at %s mm/s2, expected %g" % (
                   what, name, "/".join("%g" % a for a in got), value))
    return found


def rest_identical(t, run, base, what):
    """Every move that is not part of a tool change is planned exactly as in the base run, and
    the limits at every snapshot are the same: the change touches tool changes and nothing else."""
    mine, theirs = run.of("move"), base.of("move")
    t.need(len(mine) == len(theirs), "%s: %d moves against %d" % (what, len(mine), len(theirs)))
    dock = {m["seq"] for moves in changes(run).values() for m in moves}
    pairs = [(a, b) for a, b in zip(mine, theirs) if a["seq"] not in dock]
    differ = [(a, b) for a, b in pairs if not rt.same_move(a, b) or a["line"] != b["line"]]
    if differ:
        a, b = differ[0]
        t.need(False, "%s: %d moves outside tool changes differ. First: move %d (line %s, %s) "
               "accel %g against %g" % (what, len(differ), a["seq"], a["line"], a["top"],
                                        a["accel"], b["accel"]))
    tags = [m["tag"] for m in run.of("mark") if base.mark(m["tag"]) is not None]
    for tag in tags:
        t.same(rt.lim(run.mark(tag)), rt.lim(base.mark(tag)), "%s: limits in force at %s" % (what, tag))
    return len(pairs), len(tags)


def strokes_keep_speed(t, run, base, what):
    """The strokes into and inside the dock, as the base run plans them, reach the same speed."""
    mine = {m["seq"]: m for m in run.of("move")}
    theirs = [m for moves in changes(base).values() for m in moves if is_stroke(m)]
    t.need(len(theirs) >= 6, "%s: only %d dock strokes" % (what, len(theirs)))
    pairs = [(mine.get(o["seq"]), o) for o in theirs]
    found = [m for m, _ in pairs if m is not None]
    t.need(len(found) == len(theirs), "%s: %d dock strokes missing" % (what, len(theirs) - len(found)))
    slower = [m for m, o in pairs if m is not None and not rt.near(m["cruise_v"], o["cruise_v"], 1e-9)]
    t.need(not slower, "%s: %d dock strokes peak at a different speed than in the base run" % (
        what, len(slower)))
    return found


def planned(run, after=None, before=None):
    """As measured: 'T1 2500, T0 2500, PARK 2500'."""
    return ", ".join("%s %s" % (k, "/".join("%g" % a for a in sorted({m["accel"] for m in v})))
                     for k, v in sorted(changes(run, after, before).items(), key=lambda kv: kv[1][0]["seq"]))


def said_count(run, text):
    return sum(1 for r in run.of("say") if text in r["msg"])


# ---- the tests --------------------------------------------------------------------------------

TESTS = []


def test(tid, title, proves, needs):
    def register(fn):
        TESTS.append((tid, title, proves, needs.split(), fn))
        return fn
    return register


@test("D1", "hush_dock.cfg in the Extended Firmware's extended/klipper/ folder",
      "Loaded the way the Extended Firmware loads its own files, every move of every tool change "
      "(both tool changes and the tool park at the end of the print) is planned at 2500 mm/s2, "
      "where the same print without the file plans them at 5000; every other move and every limit "
      "is the same as without the file; the strokes into the dock still reach 60 and 10 mm/s; the "
      "file sets switch_accel and nothing else; and it wins over the Extended Firmware's Max Speed "
      "tweak, which sets 12000.", "stock ext ext_maxspeed")
def t_extended(t, R):
    s, e, m = R("stock"), R("ext"), R("ext_maxspeed")
    t.clean(s, e, m)
    accel_is(t, s, {"T1": STOCK, "T0": STOCK, "PARK": STOCK}, "control, without the file")
    found = accel_is(t, e, {"T1": SHIPPED, "T0": SHIPPED, "PARK": SHIPPED}, "with hush_dock.cfg")
    others, tags = rest_identical(t, e, s, "with hush_dock.cfg")
    dock = strokes_keep_speed(t, e, s, "with hush_dock.cfg")
    accel_is(t, m, {"T1": SHIPPED, "T0": SHIPPED, "PARK": SHIPPED}, "with Max Speed's file as well")
    settings = {}
    section = None
    with open(os.path.join(FW, "hush_dock.cfg")) as f:
        for line in f:
            line = line.split("#")[0].rstrip()
            if line.startswith("["):
                section = line.strip("[]")
                settings[section] = []
            elif line.strip() and section is not None:
                settings[section].append(line.split(":")[0].strip())
    t.need(settings == {s: ["switch_accel"] for s in ("extruder", "extruder1", "extruder2", "extruder3")},
           "hush_dock.cfg sets more than switch_accel of the four toolheads: %s" % (settings,))
    t.note("planned mm/s2 without the file: %s; with it: %s (%s moves); %d other moves and the "
           "limits at %d snapshots identical to the print without the file; %d dock strokes peak "
           "at %s mm/s as without it; with a 10_max_speed.cfg next to it: %s" % (
               planned(s), planned(e), ", ".join("%s %d" % (k, len(v)) for k, v in sorted(found.items())),
               others, tags, len(dock),
               "/".join("%g" % v for v in sorted({round(x["cruise_v"], 6) for x in dock})), planned(m)))


@test("D2", "hush_dock.cfg on stock firmware, included at the end of printer.cfg",
      "Included above the SAVE_CONFIG block, every tool change move is planned at 2500 mm/s2 and "
      "nothing else changes. Included at the top of printer.cfg, where hush.cfg goes, the file "
      "does nothing, because printer.cfg's own switch_accel comes later and wins.",
      "stock end top")
def t_stock_install(t, R):
    s, e, top = R("stock"), R("end"), R("top")
    t.clean(s, e, top)
    accel_is(t, e, {"T1": SHIPPED, "T0": SHIPPED, "PARK": SHIPPED}, "included at the end")
    rest_identical(t, e, s, "included at the end")
    accel_is(t, top, {"T1": STOCK, "T0": STOCK, "PARK": STOCK}, "included at the top")
    n = rt.identical_moves(t, top.of("move"), s.of("move"), "included at the top")
    t.note("planned mm/s2, included at the end: %s. Included at the top: %s, and all %d moves "
           "identical to the print without the file" % (planned(e), planned(top), n))


@test("D3", "HUSH_DOCK, the live module, typed at the console during a print",
      "HUSH_DOCK ACCEL=2500 makes the next tool change 2500 mm/s2; seven bad values are refused "
      "with a message, raise no error and change nothing; 500 is raised to the 1000 floor; RESET=1 "
      "gives back 5000; 9000 is not taken above the configured 5000; without RESET the value lasts "
      "to the park at the end of the print. Moves outside tool changes and the limits the print "
      "runs on are the same as without the module.", "stock live_a live_b")
def t_live(t, R):
    s, a, b = R("stock"), R("live_a"), R("live_b")
    t.clean(s, a, b)
    accel_is(t, a, {"T1": 2500.0, "T0": FLOOR, "PARK": STOCK}, "2500, bad values, 500, RESET")
    accel_is(t, b, {"T1": STOCK, "T0": 1200.0, "PARK": 1200.0}, "9000, then 1200")
    t.need(said_count(a, "Nothing was changed.") == 7,
           "%d of 7 bad values were refused" % said_count(a, "Nothing was changed."))
    t.need(said_count(a, "below the floor") == 1, "ACCEL=500 was not reported as below the floor")
    t.need(said_count(a, "Hush dock: tool changes at 2500 mm/s2 (configured: 5000), ceiling 2500.") >= 1,
           "HUSH_DOCK with no parameters did not report 2500")
    for run in (a, b):
        rest_identical(t, run, s, run.name)
        strokes_keep_speed(t, run, s, run.name)
    t.note("planned mm/s2 for 2500, bad values, 500, RESET: %s; for 9000, then 1200: %s; %d bad "
           "values refused" % (planned(a), planned(b), said_count(a, "Nothing was changed.")))


@test("D4", "Quiet mode sets the tool change acceleration too, when the module is loaded",
      "With the module loaded, HUSH LEVEL=night makes tool changes 2500 mm/s2, LEVEL=silent 1200, "
      "HUSH_OFF 5000 again; when the print ends with quiet mode on, the final park is still quiet "
      "and the next tool change after the print is back at 5000. Moves outside tool changes and "
      "every limit are the same as without the module. Without the module, hush.cfg plans every "
      "move exactly as it does with its HUSH_DOCK lines taken out.",
      "hush_levels hush_levels_plain hush_end hush_nomodule hush_bare")
def t_hush(t, R):
    lv, plain, end, nomod, bare_run = (R(n) for n in ("hush_levels", "hush_levels_plain", "hush_end",
                                                       "hush_nomodule", "hush_bare"))
    t.need(not STRIP_PROBLEMS, "; ".join(STRIP_PROBLEMS))
    t.clean(lv, plain, end, nomod, bare_run)
    accel_is(t, lv, {"T1": 2500.0, "T0": 1200.0, "PARK": STOCK}, "night, silent, HUSH_OFF")
    rest_identical(t, lv, plain, "night, silent, HUSH_OFF")
    accel_is(t, end, {"T1": 2500.0, "T0": 2500.0, "PARK": 2500.0}, "night to the end",
             before="after_print")
    accel_is(t, end, {"T1": STOCK}, "a tool change typed after the print", after="after_print")
    state = rt.hush_of(end.mark("after_print") or {})
    t.need(state.get("mode") == "off", "quiet mode is '%s' after the print" % state.get("mode"))
    n, tags = rt.identical_runs(t, nomod, bare_run, "hush.cfg without the module")
    t.note("planned mm/s2 for night, silent, HUSH_OFF: %s; quiet to the end of the print: %s, and "
           "after it: %s; without the module %d moves and %d snapshots identical to hush.cfg "
           "without its HUSH_DOCK lines" % (planned(lv), planned(end, before="after_print"),
                                             planned(end, after="after_print"), n, tags))


# ---- what a softer tool change costs ----------------------------------------------------------

def timing(R):
    rows = [("stock", STOCK), ("ext", SHIPPED), ("time_1200", 1200.0), ("time_1000", FLOOR)]
    found = {}
    for name, accel in rows:
        run = R(name)
        if not run.clean():
            print("        %s did not finish cleanly, no timing" % name)
            return
        found[accel] = {k: (seconds(v), len(v)) for k, v in changes(run).items()}
    base = found[STOCK]
    print("INFO  V2  Time per tool change, from the firmware's own plan of each move")
    print(rt.wrap("Sum of the planned acceleration, cruise and deceleration time of every move the "
                  "tool change command made. Waits for sensors and the firmware's 2.5 s fan wait "
                  "are not moves and are not counted. Fixture file, Jinja2 not involved.", "        "))
    print("        %-26s %s" % ("tool change acceleration", "".join("%14s" % ("%g mm/s2" % a) for _, a in rows)))
    for key, label in (("T1", "T0 to T1 (park, pick)"), ("T0", "T1 to T0 (park, pick)"),
                       ("PARK", "park at print end")):
        if key not in base:
            continue
        cells = []
        for _, accel in rows:
            sec = found[accel].get(key, (0.0, 0))[0]
            cells.append("%7.3f s" % sec + ("" if accel == STOCK else " %+.2f" % (sec - base[key][0])))
        print("        %-26s %s" % (label, "".join("%14s" % c for c in cells)))
    print("        moves per change: %s" % ", ".join("%s %d" % (k, v[1]) for k, v in sorted(base.items())))
    # Under quiet mode the dock travel is already held to the level's top speed, so the softer
    # ramps cost less there. Same script, hush.cfg with and without the proposed change.
    quiet, plain = R("hush_levels"), R("hush_levels_plain")
    if quiet.clean() and plain.clean():
        q, p = changes(quiet), changes(plain)
        print(rt.wrap("With hush.cfg on, which already holds the dock travel to the level's top "
                      "speed (without the module, then with it):", "        "))
        for key, label in (("T1", "night, 200 mm/s: 5000 -> 2500"), ("T0", "silent, 170 mm/s: 5000 -> 1200")):
            a, b = seconds(p[key]), seconds(q[key])
            print("        %-34s %7.3f s -> %7.3f s  %+.2f s" % (label, a, b, b - a))


# ---- main -------------------------------------------------------------------------------------

def main():
    global UNDO
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--undo", action="store_true", help="install none of the dock files")
    ap.add_argument("--jobs", type=int, default=max(1, min(8, (os.cpu_count() or 2) - 1)))
    ap.add_argument("--jinja", default="new", choices=("new", "old"))
    ap.add_argument("--only", default="", help="comma-separated test ids, e.g. D1,D3")
    args = ap.parse_args()
    UNDO = args.undo
    rt.WORK = os.environ.get("HUSH_WORK", "/tmp/hush-dock-test")
    rt.make_config = make_config

    os.makedirs("/home/lava/printer_data/klippy", exist_ok=True)  # the firmware hard-codes it
    extras = os.path.join(rt.KLIPPER, "klippy", "extras")
    shutil.copy(os.path.join(HERE, "hush_harness.py"), extras)
    module = os.path.join(extras, "hush_dock.py")
    if os.path.exists(module):
        os.remove(module)
    if not UNDO:
        shutil.copy(os.path.join(FW, "extras", "hush_dock.py"), extras)
    shutil.rmtree(rt.WORK, ignore_errors=True)

    with open(os.path.join(rt.KLIPPER, "COMMIT")) as f:
        commit = f.read().strip()
    print("Hush dock tests: hush_dock.cfg and extras/hush_dock.py against Snapmaker's u1-klipper at %s"
          % commit)
    if UNDO:
        print("--undo: none of the dock files installed, hush.cfg without its HUSH_DOCK lines. "
              "Every test must FAIL.")
    print("Klipper batch mode on the shipped lava/printer.cfg and lava/fluidd.cfg. No printer is "
          "involved.\n")

    only = {x.strip().upper() for x in args.only.split(",") if x.strip()}
    selected = [x for x in TESTS if not only or x[0] in only]
    specs = run_specs()
    timed = {"stock", "ext", "time_1200", "time_1000", "hush_levels", "hush_levels_plain"}
    wanted = sorted({n for x in selected for n in x[3]} | (timed if not only or "V" in only else set()))
    started = time.time()
    runs = [rt.Run(n, jinja=args.jinja, files=[rt.FIXTURE], kinds=RECORDS, **specs[n]) for n in wanted]
    done = rt.run_all(runs, args.jobs)
    print("%d firmware runs of the fixture file in %.0f s (Jinja2 %s)\n" % (
        len(runs), time.time() - started, rt.JINJA_VERSIONS[args.jinja]))
    pick = rt.Pick(done, args.jinja)
    passed, failed = [], []
    for tid, title, proves, needs, fn in selected:
        ok = rt.report(tid, title, proves, [("", rt.run_check(fn, pick))])
        (passed if ok else failed).append(tid)
    if not only or "V" in only:
        timing(pick)
    print("\n%d passed, %d failed, in %.0f s" % (len(passed), len(failed), time.time() - started))
    if failed:
        print("failed: " + ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception:
        import traceback
        traceback.print_exc()
        code = 2
    sys.exit(code)
