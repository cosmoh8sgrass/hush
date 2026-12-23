#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Run firmware/hush.cfg against Snapmaker's own U1 firmware code, without a printer.

Runs inside the u1-hush-fwtest image (see Dockerfile), with firmware/ mounted at /fw:

    docker run --rm -v <repo>/firmware:/fw:ro u1-hush-fwtest
    docker run --rm -v <repo>/firmware:/fw:ro -v <repo>/corpus/dryrun:/corpus:ro u1-hush-fwtest

The second form adds the tests on real sliced files; without a /corpus folder they are reported
as skipped. Options go after the image name: --only N1,R1 (F for the real files, V for the
timing), --jinja new|old, --jobs N, --no-bench, --commit. For an older firmware:

    docker build --build-arg U1_KLIPPER_REF=7ac453b -t u1-hush-fwtest:2.1.0 firmware/test
    docker run --rm -v <repo>/firmware:/fw:ro u1-hush-fwtest:2.1.0 --commit 7ac453b

Each test starts the firmware's real klippy.py in batch mode on Snapmaker's shipped printer.cfg
and fluidd.cfg, with hush.cfg included by one line exactly as the README tells an owner to do it,
and reads back what the firmware's motion planner decided. Nothing here moves a motor, and nothing
here has been compared with a physical printer.

The way the shipped config is made loadable without hardware, and the way a sliced file's start
block is reduced, are adapted from u1-dryrun
(https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0; dryrun/prep_cfg.py,
dryrun/prep_gcode.py, dryrun/run.py). Changed here: hush.cfg is included, the layer counter line
is kept, line numbers are preserved, and the runs are compared with each other instead of being
analysed for scars.

Exit status: 0 when every test passed, 1 when any failed, 2 when the harness itself broke.
"""
import argparse
import concurrent.futures
import glob
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
FW = os.path.dirname(HERE)
KLIPPER = os.environ.get("U1_KLIPPER", "/opt/klipper")
DICTS = os.environ.get("U1_DICTS", "/opt/dicts")
OLD_JINJA = "/opt/jinja2-2.11"
# Firmware 2.2.0, as in the Dockerfile. An image of another release is named with --commit.
COMMIT = "ec74215"
WORK = os.environ.get("HUSH_WORK", "/tmp/hush-test")

# Sections of the shipped config that talk to hardware or services absent in batch mode. The
# list is u1-dryrun's, found there by running klippy until it loaded. Kinematics, limits, macros
# and tool-change logic stay exactly as shipped.
#  - phase_stepping*: keeps klippy from exiting in batch mode; it only corrects motor phase.
#  - homing_xyz_override: real homing needs endstops; the harness declares axes homed instead.
#  - power_loss_check: its ready handler queries the MCU, which never answers in batch mode.
REMOVED_SECTIONS = re.compile(
    r"^(phase_stepping .*|phase_stepping_calibrate|mqtt|timelapse|fm175xx_reader|filament_detect"
    r"|resonance_tester|sc7a20 .*|lis2dw .*|sensor_accelerometer_identify .*"
    r"|gcode_macro SHAPER_CALIBRATE|homing_precise_corexy|homing_xyz_override"
    r"|power_loss_check( .*)?)$")

# What hush.cfg may add to the firmware, and nothing else.
HUSH_SECTIONS = {
    "gcode_macro _hush_settings", "gcode_macro _hush", "gcode_macro hush", "gcode_macro hush_off",
    "gcode_macro hush_status", "gcode_macro hush_in", "gcode_macro hush_cancel_timers",
    "gcode_macro _hush_arm", "gcode_macro _hush_disarm", "gcode_macro hush_toggle", "gcode_macro _hush_alarm",
    "delayed_gcode _hush_timer_back", "gcode_macro _hush_timer", "gcode_macro _hush_tick", "gcode_macro _hush_enter",
    "gcode_macro _hush_leave", "gcode_macro _hush_step_out", "gcode_macro _hush_step_in",
    "gcode_macro set_velocity_limit", "gcode_macro m204",
    "delayed_gcode _hush_timer_start", "delayed_gcode _hush_timer_stop",
    "delayed_gcode _hush_watchdog",
    "gcode_macro _hush_night", "gcode_macro hush_night", "gcode_macro hush_clock",
    "gcode_macro _hush_night_read", "gcode_macro _hush_night_report",
    "gcode_macro _hush_night_decide", "gcode_macro _hush_night_ahead", "gcode_macro _hush_night_boot",
    "gcode_macro _hush_cover", "gcode_macro _hush_light",
    "delayed_gcode _hush_night_start", "delayed_gcode _hush_night_clock",
}
HUSH_COMMANDS = {
    "HUSH", "HUSH_OFF", "HUSH_STATUS", "HUSH_IN", "HUSH_CANCEL_TIMERS", "_HUSH", "_HUSH_SETTINGS",
    "_HUSH_ARM", "_HUSH_DISARM", "HUSH_TOGGLE", "_HUSH_ALARM", "_HUSH_TIMER", "_HUSH_TICK", "_HUSH_ENTER", "_HUSH_LEAVE", "_HUSH_STEP_OUT", "_HUSH_STEP_IN",
    "_HUSH_BASE_SET_VELOCITY_LIMIT", "M204.9",
    "_HUSH_NIGHT", "HUSH_NIGHT", "HUSH_CLOCK", "_HUSH_NIGHT_READ", "_HUSH_NIGHT_REPORT",
    "_HUSH_NIGHT_DECIDE", "_HUSH_NIGHT_AHEAD", "_HUSH_NIGHT_BOOT", "_HUSH_COVER", "_HUSH_LIGHT",
}
HUSH_WRAPPED = {"SET_VELOCITY_LIMIT": "_HUSH_BASE_SET_VELOCITY_LIMIT", "M204": "M204.9"}
FAN_SECTIONS = {"gcode_macro _hush_aux_fan", "gcode_macro m106", "gcode_macro m107"}
FAN_COMMANDS = {"_HUSH_AUX_FAN", "M106.9", "M107.9"}
FAN_WRAPPED = {"M106": "M106.9", "M107": "M107.9"}

# Options that hold the folder this test gave the run, different for every run, so they say
# nothing about hush.cfg: the sd card folder, and the bed mesh folder next to the config.
TEST_OWN_OPTIONS = (("virtual_sdcard", "path"), ("bed_mesh", "path"))

LEVELS = {  # the ceilings hush.cfg is expected to hold, after its floors: (velocity, accel,
            # corner, z_velocity, z_accel)
    "evening": (300.0, 5000.0, 8.0, 20.0, 250.0),
    "night": (200.0, 2500.0, 6.0, 15.0, 200.0),
    "silent": (170.0, 1200.0, 5.0, 10.0, 150.0),
    # Limits of an owner's own in the tests below. levels_match.py compares only the three above.
    "own": (250.0, 3000.0, 6.0, 15.0, 200.0),                             # on top of night
    "own_low": (170.0, 800.0, math.sqrt(3.2 * 800 / 100), 20.0, 100.0),   # evening, at every floor
}
EPS = 1e-6


# ---- building a run ---------------------------------------------------------------------------

def strip_sections(text, keep_vibration=False):
    out, skipping = [], False
    for line in text.splitlines():
        m = re.match(r"^\[([^\]]+)\]", line)
        if m:
            skipping = bool(REMOVED_SECTIONS.match(m.group(1))) and not (
                keep_vibration and m.group(1).startswith("phase_stepping"))
        out.append("#HUSHTEST " + line if skipping else line)
    return "\n".join(out) + "\n"


def write_vibration_tables(folder):
    """The two files Snapmaker's Motor Vibration Compensation has after its calibration, as the
    firmware's own code would save them, with a correction of zero everywhere."""
    sys.path.insert(0, os.path.join(KLIPPER, "klippy"))
    from extras.phase_stepping import PHASE_TABLE_SIZE, table_checksum
    with open(os.path.join(KLIPPER, "lava", "printer.cfg")) as f:
        shipped = f.read()
    for stepper in ("stepper_x", "stepper_y"):
        section = re.search(r"^\[%s\]\n(.*?)^\[" % stepper, shipped, re.M | re.S).group(1)
        document = {"version": 1, "stepper": stepper, "full_steps_per_rotation": 200,
                    "microsteps": int(re.search(r"^microsteps:\s*(\d+)", section, re.M).group(1)),
                    "dir_inverted": re.search(r"^dir_pin:\s*!", section, re.M) is not None,
                    "fwd": [0] * PHASE_TABLE_SIZE, "rev": [0] * PHASE_TABLE_SIZE}
        document["sha256"] = table_checksum(document)
        with open(os.path.join(folder, "phase_compensation_step_%s.json" % stepper), "w") as f:
            json.dump(document, f)


def make_config(dst, variant, sd_dir, extra="", vibration=None):
    """variant: 'stock', 'hush' or 'hush+fan'. vibration: None leaves the sections of Motor Vibration
    Compensation out; 'fresh', 'on' and 'off' keep them, as before and after the calibration."""
    os.makedirs(dst)
    src = os.path.join(KLIPPER, "lava")
    for name in os.listdir(src):
        if name.endswith(".cfg"):
            with open(os.path.join(src, name)) as f:
                text = strip_sections(f.read(), vibration is not None)
            with open(os.path.join(dst, name), "w") as f:
                f.write(text)
    path = os.path.join(dst, "printer.cfg")
    with open(path) as f:
        lines = f.read().split("\n")
    first_include = next(i for i, line in enumerate(lines) if line.startswith("[include "))
    added = []
    if variant in ("hush", "hush+fan"):
        # The README's stock-firmware install: the file next to printer.cfg, one include line.
        shutil.copy(os.path.join(FW, "hush.cfg"), dst)
        added.append("[include hush.cfg]")
    if variant == "hush+fan":
        shutil.copy(os.path.join(FW, "hush_aux_fan.cfg"), dst)
        added.append("[include hush_aux_fan.cfg]")
    lines[first_include + 1:first_include + 1] = added
    with open(path, "w") as f:
        # Later duplicate sections add to earlier ones in Klipper's config reader, which is how
        # the sd card path and a test's own settings are given without editing shipped text.
        f.write("[hush_harness]\n\n" + "\n".join(lines)
                + "\n[virtual_sdcard]\npath: %s\n\n%s\n" % (sd_dir, extra))
    # A U1 in use has a saved bed mesh, loaded at boot; without one that load is an error and
    # batch mode stops. A flat mesh on the shipped probe grid: zero Z correction.
    os.makedirs(os.path.join(dst, "snapmaker"))
    if vibration in ("on", "off"):
        write_vibration_tables(os.path.join(dst, "snapmaker"))
        with open(os.path.join(dst, "snapmaker", "phase_stepping.json"), "w") as f:
            json.dump({"auto_enable": vibration == "on"}, f)
    with open(os.path.join(dst, "snapmaker", "bed_mesh_default.json"), "w") as f:
        json.dump({"version": 1, "profile": {
            "points": [[0.0] * 13 for _ in range(13)],
            "mesh_params": {"min_x": 3.0, "max_x": 267.0, "min_y": 3.0, "max_y": 267.0,
                            "x_count": 13, "y_count": 13, "mesh_x_pps": 2, "mesh_y_pps": 2,
                            "algo": "bicubic", "tension": 0.2}}}, f)


class Run:
    """One klippy process: a config variant, files on its sd card, and a console script."""

    def __init__(self, name, variant, script, files=(), extra="", jinja="new", timeout=900,
                 env=None, digest=False, kinds=None, vibration=None):
        self.name, self.variant, self.script, self.files = name, variant, script, files
        self.extra, self.jinja, self.timeout = extra, jinja, timeout
        self.env, self.digest, self.kinds = env or {}, digest, kinds
        self.vibration = vibration
        self.dir = os.path.join(WORK, "%s.%s" % (name, jinja))
        self.rc = None
        self.seconds = 0.0
        self.records = []
        self.mcu = None

    def execute(self):
        shutil.rmtree(self.dir, ignore_errors=True)
        sd = os.path.join(self.dir, "sd")
        os.makedirs(sd)
        for path in self.files:
            shutil.copy(path, sd)
        make_config(os.path.join(self.dir, "cfg"), self.variant, sd, self.extra, self.vibration)
        with open(os.path.join(self.dir, "script.txt"), "w") as f:
            f.write("\n".join(self.script) + "\n")
        env = dict(os.environ, HUSH_TRACE=os.path.join(self.dir, "trace.jsonl"),
                   HUSH_SCRIPT=os.path.join(self.dir, "script.txt"), **self.env)
        if self.jinja == "old":
            env["PYTHONPATH"] = OLD_JINJA
        cmd = [sys.executable, "-W", "ignore", os.path.join(KLIPPER, "klippy/klippy.py"),
               os.path.join(self.dir, "cfg", "printer.cfg"), "-i", "/dev/stdin",
               "-o", os.path.join(self.dir, "mcu.out"), "-l", os.path.join(self.dir, "klippy.log"),
               "-d", os.path.join(DICTS, "at32f403a_config.dict")]
        for i in range(4):
            cmd += ["-d", "e%d=%s" % (i, os.path.join(DICTS, "at32f415_config.dict"))]
        start = time.time()
        # stdin stays open and empty: batch mode exits when its input ends
        p = subprocess.Popen(cmd, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL)
        try:
            self.rc = p.wait(timeout=self.timeout)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
            self.rc = "timeout"
        self.seconds = time.time() - start
        trace = os.path.join(self.dir, "trace.jsonl")
        if os.path.exists(trace):
            with open(trace) as f:
                for line in f:
                    try:
                        record = json.loads(line)
                    except ValueError:
                        continue  # a line cut short by a crash; the checks will miss its record
                    if self.kinds is None or record["t"] in self.kinds:
                        self.records.append(record)
        if self.digest and self.rc == 0:
            # In its own process: decoding is slow, and threads here would take turns.
            done = subprocess.run([sys.executable, os.path.abspath(__file__), "--digest", self.dir],
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            if done.returncode == 0:
                self.mcu = json.loads(done.stdout)
        return self

    # -- reading the trace --
    def of(self, kind):
        return [r for r in self.records if r["t"] == kind]

    def mark(self, tag):
        found = [r for r in self.records if r["t"] == "mark" and r["tag"] == tag]
        return found[-1] if found else None

    def moves(self, after=None, before=None):
        lo = self.mark(after)["seq"] if after else 0
        hi = self.mark(before)["seq"] if before else float("inf")
        return [r for r in self.records if r["t"] == "move" and lo < r["seq"] <= hi]

    def said(self):
        return "\n".join(r["msg"] for r in self.of("say"))

    def clean(self):
        """Ran to the end of its script with no G-code error and no harness problem."""
        return (self.rc == 0 and bool(self.of("done")) and not self.of("error")
                and not self.of("problem") and not self.of("raised"))

    def why_not_clean(self):
        bits = ["exit status %s" % (self.rc,)]
        for kind in ("error", "problem", "raised"):
            bits += ["%s: %s" % (kind, r.get("msg")) for r in self.of(kind)[:3]]
        if not self.of("done"):
            bits.append("script did not reach its end")
            log = os.path.join(self.dir, "klippy.log")
            if os.path.exists(log):
                with open(log, errors="replace") as f:
                    tail = [line.rstrip() for line in f.readlines()[-400:]]
                wanted = [line for line in tail if re.search(
                    r"Error|error|Traceback|Exception|raise |Config", line)]
                bits += wanted[-12:]
        return bits


def run_all(runs, jobs):
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        list(pool.map(lambda r: r.execute(), runs))
    return {(r.name, r.jinja): r for r in runs}


# ---- what would have gone to the motors -----------------------------------------------------

# What is compared is the sequence of commands each object on a controller receives: every
# stepper its queue_step commands, every pin its updates, in order. That decides the motion,
# because each command carries its own clock time.
#
# The raw bytes are not compared. Two runs of the same file on the unchanged firmware do not
# always write the same bytes, for three reasons, none of them motion:
#  - the host's sender thread interleaves the per-object streams by real time;
#  - the host reads its motor drivers over SPI on a wall-clock timer;
#  - the firmware sets each hotend fan ([heater_fan] sections) from a wall-clock timer.
# The last two give streams whose length depends on how long the run took, so they differ between
# two stock runs as well (test O1 and the control run of each real file show it). They are left
# out of the comparison and named in the report. Hush has no command that reaches either.
WALL_CLOCK = {"spi_send", "spi_transfer", "tmcuart_send"}
TIMER_SECTIONS = ("heater_fan", "controller_fan", "temperature_fan")
PIN_COMMANDS = ("queue_digital_out", "update_digital_out", "set_digital_out", "queue_pwm_out",
                "set_pwm_out")


_TIMER_PINS = []


def timer_pins():
    """(controller, pin) of every output the shipped config drives from a wall-clock timer."""
    if _TIMER_PINS:
        return _TIMER_PINS[0]
    pins, section = set(), ""
    with open(os.path.join(KLIPPER, "lava", "printer.cfg")) as f:
        for line in f:
            header = re.match(r"^\[([^\]]+)\]", line)
            if header:
                section = header.group(1).split()[0]
            found = re.match(r"^pin:\s*([!^~]*)(?:(\w+):)?(\w+)", line)
            if found and section in TIMER_SECTIONS:
                pins.add((found.group(2) or "mcu", found.group(3)))
    _TIMER_PINS.append(pins)
    return pins


def wall_clock(controller, stream):
    words = stream.split(" ")
    pin = words[-1][4:] if words[-1].startswith("pin=") else None
    return words[0] in WALL_CLOCK or (controller, pin) in timer_pins()


def digest_main(run_dir):
    """Decode every MCU output file of one run with the firmware's own protocol code (the same
    calls its klippy/parsedump.py makes) and print a digest per command name."""
    sys.path.insert(0, os.path.join(KLIPPER, "klippy"))
    import msgproto
    out = {}
    for path in sorted(glob.glob(os.path.join(run_dir, "mcu.out*"))):
        name = os.path.basename(path)
        dict_file = "at32f403a_config.dict" if name == "mcu.out" else "at32f415_config.dict"
        parser = msgproto.MessageParser()
        with open(os.path.join(DICTS, dict_file), "rb") as f:
            parser.process_identify(f.read(), decompress=False)
        with open(path, "rb") as f:
            data = bytearray(f.read())
        controller = "mcu" if name == "mcu.out" else name.split("-", 1)[1]
        ordered, per, pins, pos, bad = hashlib.sha256(), {}, {}, 0, 0
        while pos < len(data):
            block = data[pos:pos + 64]
            size = parser.check_packet(block)
            if size <= 0:
                bad += 1
                pos += 1
                continue
            for text in parser.dump(block[:size])[1:]:
                words = text.split(" ", 3)
                stream = " ".join(words[:2]) if len(words) > 1 and words[1].startswith("oid=") else words[0]
                if words[0].startswith("config_") and len(words) > 2 and words[2].startswith("pin="):
                    pins[words[1]] = words[2]
                if words[0] in PIN_COMMANDS and len(words) > 1 and words[1] in pins:
                    stream += " " + pins[words[1]]
                entry = per.setdefault(stream, [0, hashlib.sha256()])
                entry[0] += 1
                entry[1].update(text.encode() + b"\n")
                if not wall_clock(controller, stream):
                    ordered.update(text.encode() + b"\n")
            pos += size
        out[name] = {"bad_bytes": bad, "ordered": ordered.hexdigest(),
                     "per": {c: [n, h.hexdigest()] for c, (n, h) in per.items()}}
    json.dump(out, sys.stdout)


def mcu_compare(t, a, b, what):
    if not t.need(a.mcu is not None and b.mcu is not None, "%s: MCU output was not decoded" % what):
        return
    differing, timed, streams, total, steps, order = set(), set(), 0, 0, 0, True
    for name in sorted(set(a.mcu) | set(b.mcu)):
        controller = "mcu" if name == "mcu.out" else name.split("-", 1)[1]
        x = a.mcu.get(name, {"per": {}, "ordered": "", "bad_bytes": 0})
        y = b.mcu.get(name, {"per": {}, "ordered": "", "bad_bytes": 0})
        for stream in set(x["per"]) | set(y["per"]):
            same = x["per"].get(stream) == y["per"].get(stream)
            if wall_clock(controller, stream):
                if not same:
                    timed.add("%s on %s" % (stream.split(" ")[0] + " " + stream.split(" ")[-1], controller))
                continue
            if not same:
                differing.add("%s on %s" % (stream, controller))
            streams += 1
            total += x["per"].get(stream, [0])[0]
            if stream.startswith("queue_step "):
                steps += x["per"].get(stream, [0])[0]
        order = order and x["ordered"] == y["ordered"]
        t.need(x["bad_bytes"] == 0 and y["bad_bytes"] == 0, "%s: %s did not decode fully" % (what, name))
    t.need(not differing, "%s: MCU command streams that differ: %s" % (what, sorted(differing)[:6]))
    t.need(steps > 0, "%s: no step commands at all" % what)
    t.note("%s: %d MCU commands in %d per-object streams on %d controllers, %d of them queue_step: "
           "every stream identical%s. %s" % (
               what, total, streams, len(a.mcu), steps,
               ", and interleaved in the same order" if order else
               " (the host's sender thread interleaved them differently)",
               "Left out, wall-clock timed, and different in these two runs: %s." % ", ".join(sorted(timed))
               if timed else "The wall-clock timed streams (driver reads, hotend fans) happen to "
               "match too."))


# ---- the console scripts ----------------------------------------------------------------------

FIXTURE = os.path.join(HERE, "fixtures", "two_tools.gcode")
GATES = ["START", "BEFORE_LAYER_1", "LAYER_1", "A", "AFTER_TOOL_CHANGE", "M", "B", "B2", "C", "D",
         "D2"]
# What the touchscreen sends before a print: which heads the file uses and what is loaded in them.
# Without it the firmware skips its pre-extrude routine and refuses to resume a paused print.
PRELUDE = [
    "SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER=0 VENDOR=Generic FILAMENT_TYPE=PLA FILAMENT_SUBTYPE=Basic SOFT=0",
    "SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER=1 VENDOR=Generic FILAMENT_TYPE=PLA FILAMENT_SUBTYPE=Basic SOFT=0",
    "SET_PRINT_USED_EXTRUDERS EXTRUDERS=0,1",
]
# The watchdog in hush.cfg runs every 2 s of real time. A batch-mode print takes a fraction of a
# second, so where a test needs the watchdog to have looked, it keeps the file at a gate (or waits
# after the print) for a little longer than that. HUSH_TEST_NOP then queues behind the watchdog,
# so the snapshot that follows is taken after it ran.
POLL = "2.6"
WATCHDOG_WAIT = ["@wait " + POLL, "HUSH_TEST_NOP"]


def one_print(tag="", at=None, hold=None, gates=GATES, name="two_tools.gcode", prelude=PRELUDE):
    at, hold = at or {}, hold or {}
    out = list(prelude) + ["@start " + name]
    for gate in gates:
        if gate in hold:
            out += ["@hold %s %s" % (gate, hold[gate]), "HUSH_TEST_NOP"]
        else:
            out.append("@gate " + gate)
        out += at.get(gate, []) + ["@mark " + gate + tag]
    return out + ["@finish", "@mark print_end" + tag]


def play(at=None, hold=None, before=(), tail=WATCHDOG_WAIT, after=(), **kw):
    return (["@mark boot"] + list(before) + one_print("", at, hold, **kw) + list(tail)
            + ["@mark after_print"] + list(after))


def upto(gate):
    return GATES[:GATES.index(gate) + 1]


W_LINES = [
    "SET_VELOCITY_LIMIT",
    'SET_VELOCITY_LIMIT ACCEL=7000 ACCEL_TO_DECEL=3500 FOO=bar BAZ="two words"',
    "SET_VELOCITY_LIMIT ACCEL_TO_DECEL=1000",
    "SET_VELOCITY_LIMIT MINIMUM_CRUISE_RATIO=0.3",
    "set_velocity_limit accel=1800",
    "SET_VELOCITY_LIMIT ACCEL=9000 ; a comment",
    "SET_VELOCITY_LIMIT VELOCITY=150",
    "SET_VELOCITY_LIMIT VELOCITY=450 SQUARE_CORNER_VELOCITY=3",
    "SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=12",
    "SET_VELOCITY_LIMIT VELOCITY=500 SQUARE_CORNER_VELOCITY=8 ACCEL=2500",
    "M204 S9000",
    "M204 S800",
    "M204 P7000 T9000",
    "M204",
    "M204 S20000 X1",
    "M204 Sxyz",
    "N12 M204 S4000",
    "SET_VELOCITY_LIMIT ACCEL=6000 ACCEL_TO_DECEL=3000",
]
E_LINES = [
    "SET_VELOCITY_LIMIT ACCEL=abc",
    "SET_VELOCITY_LIMIT ACCEL=-5",
    "SET_VELOCITY_LIMIT VELOCITY=0",
    "M204 S-5",
    'SET_VELOCITY_LIMIT ACCEL="unterminated',
]
T_BAD = [
    "HUSH_IN", "HUSH_IN MINUTES=abc", "HUSH_IN MINUTES=-1", "HUSH_IN MINUTES=nan",
    "HUSH_IN MINUTES=inf", "HUSH_IN MINUTES=5 FOR=nan", "HUSH_IN MINUTES=5 FOR=-2",
    "HUSH_IN MINUTES=5 LEVEL=loud", "HUSH_IN MINUTES=20000",
]
FAN_LINES = ["M106 S128", "M106 P2 S255", "M106 P2 S60", "M106 P2", "M107 P2", "M106 P2 S200"]
BAD_TABLE = ("[gcode_macro _HUSH_SETTINGS]\nvariable_levels: {'night': {'velocity': 200, 'accel': 0, "
             "'corner': 6, 'z_velocity': 15, 'z_accel': 200}, 'evening': {'velocity': 'fast', "
             "'accel': 5000, 'corner': 8, 'z_velocity': 20, 'z_accel': 300}, 'silent': {}}\n")
OWN = "[gcode_macro _HUSH_SETTINGS]\nvariable_own: {'base': 'night', 'velocity': 250, 'accel': 3000}\n"
OWN_LOW = "HUSH LEVEL=evening VELOCITY=100 ACCEL=800 Z_ACCEL=50"
OWN_BAD = [
    "HUSH ACCEL=abc", "HUSH ACCEL=0", "HUSH ACCEL=-5", "HUSH ACCEL=nan", "HUSH ACCEL=inf", "HUSH VELOCITY=",
    "HUSH VELOCITY=nan", "HUSH CORNER=-1", "HUSH Z_ACCEL=0", "HUSH Z_VELOCITY=abc", "HUSH AUX_FAN=200",
    "HUSH COVER_FAN=-1", "HUSH LEVEL=loud ACCEL=3000", "HUSH LEVEL=own", "HUSH_IN MINUTES=5 LEVEL=own",
    "HUSH_NIGHT HOURS=22:00-07:00=own",
]
UNTIL_BAD = ["HUSH UNTIL=25:00", "HUSH UNTIL=soon", "HUSH UNTIL=", "HUSH UNTIL=7", "HUSH LEVEL=silent UNTIL=24:00",
             "HUSH LEVEL=loud UNTIL=07:00", "HUSH_OFF UNTIL=22", "HUSH_OFF UNTIL=nan:00", "HUSH FOR=0", "HUSH FOR=1441", "HUSH FOR=1h",
             "HUSH LEVEL=silent FOR=60 UNTIL=07:00", "HUSH_OFF FOR=", "HUSH_OFF FOR=-5"]
LIGHT = "[gcode_macro _HUSH_SETTINGS]\nvariable_light_off: True\n"
LAMP = "SET_LED LED=cavity_led WHITE=%s"
KEEP = "[gcode_macro _HUSH_SETTINGS]\nvariable_keep: True\n"
NIGHT = "[gcode_macro _HUSH_SETTINGS]\nvariable_night_hours: '22:00-07:00=silent'\n"
# What the settings were called while there could only be one span.
NIGHT_OLD = ("[gcode_macro _HUSH_SETTINGS]\nvariable_night_start: '22:00'\nvariable_night_end: '07:00'\n"
             "variable_night_level: 'silent'\n")
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
# A week with everything in it: two spans that overlap, two days of their own, a span that runs
# from Sunday into Monday, and a day without any. The model in t_week works from this table.
WEEK = "20:00-23:00=evening,22:30-07:00=night fri-sat 23:00-09:00=silent sun 13:00-14:00=evening wed off"
WEEK_SPANS = [("mon tue thu", 1200, 1380, "evening"), ("mon tue thu", 1350, 1860, "night"),
              ("fri sat", 1380, 1980, "silent"), ("sun", 780, 840, "evening")]
WEEK_LOOKS = ["%s %02d:%02d" % (day, m // 60, m % 60) for day in DAYS
              for m in (0, 419, 420, 539, 540, 780, 839, 840, 1200, 1349, 1350, 1379, 1380, 1439)]
# Good and bad ways to write night hours. The page and the command are held to the same file.
with open(os.path.join(HERE, "night_hours.json")) as f:
    N_TEXTS = json.load(f)
N_BAD = [
    "HUSH_NIGHT START=22:00", "HUSH_NIGHT END=07:00", "HUSH_NIGHT START=22 END=7",
    "HUSH_NIGHT START=24:00 END=07:00", "HUSH_NIGHT START=22:60 END=07:00",
    "HUSH_NIGHT START=-1:30 END=07:00", "HUSH_NIGHT START=nan:00 END=07:00",
    "HUSH_NIGHT START=22:00 END=22:00", "HUSH_NIGHT START=22:00 END=07:00 LEVEL=loud",
    "HUSH_NIGHT START= END=", "HUSH_CLOCK NOW=25:00", "HUSH_CLOCK NOW=soon", "HUSH_CLOCK NOW=",
    "HUSH_CLOCK NOW=21:00 DAY=moon", "HUSH_CLOCK DAY=mon", "HUSH_NIGHT HOURS='22:00-07:00 \"'",
] + ['HUSH_NIGHT HOURS="%s"' % text for text in N_TEXTS["bad"]]
# What the clock timer runs every 20 s (H1 checks that these are its lines, H6 that it fires).
LOOK = ["_HUSH_NIGHT_READ", "_HUSH_NIGHT_DECIDE"]


def look_at(clock):
    return ["@clock " + clock] + LOOK


def around_now(before, after):
    """Night hours that began and end this many minutes from the computer's own time."""
    t = time.localtime()
    minute = t.tm_hour * 60 + t.tm_min
    return tuple("%02d:%02d" % divmod((minute + d) % 1440, 60) for d in (-before, after))


def numbered(lines, prefix):
    out = []
    for i, line in enumerate(lines):
        out += [line, "@mark %s%d" % (prefix, i)]
    return out


def write_derived_files(folder):
    """Files made from the fixture at run time: one that stops on an error, one for timing."""
    os.makedirs(folder, exist_ok=True)
    with open(FIXTURE) as f:
        lines = f.read().split("\n")
    at = lines.index("HUSH_TEST_GATE NAME=B2") + 1
    lines[at] = "G1 X9999 Y230"  # outside the machine: the firmware rejects it and stops the print
    with open(os.path.join(folder, "error_stop.gcode"), "w") as f:
        f.write("\n".join(lines))
    bench = ["SET_PRINT_STATS_INFO TOTAL_LAYER=2 CURRENT_LAYER=0", "G28", "G90", "M83",
             "SET_PRINT_STATS_INFO TOTAL_LAYER=2 CURRENT_LAYER=1", "G1 X100 Y100 F6000",
             "HUSH_TEST_GATE NAME=ON"]
    bench += ["SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000",
              "SET_VELOCITY_LIMIT ACCEL=3000 ACCEL_TO_DECEL=1500"] * (BENCH_LINES // 2)
    bench += ["HUSH_TEST_GATE NAME=MID"]
    bench += ["M204 S10000", "M204 S3000"] * (BENCH_LINES // 2)
    bench += ["HUSH_TEST_GATE NAME=END", ""]
    with open(os.path.join(folder, "bench.gcode"), "w") as f:
        f.write("\n".join(bench))


BENCH_LINES = 10000

# What Snapmaker Orca writes for the top cover before a print in PLA, PETG or TPU, and in ABS.
COOL = "SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.6 DELAY_OFF=0"
HOT = "SET_PURIFIER_MODE MODE=3 DESIRE_TEMP=45 FAN_SPEED=0.6 DELAY_OFF=600"


def fixture_runs(derived):
    """name -> arguments of Run. Every scenario on the fixture file."""
    stop = os.path.join(derived, "error_stop.gcode")
    pause = ["PAUSE"] + WATCHDOG_WAIT + ["@mark paused", "RESUME", "@mark resumed"]
    busy = ["SET_ACTION_CODE ACTION=PRINT_REPLENISHING", "M204 S9000", "@mark busy",
            "SET_ACTION_CODE ACTION=IDLE"]
    night = ["HUSH LEVEL=night"]
    runs = {
        # -- without Hush, and with it installed but never switched on
        "stock": dict(variant="stock", script=play(), digest=True),
        "stock2": dict(variant="stock", script=play(), digest=True),
        "off": dict(variant="hush", script=play(), digest=True),
        "off_fan": dict(variant="hush+fan", script=play(), digest=True),
        # -- switched on in the middle of the file
        "night": dict(variant="hush", script=play({"A": night})),
        "evening": dict(variant="hush", script=play({"A": ["HUSH LEVEL=evening"]})),
        "silent": dict(variant="hush", script=play({"A": ["HUSH LEVEL=silent"]})),
        "default": dict(variant="hush", script=play({"A": ["HUSH"]})),
        "on_off_A_B": dict(variant="hush", script=play({"A": night, "B": ["HUSH_OFF"]})),
        "on_off_T_D": dict(variant="hush", script=play({"AFTER_TOOL_CHANGE": night,
                                                        "D": ["HUSH_OFF"]})),
        "on_off_A_T": dict(variant="hush", script=play({"A": ["HUSH LEVEL=silent"],
                                                        "AFTER_TOOL_CHANGE": ["HUSH_OFF"]})),
        "on_off_A_M": dict(variant="hush", script=play({"A": night, "M": ["HUSH_OFF"]})),
        "own": dict(variant="hush", extra=OWN, script=play({"A": ["HUSH LEVEL=own"], "D": ["HUSH_OFF"]})),
        "own_typed": dict(variant="hush", script=play({"A": ["HUSH ACCEL=3000 VELOCITY=250"], "B": ["HUSH LEVEL=silent"]})),
        "own_low": dict(variant="hush", script=play({"A": [OWN_LOW]})),
        "own_night": dict(variant="hush", extra=OWN, env={"HUSH_CLOCK": "20:00"}, script=(
            ["HUSH_NIGHT HOURS=19:00-22:00=evening,21:00-07:00=own", "@mark evening"] + look_at("21:00") + ["@mark own"])),
        "own_bad": dict(variant="hush", script=["@mark boot"] + numbered(OWN_BAD, "bad")),
        "levels": dict(variant="hush", script=play({
            "A": ["HUSH LEVEL=evening"], "B": ["HUSH LEVEL=silent"], "C": ["HUSH LEVEL=night"],
            "D": ["HUSH LEVEL=loud"]})),
        "tick_direct": dict(variant="hush", script=play({"A": night}, tail=["_HUSH_TICK"])),
        # -- asked for before the print, or during its start sequence
        "armed": dict(variant="hush", script=play(
            before=["HUSH", "@mark typed"],
            hold={"START": POLL, "BEFORE_LAYER_1": POLL, "LAYER_1": POLL})),
        "now_idle": dict(variant="hush", script=play(
            before=["HUSH NOW=1", "@mark typed"], hold={"START": POLL, "LAYER_1": POLL})),
        "forced": dict(variant="hush", script=play({"START": ["HUSH NOW=1"]})),
        "status": dict(variant="hush", script=play({
            "START": ["HUSH"],
            "LAYER_1": ["SET_ACTION_CODE ACTION=PRINT_REPLENISHING", "HUSH", "@mark routine",
                        "SET_ACTION_CODE ACTION=IDLE", "HUSH_STATUS", "@mark idle", "_HUSH_TICK"],
            "A": ["HUSH_STATUS"]})),
        "vibration_fresh": dict(variant="hush", vibration="fresh", script=["HUSH_STATUS", "@mark said"]),
        "vibration_on": dict(variant="hush", vibration="on", script=["HUSH_STATUS", "@mark said"]),
        "vibration_off": dict(variant="hush", vibration="off", script=["HUSH_STATUS", "@mark said"]),
        # -- two prints in a row
        "twice_stock": dict(variant="stock", script=(
            ["@mark boot"] + one_print() + WATCHDOG_WAIT + ["@mark between"] + one_print(":2")
            + WATCHDOG_WAIT + ["@mark after_print"])),
        "keep": dict(variant="hush", extra=KEEP, script=(
            ["@mark boot"] + one_print("", {"A": night}) + WATCHDOG_WAIT + ["@mark between"]
            + one_print(":2", hold={"START": POLL, "LAYER_1": POLL}) + WATCHDOG_WAIT
            + ["@mark after_print", "HUSH_OFF", "@mark end"])),
        "b2b_stock": dict(variant="stock", script=(
            ["@mark boot"] + one_print() + one_print(":2") + WATCHDOG_WAIT + ["@mark after_print"])),
        "b2b_forced": dict(variant="hush", script=(
            ["@mark boot"]
            + one_print("", {"START": ["HUSH NOW=1"]}, {"A": POLL, "B": POLL, "C": POLL, "D": POLL})
            + one_print(":2", hold={"START": POLL}) + WATCHDOG_WAIT + ["@mark after_print"])),
        "b2b_layer": dict(variant="hush", script=(
            ["@mark boot"] + one_print("", {"A": night})
            + one_print(":2", hold={"START": POLL}) + WATCHDOG_WAIT + ["@mark after_print"])),
        # -- lines typed at the console while a print runs
        "w_stock": dict(variant="stock", script=play({"D": ["@mark w"] + numbered(W_LINES, "w")})),
        "w_off": dict(variant="hush", script=play({"D": ["@mark w"] + numbered(W_LINES, "w")})),
        "w_on": dict(variant="hush", script=play({
            "A": night, "D": ["@mark w"] + numbered(W_LINES, "w") + ["HUSH_OFF"]})),
        "e_stock": dict(variant="stock", script=["@errors_ok"] + play(
            {"D": numbered(E_LINES, "e")}, {"D2": POLL})),
        "e_on": dict(variant="hush", script=["@errors_ok"] + play(
            {"A": night, "D": numbered(E_LINES, "e")}, {"D2": POLL})),
        "action_stock": dict(variant="stock", script=play({"B": busy})),
        "action": dict(variant="hush", script=play({"A": night, "B": busy}, {"B2": POLL})),
        "badtable": dict(variant="hush", extra=BAD_TABLE, script=play(
            {"A": night}, before=numbered(["HUSH LEVEL=night", "HUSH LEVEL=evening",
                                           "HUSH LEVEL=silent"], "bad"))),
        # -- timers
        "timer_idle": dict(variant="hush", script=(
            ["@mark boot", "HUSH_STATUS", "HUSH_IN MINUTES=0.02 FOR=0.04", "@mark t_set",
             "HUSH_STATUS", "@wait 1.7", "HUSH_TEST_NOP", "@mark t_started", "HUSH_STATUS",
             "@wait 2.9", "HUSH_TEST_NOP", "@mark t_stopped",
             "HUSH_IN MINUTES=30 FOR=60 LEVEL=evening", "HUSH_IN MINUTES=45 LEVEL=silent",
             "@mark t_long", "HUSH_STATUS", "HUSH_CANCEL_TIMERS", "@mark t_cancelled"]
            + numbered(T_BAD, "bad")
            + ["HUSH LEVEL=loud", "@mark loud", "HUSH_OFF", "HUSH_IN MINUTES=0", "@mark t_now",
               "HUSH_STATUS", "SET_VELOCITY_LIMIT ACCEL=3000", "M204 S4000", "@mark idle_armed",
               "HUSH_OFF", "@mark idle_off"])),
        "timer_print": dict(variant="hush", script=play(
            {"A": ["HUSH_IN MINUTES=0.02 FOR=0.04 LEVEL=silent"]},
            {"AFTER_TOOL_CHANGE": "1.8", "B": "3.2"})),
        "timer_direct": dict(variant="hush", script=play({
            "A": ["HUSH_IN MINUTES=30 FOR=45 LEVEL=evening", "@mark scheduled",
                  "_HUSH_TIMER FIRED=START"],
            "B": ["_HUSH_TIMER FIRED=STOP", "@mark stopped", "HUSH_CANCEL_TIMERS"]})),
        "until": dict(variant="hush", env={"HUSH_CLOCK": "21:45"}, script=(
            ["@mark boot"] + numbered(UNTIL_BAD, "bad") + ["HUSH UNTIL=07:00", "@mark typed"]
            + one_print("", hold={"START": POLL, "LAYER_1": POLL}) + WATCHDOG_WAIT
            + ["@mark after_print", "HUSH LEVEL=silent", "HUSH_STATUS", "@mark louder", "@clock 07:00", "_HUSH_TIMER FIRED=STOP", "@mark ended",
               "HUSH UNTIL=07:00", "@mark a_day", "HUSH_OFF", "HUSH LEVEL=evening", "HUSH UNTIL=08:15", "@mark level_kept",
               "HUSH_CANCEL_TIMERS", "@mark cancelled", "HUSH_OFF", "HUSH_OFF UNTIL=22:00", "@mark no_hours", "HUSH_OFF", "@mark plain_off",
               "HUSH LEVEL=silent FOR=90", "@mark for_a_while", "HUSH_OFF FOR=1440", "@mark loud_day", "HUSH_OFF", "@mark plain_again",
               "@clock none", "HUSH UNTIL=09:00", "HUSH_OFF UNTIL=09:00", "HUSH FOR=60", "@mark no_clock"])),
        "loud": dict(variant="hush", env={"HUSH_CLOCK": "20:30"}, script=(
            ["HUSH_NIGHT HOURS=19:00-22:00=evening,22:00-07:00=silent", "HUSH_OFF UNTIL=22:00", "@mark loud"]
            + look_at("21:00") + ["HUSH_STATUS", "@mark still", "@clock 22:00", "_HUSH_TIMER FIRED=BACK", "@mark quiet"]
            + ["HUSH LEVEL=night", "HUSH_OFF UNTIL=23:00", "@mark by_hand", "@clock 23:00", "_HUSH_TIMER FIRED=BACK", "@mark hand_back"]
            + ["HUSH_OFF", "@mark skipped", "HUSH_OFF UNTIL=23:30", "@clock 23:30", "_HUSH_TIMER FIRED=BACK", "@mark after_skip"]
            + ["HUSH UNTIL=06:00", "@mark taken_over", "@clock 06:00", "_HUSH_TIMER FIRED=STOP", "@mark given_back"]
            + ["HUSH_OFF UNTIL=06:30", "HUSH", "@mark changed_mind"])),
        "toggle": dict(variant="hush", script=play(
            {"A": ["HUSH_TOGGLE"], "B": ["HUSH_TOGGLE"], "C": ["HUSH_TOGGLE LEVEL=silent"]})),
        "toggle_night": dict(variant="hush", env={"HUSH_CLOCK": "23:00"}, script=(
            ["HUSH_NIGHT HOURS=22:00-07:00=silent", "HUSH_TOGGLE", "@mark off", "HUSH_TOGGLE", "@mark on"] + look_at("07:00") + ["@mark morning"])),
        # -- night hours. The clock is set by the test, except in night_real.
        "night_start": dict(variant="hush", extra=NIGHT, env={"HUSH_CLOCK": "21:30"}, script=play(
            {"A": ["@clock 21:59"] + LOOK + ["@mark before22", "@clock 22:00"] + LOOK,
             "C": ["@clock 06:59"] + LOOK + ["@mark before7", "@clock 07:00"] + LOOK},
            before=["@wait 1.3", "HUSH_TEST_NOP", "@mark loaded", "HUSH_STATUS"])),
        "night_twice": dict(variant="hush", extra=NIGHT, env={"HUSH_CLOCK": "23:10"}, script=(
            ["@wait 1.3", "HUSH_TEST_NOP", "@mark boot"]
            + one_print("", hold={"START": POLL, "LAYER_1": POLL}) + WATCHDOG_WAIT + LOOK
            + ["@mark between"] + one_print(":2", hold={"START": POLL, "LAYER_1": POLL})
            + WATCHDOG_WAIT + ["@mark after_print"] + look_at("07:00") + ["@mark end"])),
        "night_hand": dict(variant="hush", script=play(
            {"A": ["HUSH LEVEL=evening"], "B": look_at("22:00"), "C": look_at("07:00")},
            before=["@clock 21:00", "HUSH_NIGHT START=22:00 END=07:00", "@mark typed"],
            after=look_at("23:00") + ["@mark night2", "HUSH_OFF"] + LOOK + ["@mark not_tonight"]
            + look_at("07:00") + look_at("22:00") + ["@mark next_night", "HUSH_IN MINUTES=0", "@mark by_timer",
               "_HUSH_TIMER FIRED=STOP", "@mark timer_over"] + LOOK + ["@mark back", "HUSH_NIGHT OFF=1", "@mark off"])),
        "night_old": dict(variant="hush", extra=NIGHT_OLD, env={"HUSH_CLOCK": "21:30"},
                          script=["@wait 1.3", "HUSH_TEST_NOP", "@mark loaded"]),
        "night_two": dict(variant="hush", script=play(
            {"A": look_at("19:00"), "AFTER_TOOL_CHANGE": look_at("21:50"), "B": look_at("22:10"), "C": look_at("07:00")},
            before=["@clock 18:00", "HUSH_NIGHT HOURS=19:00-22:00=evening,21:45-07:00=silent", "@mark typed"])),
        "night_two_pause": dict(variant="hush", script=play(
            {"A": look_at("19:00"), "B": ["PAUSE"] + look_at("22:00") + ["@mark paused", "RESUME"], "B2": LOOK + ["@mark resumed"]},
            before=["@clock 18:00", "HUSH_NIGHT HOURS=19:00-22:00=evening,22:00-07:00=silent"])),
        "night_two_hand": dict(variant="hush", env={"HUSH_CLOCK": "20:00"}, script=(
            ["HUSH_NIGHT HOURS=19:00-22:00=evening,22:00-07:00=silent", "@mark evening"] + look_at("22:00") + ["@mark silent"]
            + look_at("20:00") + ["HUSH_OFF", "@mark skipped"] + look_at("22:30") + ["@mark still", "HUSH LEVEL=night"]
            + look_at("23:30") + ["@mark by_hand", "HUSH_OFF"] + look_at("07:00") + look_at("19:00") + ["@mark again",
               "HUSH_NIGHT HOURS=00:00-24:00=night", "HUSH_OFF", "@mark all_day"] + look_at("23:59") + look_at("00:00") + ["@mark no_gap"])),
        "night_week": dict(variant="hush", env={"HUSH_CLOCK": "mon 00:00"}, script=(
            ['HUSH_NIGHT HOURS="%s"' % WEEK] + sum((look_at(clock) + ["@mark week%d" % i] for i, clock in enumerate(WEEK_LOOKS)), [])
            + look_at("wed 12:00") + ["HUSH_STATUS"] + look_at("sat 01:00") + ["HUSH_STATUS", "HUSH_OFF", "@mark weekend"])),
        "night_texts": dict(variant="hush", env={"HUSH_CLOCK": "12:00"}, script=sum(
            ([line, "@mark text%d" % i] for i, line in enumerate('HUSH_NIGHT HOURS="%s"' % n["typed"] for n in N_TEXTS["good"])), [])),
        "night_day": dict(variant="hush", env={"HUSH_CLOCK": "tue 13:00"}, script=(
            ['HUSH_NIGHT HOURS="mon 22:00-07:00"', "HUSH_CLOCK NOW=22:00", "@mark wrong_day", "HUSH_CLOCK NOW=22:00 DAY=mon", "@mark right_day"]
            + look_at("tue 22:01") + ["@mark morning", "@clock 1970 thu 00:10", "HUSH_CLOCK NOW=23:00", "@mark no_day"]
            + ["HUSH_CLOCK NOW=23:00 DAY=sun", "@mark told_day"] + look_at("1970 fri 00:15") + ["@mark next_day"])),
        "night_off": dict(variant="hush", script=play({"A": look_at("23:00"), "B": ["HUSH_OFF"], "C": look_at("23:30")},
            before=["@clock 21:00", "HUSH_NIGHT START=22:00 END=07:00 LEVEL=night"])),
        "night_clock": dict(variant="hush", env={"HUSH_CLOCK": "1970 00:05"}, script=(
            ["HUSH_NIGHT START=22:00 END=07:00", "@mark unset", "HUSH_STATUS", "HUSH_CLOCK NOW=21:55", "@mark told"]
            + look_at("1970 00:10") + ["@mark ten", "HUSH_OFF"] + look_at("22:20") + ["@mark set", "HUSH_CLOCK NOW=21:20", "@mark zone"]
            + look_at("23:00") + ["@mark zone_night", "HUSH_NIGHT START=13:00 END=14:00 LEVEL=evening"] + look_at("14:30") + ["@mark noon"]
            + look_at("15:00") + ["@mark noon_over"] + numbered(N_BAD, "bad") + ["@clock none", "HUSH_NIGHT"] + LOOK + ["@mark none"])),
        "night_real": dict(variant="hush", script=play(
            {}, before=["HUSH_NIGHT START=%s END=%s" % around_now(5, 90), "@mark typed", "HUSH_OFF",
                        "HUSH_NIGHT START=%s END=%s" % around_now(-120, 240), "@mark later",
                        "HUSH_NIGHT START=%s END=%s" % around_now(5, 90), "SET_GCODE_VARIABLE MACRO=_HUSH_NIGHT VARIABLE=minute VALUE=-1",
                        "_HUSH_LEAVE NEXT=off", "@mark cleared", "@wait 20.6", "HUSH_TEST_NOP", "@mark fired"],
            hold={"START": POLL, "LAYER_1": POLL})),
        # -- the ways a print ends or stops
        "pause_stock": dict(variant="stock", script=play({"B": pause})),
        "pause_on": dict(variant="hush", script=play({"A": night, "B": pause})),
        "pause_arm": dict(variant="hush", script=play(
            {"B": ["PAUSE", "HUSH", "@mark paused", "RESUME", "@mark resumed"]}, {"B2": POLL})),
        "pause_off": dict(variant="hush", script=play(
            {"A": night, "B": ["PAUSE", "HUSH_OFF", "@mark paused", "RESUME", "@mark resumed"]})),
        "cancel_stock": dict(variant="stock", script=play({"B": ["CANCEL_PRINT"]}, gates=upto("B"))),
        "cancel_on": dict(variant="hush", script=play({"A": night, "B": ["CANCEL_PRINT"]},
                                                      gates=upto("B"))),
        "errstop_stock": dict(variant="stock", files=[stop], env={"HUSH_PRINT_TIMEOUT": "30"},
                              script=["@errors_ok"] + play(gates=upto("B2"), name="error_stop.gcode")),
        "errstop_on": dict(variant="hush", files=[stop], env={"HUSH_PRINT_TIMEOUT": "30"},
                           script=["@errors_ok"] + play({"A": night}, gates=upto("B2"),
                                                        name="error_stop.gcode")),
        # -- the top cover: the firmware's own code for it, told that a cover is plugged in
        "cover_stock": dict(variant="stock", script=play(
            {"A": [], "M": ["@cover 45 200"], "B": ["@cover 49 200"], "C": ["@cover 35 100", "@cover 35 900"]},
            before=["@cover 35", COOL, "@mark typed"])),
        "cover": dict(variant="hush", script=play(
            {"A": night, "M": ["@cover 45 200", "_HUSH_TICK"], "B": ["@cover 49 200", "_HUSH_TICK"],
             "C": ["@cover 35 100", "@cover 35 900", "HUSH_STATUS"], "D": ["HUSH_OFF"]},
            before=["@cover 35", COOL, "@mark typed"])),
        "cover_silent": dict(variant="hush", script=play(
            {"START": [COOL], "A": ["@cover 45 200"], "B": ["@cover 47 60", "HUSH_OFF"]},
            {"LAYER_1": POLL}, before=["@cover 35", "HUSH LEVEL=silent"])),
        "cover_warm": dict(variant="hush", script=play(
            {"A": night, "B": ["@cover 41 60", "_HUSH_TICK"], "C": ["HUSH LEVEL=evening"], "D": ["HUSH_OFF"]},
            before=["@cover 43", COOL, "@mark typed"])),
        "cover_abs": dict(variant="hush", script=play(
            {"A": night, "D": ["HUSH_OFF"]}, before=["@cover 35", HOT, "@mark typed"])),
        # -- the chamber light. The firmware switches it on itself when it starts a timelapse.
        "light_night": dict(variant="hush", extra=LIGHT, env={"HUSH_CLOCK": "23:00"}, script=(
            [LAMP % 0.8, "HUSH_NIGHT HOURS=22:00-02:00=night,02:00-07:00=silent", "@mark typed"]
            + one_print("", {"B": look_at("02:00") + ["_HUSH_TICK"]}, {"LAYER_1": POLL}) + WATCHDOG_WAIT + ["@mark after_print"]
            + one_print(":2", {"START": [LAMP % 1], "C": [LAMP % 0.5, "_HUSH_TICK", "HUSH LEVEL=evening"]}, {"LAYER_1": POLL})
            + WATCHDOG_WAIT + look_at("07:00") + ["HUSH_OFF", "@mark morning"])),
        "light_back": dict(variant="hush", extra=LIGHT, env={"HUSH_CLOCK": "23:00"}, script=(
            [LAMP % 0.8, "HUSH_NIGHT HOURS=22:00-07:00=night"] + one_print("", hold={"LAYER_1": POLL}) + WATCHDOG_WAIT
            + ["@mark after_print"] + look_at("06:59") + ["@mark still"] + look_at("07:00") + ["@mark morning"])),
        "light_hand": dict(variant="hush", extra=LIGHT, script=play(
            {"A": night, "B": ["HUSH_STATUS", "HUSH_OFF"], "C": night, "D": ["HUSH_IN MINUTES=0"], "D2": ["HUSH_IN MINUTES=0 FOR=1", "_HUSH_TIMER FIRED=STOP"]},
            before=[LAMP % 0.8], after=["HUSH_OFF", "@mark typed_off"])),
        "light_over": dict(variant="hush", extra=LIGHT, script=play(
            {"A": night}, before=[LAMP % 0.8], after=["HUSH_OFF", "@mark typed_off"])),
        "light_touched": dict(variant="hush", extra=LIGHT, script=play(
            {"A": night, "B": [LAMP % 1, "_HUSH_TICK"], "B2": [LAMP % 0], "C": ["HUSH_OFF"]}, before=[LAMP % 0.8])),
        "light_dark": dict(variant="hush", extra=LIGHT, script=play({"A": night, "D": ["HUSH_OFF"]})),
        "light_printer": dict(variant="hush", extra=LIGHT, script=play(
            {"A": night}, before=[LAMP % 0.8, "SET_PRINT_PREFERENCES END_LED_TURN_OFF=1"], after=["HUSH_OFF", "@mark typed_off"])),
        "light_default": dict(variant="hush", script=play({"A": night, "D": ["HUSH_OFF"]}, before=[LAMP % 0.8])),
        # -- the optional auxiliary fan file
        "fan_night": dict(variant="hush+fan", script=play({"A": night})),
        "fan_evening": dict(variant="hush+fan", script=play({"A": ["HUSH LEVEL=evening"]})),
        "fan_late": dict(variant="hush+fan", script=play({"B": night, "C": ["HUSH_OFF"]})),
        "fan_typed_stock": dict(variant="stock", script=play({"B": numbered(FAN_LINES, "f")})),
        "fan_typed": dict(variant="hush+fan", script=play(
            {"A": night, "B": numbered(FAN_LINES, "f") + ["HUSH_OFF"]})),
    }
    for name, spec in runs.items():
        spec.setdefault("files", [FIXTURE])
    return runs


# ---- reading two runs side by side ------------------------------------------------------------

SLICED = ("G0", "G1", "G2", "G3")           # a move that a line of the sliced file asked for
SPEEDS = ("accel", "start_v", "cruise_v", "end_v")
ZONE_Y = 285.0                              # service_zone_y in hush.cfg: behind the 270 mm bed
# File lines that run a firmware routine which sets its own acceleration with M204. Hush hands
# the corner speed back for those (see the M204 wrapper), and takes it again at the file's next
# SET_VELOCITY_LIMIT line or at the watchdog's next look, whichever comes first.
ROUTINE_WORDS = ("SM_PRINT_PREEXTRUDE_FILAMENT", "PAUSE", "RESUME")
# The firmware routines whose strokes behind the bed purge, cut and wipe filament. Those strokes
# must come out of the planner exactly as they do without Hush.
STROKE_KINDS = ("SM_PRINT_PREEXTRUDE_FILAMENT", "PAUSE", "RESUME")


class Check:
    def __init__(self):
        self.fails, self.notes = [], []

    def need(self, ok, msg):
        if not ok:
            self.fails.append(msg)
        return bool(ok)

    def same(self, got, want, what):
        return self.need(near(got, want), "%s: got %s, expected %s" % (what, got, want))

    def note(self, msg):
        self.notes.append(msg)

    def clean(self, *runs):
        for r in runs:
            self.need(r.clean(), "run '%s' did not finish cleanly: %s"
                      % (r.name, "; ".join(r.why_not_clean())[:700]))


def near(a, b, tol=1e-6):
    if isinstance(a, (tuple, list)):
        return (isinstance(b, (tuple, list)) and len(a) == len(b)
                and all(near(x, y, tol) for x, y in zip(a, b)))
    if a is None or b is None or isinstance(a, str) or isinstance(b, str):
        return a == b
    return abs(a - b) <= tol * max(1.0, abs(a), abs(b))


def lim(mark):
    return (mark["max_velocity"], mark["max_accel"], mark["min_cruise_ratio"],
            mark["square_corner_velocity"], mark["max_z_velocity"], mark["max_z_accel"])


def show(limits):
    return "%g mm/s, %g mm/s2, cruise ratio %g, corner %g, bed %g mm/s %g mm/s2" % tuple(limits)


def held(stock, level):
    """What should be in force under a level when the firmware alone would have these limits."""
    cv, ca, cc, czv, cza = LEVELS[level]
    v, a, ratio, corner, zv, za = stock
    return (min(v, cv), min(a, ca), ratio, min(corner, cc), min(zv, czv), min(za, cza))


def hush_of(mark):
    return mark.get("_HUSH") or {}


def same_move(a, b):
    return (a["d"] == b["d"] and a["kin"] == b["kin"] and a["top"] == b["top"]
            and all(near(a[k], b[k], 1e-9) for k in SPEEDS) and near(a["times"], b["times"], 1e-9))


def audit(pairs):
    """pairs: [(a move with Hush, the same move without)]. Counts what is faster with Hush.

    Acceleration must never be higher. Corner speed can be: Klipper allows a corner speed of
    square_corner_velocity * sqrt(move's acceleration / max_accel), so a move whose own
    acceleration limit is lower than max_accel (a bed move, limited by max_z_accel, or a wipe
    that pulls filament back, limited by the extruder) gets a higher corner speed whenever
    max_accel is lowered by more than its own limit is. A short bed move that starts from a
    faster corner can then also peak a little higher.
    'bound' is the largest factor that formula gives for any of these moves, from the
    acceleration each one was planned with; a speed beyond it would be something else, and is
    counted in 'beyond'."""
    ratio = 1.0
    for m, o in pairs:
        if m["kin"] and m["lim"][1] > 0 and o["accel"] > 0 and o["lim"][2] > 0:
            ratio = max(ratio, (m["accel"] / o["accel"]) * (o["lim"][1] / m["lim"][1])
                        * (m["lim"][2] / o["lim"][2]) ** 2)
    out = dict(accel=0, top=0, top_excess=0.0, corner=0, excess=0.0, example=None, beyond=0,
               slower=0, bound=math.sqrt(ratio), first=None)
    for m, o in pairs:
        if m["accel"] > o["accel"] * (1 + 1e-9) + 1e-9:
            out["accel"] += 1
            out["first"] = out["first"] or (m, o)
        if m["cruise_v"] > o["cruise_v"] * (1 + 1e-9) + 1e-9:
            out["top"] += 1
            out["top_excess"] = max(out["top_excess"], m["cruise_v"] - o["cruise_v"])
        corner = [k for k in ("start_v", "end_v") if m[k] > o[k] * (1 + 1e-9) + 1e-9]
        out["corner"] += bool(corner)
        for k in corner:
            if m[k] - o[k] > out["excess"]:
                out["excess"], out["example"] = m[k] - o[k], (m[k], o[k])
        if any(m[k] > o[k] * out["bound"] * (1 + 1e-6) + 1e-6 for k in ("start_v", "cruise_v", "end_v")):
            out["beyond"] += 1
            out["first"] = out["first"] or (m, o)
        out["slower"] += 0 if same_move(m, o) else 1
    return out


def audit_needs(t, a, what):
    brief = None
    if a["first"]:
        m, o = a["first"]
        brief = "move %d, line %s, %s: accel %g against %g, speeds %g/%g/%g against %g/%g/%g" % (
            m["seq"], m["line"], m["top"], m["accel"], o["accel"], m["start_v"], m["cruise_v"],
            m["end_v"], o["start_v"], o["cruise_v"], o["end_v"])
    t.need(a["accel"] == 0, "%s: %d moves have a higher acceleration than without Hush: %s"
           % (what, a["accel"], brief))
    t.need(a["beyond"] == 0, "%s: %d moves are faster than the corner speed formula explains: %s"
           % (what, a["beyond"], brief))
    if a["corner"]:
        t.note("%s: no move has a higher acceleration than stock. %d moves start or end a corner "
               "faster than stock, by at most %.2f mm/s (%.2f against %.2f)%s. These are corners "
               "with bed moves: see 'Corner speed' in the README. Largest factor the formula "
               "allows for these limits: %.2f." % (
                   what, a["corner"], a["excess"], a["example"][0], a["example"][1],
                   ", and %d short moves thereby peak higher, by at most %.2f mm/s"
                   % (a["top"], a["top_excess"]) if a["top"] else "", a["bound"]))
    else:
        t.need(a["top"] == 0, "%s: %d moves have a higher top speed than without Hush" % (what, a["top"]))


def in_zone(m):
    return m["kin"] and m["y0"] > ZONE_Y and m["y0"] + m["d"][1] > ZONE_Y


def kind_of(m):
    if m["top"] in SLICED:
        return "sliced"
    return "tool change" if re.match(r"T\d+$", m["top"]) else m["top"]


def identical_moves(t, mine, theirs, what):
    t.need(len(mine) == len(theirs), "%s: %d moves against %d" % (what, len(mine), len(theirs)))
    differ = [(a, b) for a, b in zip(mine, theirs) if not same_move(a, b)]
    if differ:
        a, b = differ[0]
        t.need(False, "%s: %d of %d moves differ. First: move %d (line %s, %s) accel %g against %g, "
               "cruise %g against %g" % (what, len(differ), len(mine), a["seq"], a["line"], a["top"],
                                         a["accel"], b["accel"], a["cruise_v"], b["cruise_v"]))
    return len(mine)


def identical_runs(t, a, b, what):
    """Two whole runs: every planned move, every limit in force when it was created, every
    snapshot."""
    am, bm = a.of("move"), b.of("move")
    n = identical_moves(t, am, bm, what)
    t.need(n > 0, "%s: no moves at all" % what)
    limits = sum(1 for x, y in zip(am, bm) if x["lim"] != y["lim"] or x["line"] != y["line"])
    t.need(limits == 0, "%s: %d moves were created under different limits" % (what, limits))
    tags = [m["tag"] for m in a.of("mark") if b.mark(m["tag"]) is not None]
    t.need(len(tags) >= 4, "%s: only %d snapshots in common" % (what, len(tags)))
    for x, y in ((a.mark(tag), b.mark(tag)) for tag in tags):
        for key in ("position", "print_state", "layer", "fans", "machine"):
            if key == "machine" and x["tag"].startswith("print_end"):
                # The firmware goes back to its idle state a moment after the print ends, and
                # this snapshot is taken in that moment: two stock runs differ here.
                continue
            t.need(near(x.get(key), y.get(key)) if key == "position" else x.get(key) == y.get(key),
                   "%s: %s differs at %s: %s against %s" % (what, key, x["tag"], x.get(key), y.get(key)))
        t.same(lim(x), lim(y), "%s: limits at %s" % (what, x["tag"]))
    return n, len(tags)


def is_on(t, h, s, tag, level, corner=True, asked=True, stag=None):
    """At a snapshot Hush is on at this level and holds exactly min(stock, ceiling)."""
    hm, sm = h.mark(tag), s.mark(stag or tag)
    if not t.need(hm is not None and sm is not None, "no snapshot '%s'" % tag):
        return
    state = hush_of(hm)
    t.need(state.get("mode") == "on" and state.get("level") == level.split("_")[0],
           "at %s Hush is %s/%s, expected on/%s" % (tag, state.get("mode"), state.get("level"), level))
    got, want = list(lim(hm)), list(held(lim(sm), level))
    if not corner:
        # straight after a firmware routine the corner speed is still the print's own
        t.need(got[3] <= lim(sm)[3] + 1e-6, "corner speed at %s is above the print's own" % tag)
        got[3] = want[3]
    t.same(tuple(got), tuple(want), "limits in force at %s" % tag)
    if asked:
        t.same((state.get("asked_velocity"), state.get("asked_accel"), state.get("asked_corner")),
               (sm["max_velocity"], sm["max_accel"], sm["square_corner_velocity"]),
               "the print's own request as Hush recorded it at %s" % tag)


def is_stock(t, h, s, tag, mode, stag=None):
    """At a snapshot the limits are exactly what the run without Hush has there."""
    hm, sm = h.mark(tag), s.mark(stag or tag)
    if not t.need(hm is not None and sm is not None, "no snapshot '%s'" % tag):
        return
    t.need(hush_of(hm).get("mode") == mode,
           "at %s Hush is '%s', expected '%s'" % (tag, hush_of(hm).get("mode"), mode))
    t.same(lim(hm), lim(sm), "limits in force at %s" % tag)


def excused_lines(path, typed_at=()):
    """File lines whose moves may still carry the print's own corner speed: after a firmware
    routine and before the file's next SET_VELOCITY_LIMIT."""
    excused, flag = {}, False
    with open(path, errors="replace") as f:
        for number, line in enumerate(f, 1):
            word = line.split(";")[0].strip().split(" ")[0].upper()
            if word == "SET_VELOCITY_LIMIT":
                flag = False
            elif word in ROUTINE_WORDS or number in typed_at:
                flag = True
            excused[number] = flag
    return excused


def capped(t, h, s, level, after, before=None, gcode=None, typed_at=(), what=""):
    """Every move of run h between two snapshots, against the same move of the stock run s and
    against the ceilings of a level. Fails on: a different path, a sliced move above a ceiling,
    any move faster than stock, a service stroke behind the bed that is not planned exactly as
    stock plans it. Reports what it could not lower."""
    cv, ca, cc, czv, cza = LEVELS[level]
    stock = {m["seq"]: m for m in s.moves(after, before)}
    mine = h.moves(after, before)
    excused = excused_lines(gcode, typed_at) if gcode else {}
    n = dict(sliced=0, path=0, not_on=0, over=0, over_z=0, stock_over=0, stock_over_z=0,
             corner=0, corner_bad=0, strokes=0, strokes_changed=0, top_accel=0.0, top_speed=0.0,
             top_z=0.0)
    other, first, pairs = {}, {}, []
    for m in mine:
        o = stock.get(m["seq"])
        if o is None or o["d"] != m["d"] or o["top"] != m["top"] or o["kin"] != m["kin"]:
            n["path"] += 1
            first.setdefault("path", m)
            continue
        pairs.append((m, o))
        if m["mode"] != "on":
            n["not_on"] += 1
        if not m["kin"]:
            continue
        dist = math.sqrt(sum(x * x for x in m["d"][:3]))
        z = abs(m["d"][2]) / dist if dist else 0.0
        kind = kind_of(m)
        if kind == "sliced":
            n["sliced"] += 1
            n["top_accel"] = max(n["top_accel"], m["accel"])
            n["top_speed"] = max(n["top_speed"], m["cruise_v"])
            n["top_z"] = max(n["top_z"], m["cruise_v"] * z)
            if (m["accel"] > ca + 1e-6 or m["cruise_v"] > cv + 1e-6 or m["lim"][0] > cv + 1e-6
                    or m["lim"][1] > ca + 1e-6):
                n["over"] += 1
                first.setdefault("over", m)
            if z and (m["cruise_v"] * z > czv * (1 + 1e-9) or m["accel"] * z > cza * (1 + 1e-9)):
                n["over_z"] += 1
                first.setdefault("over_z", m)
            if o["accel"] > ca + 1e-6 or o["cruise_v"] > cv + 1e-6:
                n["stock_over"] += 1
            if z and (o["cruise_v"] * z > czv * (1 + 1e-9) or o["accel"] * z > cza * (1 + 1e-9)):
                n["stock_over_z"] += 1
            if m["lim"][2] > cc + 1e-6:
                n["corner"] += 1
                if not excused.get(m["line"], False):
                    n["corner_bad"] += 1
                    first.setdefault("corner", m)
        else:
            entry = other.setdefault(kind, [0, 0.0, 0.0, 0.0, 0.0, 0])
            entry[0] += 1
            entry[1], entry[2] = max(entry[1], m["accel"]), max(entry[2], o["accel"])
            entry[3], entry[4] = max(entry[3], m["cruise_v"]), max(entry[4], o["cruise_v"])
            entry[5] += 0 if same_move(m, o) else 1
            if in_zone(m) and kind in STROKE_KINDS:
                n["strokes"] += 1
                if not same_move(m, o):
                    n["strokes_changed"] += 1
                    first.setdefault("stroke", (m, o))
    what = what or "after %s" % after
    t.need(len(mine) == len(stock) and n["path"] == 0,
           "%s: the path changed: %d moves against %d, %d differ" % (what, len(mine), len(stock), n["path"]))
    t.need(n["not_on"] == 0, "%s: %d moves were created while Hush was not on" % (what, n["not_on"]))
    t.need(n["over"] == 0, "%s: %d sliced moves above the top speed or acceleration ceiling, first: %s"
           % (what, n["over"], first.get("over")))
    t.need(n["over_z"] == 0, "%s: %d sliced moves above the bed ceiling, first: %s"
           % (what, n["over_z"], first.get("over_z")))
    audit_needs(t, audit(pairs), what)
    t.need(n["corner_bad"] == 0, "%s: %d sliced moves kept the print's corner speed with no firmware "
           "routine before them, first: %s" % (what, n["corner_bad"], first.get("corner")))
    t.need(n["strokes_changed"] == 0, "%s: %d of %d firmware strokes behind the bed are not planned "
           "as stock plans them, first: %s" % (what, n["strokes_changed"], n["strokes"], first.get("stroke")))
    t.need(n["stock_over"] > 0, "%s: nothing to hold: the stock run has no sliced move above the "
           "ceilings, so this proves nothing" % what)
    t.note("%s: %d sliced moves, all at or under %g mm/s2 and %g mm/s (highest planned: %g mm/s2, "
           "%g mm/s, bed %g mm/s). Without Hush %d of them are above those ceilings and %d above the "
           "bed ceiling." % (what, n["sliced"], ca, cv, n["top_accel"], n["top_speed"], n["top_z"],
                             n["stock_over"], n["stock_over_z"]))
    if n["corner"]:
        t.note("%s: %d sliced moves after a firmware routine, up to the file's next "
               "SET_VELOCITY_LIMIT line, were planned with the print's own corner speed instead of "
               "%g. On a printer the watchdog ends this within 2 s; a batch-mode print runs far "
               "faster than real time, so here it lasts until the next limit line. (Documented "
               "limitation.)" % (what, n["corner"], cc))
    for kind, (count, a_h, a_s, v_h, v_s, changed) in sorted(other.items()):
        t.note("%s: %s: %d moves, accel up to %g (stock %g), speed up to %g (stock %g), %d planned "
               "differently from stock" % (what, kind, count, a_h, a_s, v_h, v_s, changed))
    if n["strokes"]:
        t.note("%s: %d firmware strokes wholly behind the bed (purge, cut-off, wipe), all planned "
               "exactly as stock" % (what, n["strokes"]))
    return n


def never_faster(t, mine, theirs, what):
    """Same path, no higher acceleration or top speed. Returns how many moves differ."""
    t.need(len(mine) == len(theirs), "%s: %d moves against %d" % (what, len(mine), len(theirs)))
    changed = [a["seq"] for a, b in zip(mine, theirs) if a["d"] != b["d"]]
    t.need(not changed, "%s: the path changed at move %s" % (what, changed[:1]))
    result = audit(list(zip(mine, theirs)))
    audit_needs(t, result, what)
    return result["slower"]


def config_limits(run):
    printer = run.of("registry")[0]["settings"]["printer"]
    return (printer["max_velocity"], printer["square_corner_velocity"], printer["max_z_velocity"],
            printer["max_z_accel"])


def over(t, h, s, tag="after_print", mode="off", watchdog=False):
    """After the print: limits as a print without Hush leaves them, and as the config says."""
    is_stock(t, h, s, tag, mode)
    m = h.mark(tag)
    if m is None:
        return
    t.same((m["max_velocity"], m["square_corner_velocity"], m["max_z_velocity"], m["max_z_accel"]),
           config_limits(h), "top speed, corner speed and bed limits against the loaded [printer] section")
    t.need(m["timers"].get("_HUSH_WATCHDOG") is watchdog,
           "the watchdog timer is %s after the print" % ("running" if m["timers"].get("_HUSH_WATCHDOG") else "stopped"))


def typed_output(run, line, nth=0):
    """Console output between a typed line and the next thing the script did."""
    out, seen, active = [], -1, False
    for r in run.records:
        if r["t"] == "typed":
            if active:
                break
            if r["text"] == line:
                seen += 1
                active = seen == nth
        elif r["t"] == "mark" and active:
            break
        elif r["t"] in ("say", "raised", "error") and active:
            out.append(r["msg"])
    return "\n".join(out)


def plain(text):
    """Console text with the renamed stock commands put back, to compare with a stock run."""
    text = text.replace("_HUSH_BASE_SET_VELOCITY_LIMIT", "SET_VELOCITY_LIMIT")
    text = re.sub(r"M(204|106|107)\.9", r"M\1", text)
    return " ".join(text.upper().split())


def next_limit_line(path, after_text):
    """Number of the first SET_VELOCITY_LIMIT line after the line holding after_text."""
    with open(path) as f:
        lines = f.read().split("\n")
    start = next(i for i, line in enumerate(lines) if line == after_text)
    return next(i for i in range(start, len(lines)) if lines[i].startswith("SET_VELOCITY_LIMIT")) + 1


# ---- the tests --------------------------------------------------------------------------------
# Each test says what it proves. A test function gets R, which returns a finished run by name.

TESTS = []


def test(tid, title, proves, needs):
    def register(fn):
        TESTS.append((tid, title, proves, needs.split(), fn))
        return fn
    return register


def lint(t, path, sections):
    with open(path, "rb") as f:
        raw = f.read()
    name = os.path.basename(path)
    t.need(b"\r" not in raw, "%s has CR line endings" % name)
    t.need(b"\t" not in raw, "%s has tab characters" % name)
    t.need(all(byte < 128 for byte in raw), "%s is not plain ASCII" % name)
    found, body, bad = set(), 0, []
    for number, line in enumerate(raw.decode("ascii", "replace").split("\n"), 1):
        header = re.match(r"^\[([^\]]+)\]\s*$", line)
        if header:
            found.add(header.group(1).lower())
        elif line[:1] in (" ",) and line.strip():
            # A continuation line: part of a macro body or of a multi-line value. Klipper's config
            # reader would cut it at "#" or at " ;", silently changing the macro.
            body += 1
            if "#" in line or ";" in line:
                bad.append(number)
    t.need(not bad, "%s: '#' or ';' inside a macro body at lines %s" % (name, bad[:8]))
    reach = sorted(set(re.findall(
        r"\b(SET_FAN_SPEED|SET_PIN|SET_HEATER_TEMPERATURE|TURN_OFF_HEATERS|SET_STEPPER_ENABLE"
        r"|M10[49]|M1[49]0|M106(?!\.9)|M107(?!\.9)|G[0-3]|G28|SAVE_CONFIG|RESTART|FIRMWARE_RESTART)\b",
        "\n".join(line for line in raw.decode("ascii", "replace").split("\n")
                  if line[:1] == " " and "description" not in line))))
    t.need(not reach, "%s: a macro body issues %s" % (name, reach))
    t.need(found == sections, "%s defines %s, expected %s" % (name, sorted(found ^ sections), "exactly the listed sections"))
    t.note("%s: %d sections, %d body lines, LF only, ASCII, no '#' or ';' in any body, and no "
           "move, heater, pin or fan command other than the wrapped M106.9/M107.9 in the fan file"
           % (name, len(found), body))


@test("L1", "hush.cfg, and hush_aux_fan.cfg with it, are well-formed config files",
      "The two shipped files have LF line endings, define only the sections the README lists, and "
      "have no character in a macro body that Klipper's config reader would treat as a comment.", "")
def t_lint(t, R):
    lint(t, os.path.join(FW, "hush.cfg"), HUSH_SECTIONS)
    lint(t, os.path.join(FW, "hush_aux_fan.cfg"), FAN_SECTIONS)


@test("L2", "The firmware starts with hush.cfg included",
      "Snapmaker's klippy.py loads its shipped printer.cfg and fluidd.cfg plus one '[include "
      "hush.cfg]' line (and the fan file) and reaches 'ready' with no error, under this Jinja2.",
      "stock off off_fan")
def t_load(t, R):
    t.clean(R("stock"), R("off"), R("off_fan"))
    for name in ("stock", "off", "off_fan"):
        boot = R(name).of("boot")
        if t.need(bool(boot), "run '%s' never reached ready" % name):
            t.need(boot[0]["firmware_commit"].startswith(COMMIT),
                   "firmware commit is %s" % boot[0]["firmware_commit"])
            t.need(boot[0]["jinja2"] == R.jinja_version, "ran under Jinja2 %s" % boot[0]["jinja2"])
    boot = R("off").of("boot")
    if boot:
        t.note("firmware %s, Python %s, Jinja2 %s" % (boot[0]["firmware_commit"][:12],
                                                      boot[0]["python"], boot[0]["jinja2"]))


@test("L3", "No stock setting and no stock macro is changed by including the files",
      "Every option of every section the firmware loads from its own config, macro bodies included, "
      "is the same with and without hush.cfg, and the only new sections are Hush's own.",
      "stock off off_fan")
def t_settings(t, R):
    def loaded(run):
        settings = run.of("registry")[0]["settings"]
        for section, option in TEST_OWN_OPTIONS:
            settings.get(section, {}).pop(option, None)
        return settings
    stock = loaded(R("stock"))
    for name, expected in (("off", HUSH_SECTIONS), ("off_fan", HUSH_SECTIONS | FAN_SECTIONS)):
        mine = loaded(R(name))
        changed = sorted("%s: %s" % (k, sorted(o for o in set(stock[k]) | set(mine.get(k, {}))
                                               if stock[k].get(o) != mine.get(k, {}).get(o))[:4])
                         for k in stock if mine.get(k) != stock[k])
        t.need(not changed, "'%s': stock sections that differ: %s" % (name, changed[:6]))
        added = set(mine) - set(stock)
        t.need(added == expected, "'%s': sections added: unexpected %s, missing %s"
               % (name, sorted(added - expected), sorted(expected - added)))
    macros = sum(1 for k in stock if k.startswith("gcode_macro "))
    t.note("%d stock sections compared option by option, %d of them macros: none differs. hush.cfg "
           "adds %d sections, hush_aux_fan.cfg %d more." % (len(stock), macros, len(HUSH_SECTIONS),
                                                            len(FAN_SECTIONS)))


@test("L4", "No stock command is replaced, only the wrapped ones are renamed",
      "Every command the firmware registers still runs the same code. SET_VELOCITY_LIMIT and M204 "
      "(and M106, M107 with the fan file) are the only ones that changed hands, and their stock "
      "code is still there, unchanged, under the name the wrapper calls.", "stock off off_fan")
def t_commands(t, R):
    def table(run):
        # SET_GCODE_VARIABLE and UPDATE_DELAYED_GCODE are one command per macro or timer under
        # the hood; each of those is compared on its own.
        flat = {}
        for name, handler in run.of("registry")[0]["commands"].items():
            if isinstance(handler, dict):
                for value, inner in handler["values"].items():
                    flat["%s %s=%s" % (name, handler["mux"], value.upper())] = inner
            else:
                flat[name] = handler
        return flat

    def own(sections):
        return ({"SET_GCODE_VARIABLE MACRO=" + s.split()[1].upper() for s in sections
                 if s.startswith("gcode_macro ")}
                | {"UPDATE_DELAYED_GCODE ID=" + s.split()[1].upper() for s in sections
                   if s.startswith("delayed_gcode ")})
    stock = table(R("stock"))
    cases = (("off", HUSH_COMMANDS | own(HUSH_SECTIONS), HUSH_WRAPPED),
             ("off_fan", HUSH_COMMANDS | FAN_COMMANDS | own(HUSH_SECTIONS | FAN_SECTIONS),
              dict(HUSH_WRAPPED, **FAN_WRAPPED)))
    for name, expected, wrapped in cases:
        mine = table(R(name))
        t.need(not set(stock) - set(mine), "'%s': commands gone: %s" % (name, sorted(set(stock) - set(mine))))
        added = set(mine) - set(stock)
        t.need(added == expected, "'%s': commands added: unexpected %s, missing %s"
               % (name, sorted(added - expected), sorted(expected - added)))
        changed = {c for c in stock if c in mine and mine[c] != stock[c]}
        t.need(changed == set(wrapped), "'%s': commands that changed hands: %s" % (name, sorted(changed)))
        for command, base in wrapped.items():
            t.need(mine.get(base) == stock.get(command),
                   "'%s': %s is not the stock %s: %s" % (name, base, command, mine.get(base)))
            t.need("GCodeMacro" in mine.get(command, "") and command in mine.get(command, ""),
                   "'%s': %s is handled by %s" % (name, command, mine.get(command)))
    t.note("%d stock commands compared by the code that handles them. Changed hands: %s."
           % (len(stock), ", ".join("%s (stock code now at %s)" % kv for kv in sorted(HUSH_WRAPPED.items()))))


@test("O1", "Two runs of the unchanged firmware give the same motion (control for O2 and O3)",
      "The comparison used below is sound: the same file run twice on stock firmware plans the same "
      "moves and sends the same step commands. It also shows which MCU commands are not "
      "reproducible, so they are not blamed on Hush.", "stock stock2")
def t_control(t, R):
    t.clean(R("stock"), R("stock2"))
    n, marks = identical_runs(t, R("stock"), R("stock2"), "stock against stock")
    mcu_compare(t, R("stock"), R("stock2"), "stock against stock")
    t.note("%d planned moves and %d snapshots identical" % (n, marks))


def off_test(name):
    def fn(t, R):
        h, s = R(name), R("stock")
        t.clean(h, s)
        n, marks = identical_runs(t, h, s, "installed but off")
        mcu_compare(t, h, s, "installed but off")
        t.need(plain(h.said()) == plain(s.said()), "the console output differs from stock")
        wrapped = dict(HUSH_WRAPPED, **FAN_WRAPPED) if name == "off_fan" else HUSH_WRAPPED
        calls = [r for r in h.of("cmd") if r["name"] in wrapped]
        through = [r for r in h.of("cmd") if r["name"] in wrapped.values()]
        t.need(len(calls) > 20 and len(calls) == len(through),
               "%d wrapped lines but %d reached the stock command" % (len(calls), len(through)))
        text = [r["text"].split(None, 1)[1:] for r in calls] == [r["text"].split(None, 1)[1:] for r in through]
        t.need(text, "a line did not reach the stock command with its parameters unchanged")
        t.note("%d planned moves and %d snapshots identical to stock, console output identical, "
               "%d %s lines (the file's and the firmware routines' own) handed to the stock "
               "command word for word" % (n, marks, len(calls), ", ".join(sorted(wrapped))))
    return fn


test("O2", "With hush.cfg installed and quiet mode off, the print is the same print",
     "Installing the file changes nothing until HUSH is typed: every planned move, every limit and "
     "every step command sent to the motor controllers is identical to the firmware without it.",
     "stock off")(off_test("off"))
test("O3", "The same with hush_aux_fan.cfg installed as well",
     "The optional fan file, which also wraps M106 and M107, changes nothing while quiet mode is "
     "off: motion and fan commands are identical to stock.", "stock off_fan")(off_test("off_fan"))


def level_test(level, run=None):
    def fn(t, R):
        h, s = R(run or level), R("stock")
        t.clean(h, s)
        identical_moves(t, h.moves(None, "A"), s.moves(None, "A"), "before HUSH was typed")
        is_stock(t, h, s, "LAYER_1", "off")
        for gate in ("A", "AFTER_TOOL_CHANGE", "M", "B", "C", "D"):
            is_on(t, h, s, gate, level, corner=gate != "AFTER_TOOL_CHANGE", asked=gate != "M")
        capped(t, h, s, level, "A", "print_end", FIXTURE)
        t.note("in force right after HUSH at gate A: %s (the file had asked for %s)"
               % (show(lim(h.mark("A"))), show(lim(s.mark("A")))))
        over(t, h, s)
        t.need("the print is over" in h.said(), "no message that quiet mode ended with the print")
    return fn


test("N1", "HUSH LEVEL=night typed in the middle of a print",
     "From the next line of the file on, every move the file asks for is planned at or under the "
     "night ceilings, through the file's own SET_VELOCITY_LIMIT and M204 lines, two tool changes "
     "and two pre-extrude routines; no move has a higher acceleration than without Hush; the "
     "path is unchanged; and when the print ends the limits are back as stock leaves them.",
     "stock night")(level_test("night"))
test("N2", "HUSH LEVEL=evening", "The same for the evening level.", "stock evening")(level_test("evening"))
test("N3", "HUSH LEVEL=silent",
     "The same for the silent level, with its top speed raised to the 170 mm/s floor.",
     "stock silent")(level_test("silent"))
test("N4", "HUSH with no LEVEL", "The default level is night.", "stock default")(level_test("night", "default"))


@test("N5", "The tool change and the firmware's own M204 S10000",
      "After a tool change and the pre-extrude routine that follows it, the acceleration in force is "
      "the level's, not the routine's 10000 and not the file's earlier request; the routine's purge, "
      "cut-off and wipe strokes behind the bed are planned exactly as without Hush; and the tool "
      "change's own acceleration is not something Hush lowers.", "stock night")
def t_toolchange(t, R):
    h, s = R("night"), R("stock")
    t.clean(h, s)
    hm, sm = h.mark("AFTER_TOOL_CHANGE"), s.mark("AFTER_TOOL_CHANGE")
    t.same(sm["max_accel"], 10000.0, "stock acceleration after the tool change")
    t.same(hm["max_accel"], 2500.0, "acceleration with Hush night after the tool change")
    asked = [r for r in h.of("cmd") if r["name"] == "M204.9" and "S10000" in r["text"] and r["depth"] > 1]
    t.need(len(asked) >= 2, "the firmware routine's M204 S10000 was not seen (%d)" % len(asked))
    stock = {m["seq"]: m for m in s.of("move")}
    strokes = [m for m in h.moves("A") if m["top"] == "SM_PRINT_PREEXTRUDE_FILAMENT" and in_zone(m)]
    t.need(len(strokes) >= 20, "only %d pre-extrude strokes behind the bed" % len(strokes))
    t.need(all(same_move(m, stock[m["seq"]]) for m in strokes), "a pre-extrude stroke differs from stock")
    t.need(strokes and max(m["accel"] for m in strokes) >= 10000 - 1e-6,
           "the strokes do not reach the routine's own acceleration")
    change = [m for m in h.moves("A") if kind_of(m) == "tool change" and m["kin"]]
    t.need(len(change) >= 20, "only %d tool change moves" % len(change))
    t.need(all(near(m["accel"], stock[m["seq"]]["accel"]) for m in change),
           "a tool change move has a different acceleration from stock")
    dock = [m for m in change if stock[m["seq"]]["cruise_v"] <= 60 + 1e-6]
    t.need(dock and all(m["cruise_v"] <= stock[m["seq"]]["cruise_v"] + 1e-9 for m in dock),
           "a dock stroke is faster than stock")
    corners = sum(1 for m in dock if not same_move(m, stock[m["seq"]]))
    lost = max(stock[m["seq"]]["cruise_v"] - m["cruise_v"] for m in dock) if dock else 0.0
    after = [m for m in h.moves("AFTER_TOOL_CHANGE", "print_end") if m["top"] in SLICED and m["kin"]]
    t.need(after and max(m["accel"] for m in after) <= 2500 + 1e-6, "a sliced move after the tool change is above 2500")
    t.note("%d M204 S10000 from firmware routines passed through; %d purge, cut-off and wipe strokes "
           "identical to stock at up to %g mm/s2; %d tool change moves keep the firmware's %g mm/s2 "
           "(Hush cannot lower it), their travel is capped at %g mm/s instead of %g, and the %d dock "
           "strokes at 60 mm/s and under are never faster (%d of them are planned differently, "
           "because their corners follow the level's corner speed; the largest loss of peak speed "
           "is %.2f mm/s); %d sliced moves after the tool change, highest acceleration %g" % (
               len(asked), len(strokes), max(m["accel"] for m in strokes), len(change),
               max(m["accel"] for m in change), max(m["cruise_v"] for m in change),
               max(stock[m["seq"]]["cruise_v"] for m in change), len(dock), corners, lost, len(after),
               max(m["accel"] for m in after)))


@test("N6", "Limits of an owner's own",
      "LEVEL=own holds the numbers in variable_own over the level it names, and HUSH ACCEL= "
      "VELOCITY= holds typed ones and says how to keep them. Below the floors the floor is used. "
      "However they are chosen, no corner is faster than stock allows, and a value that is not a "
      "usable number changes nothing.", "stock own own_typed own_low own_night own_bad")
def t_own(t, R):
    s = R("stock")
    h = R("own")
    t.clean(h, s)
    is_on(t, h, s, "A", "own")
    capped(t, h, s, "own", "A", "D", FIXTURE, what="LEVEL=own")
    is_stock(t, h, s, "D", "off")
    h = R("own_typed")
    t.clean(h)
    is_on(t, h, s, "A", "own")
    capped(t, h, s, "own", "A", "B", FIXTURE, what="typed")
    is_on(t, h, s, "B", "silent")
    t.need("set variable_own: {'base': 'night', 'velocity': 250.0, 'accel': 3000.0} in hush.cfg." in typed_output(h, "HUSH ACCEL=3000 VELOCITY=250"),
           "how to keep the limits is not said: %s" % typed_output(h, "HUSH ACCEL=3000 VELOCITY=250"))
    h = R("own_low")
    t.clean(h)
    is_on(t, h, s, "A", "own_low")
    n = capped(t, h, s, "own_low", "A", "print_end", FIXTURE, what="at the floors")
    said = typed_output(h, OWN_LOW)
    t.need("VELOCITY=170 is used, the lowest Hush allows." in said and "Z_ACCEL=100 is used" in said and "\n// ACCEL=" not in said, "the floors are not named: %s" % said)
    t.need(audit([(m, o) for m, o in zip(h.moves("A", "AFTER_TOOL_CHANGE"), s.moves("A", "AFTER_TOOL_CHANGE")) if m["top"] in SLICED])["corner"] == 0,
           "corners between A and the tool change are faster than stock")
    h = R("own_night")
    t.clean(h)
    t.need((hush_of(h.mark("evening"))["level"], hush_of(h.mark("own"))["level"], hush_of(h.mark("own"))["cap_accel"]) == ("evening", "own", 3000),
           "own limits in the night hours: %s" % hush_of(h.mark("own")))
    h = R("own_bad")
    t.clean(h)
    for i, line in enumerate(OWN_BAD):
        t.need(hush_of(h.mark("bad%d" % i)) == hush_of(h.mark("boot")) and night_of(h.mark("bad%d" % i)) == night_of(h.mark("boot")), "'%s' changed something" % line)
        t.need(re.search("Nothing was changed|No timer was set|not changed", typed_output(h, line)), "'%s' was not refused: %s" % (line, typed_output(h, line)))


def on_off_test(run, level, on, off):
    def fn(t, R):
        h, s = R(run), R("stock")
        t.clean(h, s)
        is_on(t, h, s, on, level)
        is_stock(t, h, s, off, "off")
        capped(t, h, s, level, on, off, FIXTURE, what="between HUSH and HUSH_OFF")
        n = identical_moves(t, h.moves(off), s.moves(off), "after HUSH_OFF")
        t.need(n > 10, "only %d moves after HUSH_OFF" % n)
        for gate in GATES[GATES.index(off):]:
            is_stock(t, h, s, gate, "off")
        over(t, h, s)
        t.note("right after HUSH_OFF at gate %s: %s, which is what the stock run has there; all %d "
               "later moves identical to stock" % (off, show(lim(h.mark(off))), n))
    return fn


test("R1", "HUSH_OFF gives back what the file last asked for (on at A, off at B)",
     "HUSH_OFF in the middle of a print restores at once the limits the file itself last set, not "
     "the firmware defaults and not the values from before HUSH: from that line on the print is "
     "move for move the print without Hush.", "stock on_off_A_B")(on_off_test("on_off_A_B", "night", "A", "B"))
test("R2", "The same, on after a tool change and off near the end",
     "As R1, at other places in the file.", "stock on_off_T_D")(
         on_off_test("on_off_T_D", "night", "AFTER_TOOL_CHANGE", "D"))
test("R3", "The same, silent, off straight after a firmware routine",
     "As R1 when HUSH_OFF comes right after the pre-extrude routine, which had saved and restored "
     "the lowered acceleration.", "stock on_off_A_T")(
         on_off_test("on_off_A_T", "silent", "A", "AFTER_TOOL_CHANGE"))


@test("R4", "HUSH_OFF in a file that sets acceleration with M204 (documented limitation)",
      "For M204 lines Hush only follows the file's request downwards. So after HUSH_OFF such a file "
      "never has a higher acceleration than stock, and is exactly stock again from its next "
      "SET_VELOCITY_LIMIT line on, but it may stay lower until then.", "stock on_off_A_M")
def t_m204_off(t, R):
    h, s = R("on_off_A_M"), R("stock")
    t.clean(h, s)
    is_on(t, h, s, "A", "night")
    back = next_limit_line(FIXTURE, "HUSH_TEST_GATE NAME=M")
    until = [m for m in h.moves("M") if m["line"] is not None and m["line"] < back]
    stock_until = [m for m in s.moves("M") if m["line"] is not None and m["line"] < back]
    slower = never_faster(t, until, stock_until, "between HUSH_OFF and the file's next limit line")
    later = [m for m in h.moves("M") if m["line"] is None or m["line"] >= back]
    stock_later = [m for m in s.moves("M") if m["line"] is None or m["line"] >= back]
    n = identical_moves(t, later, stock_later, "from the file's next limit line on")
    t.need(hush_of(h.mark("M")).get("mode") == "off", "Hush is not off at M")
    over(t, h, s)
    t.note("at HUSH_OFF the file's last request was M204 P7000 T9000: stock has %g mm/s2, Hush left "
           "%g. %d of %d moves before line %d were planned lower than stock; the %d moves from "
           "line %d on are identical." % (s.mark("M")["max_accel"], h.mark("M")["max_accel"], slower,
                                         len(until), back, n, back))


@test("R5", "A cancelled print",
      "CANCEL_PRINT typed while quiet mode is on: the firmware's cancel routine runs, and the "
      "watchdog, on its real 2 s timer, then puts the limits back and switches quiet mode off.",
      "cancel_stock cancel_on")
def t_cancel(t, R):
    h, s = R("cancel_on"), R("cancel_stock")
    t.clean(h, s)
    t.need(h.mark("after_print")["print_state"] == "cancelled" == s.mark("after_print")["print_state"],
           "the print was not cancelled: %s" % h.mark("after_print")["print_state"])
    mine = [m for m in h.of("move") if m["top"] == "CANCEL_PRINT"]
    theirs = [m for m in s.of("move") if m["top"] == "CANCEL_PRINT"]
    slower = never_faster(t, mine, theirs, "the cancel routine")
    t.need(len(h.of("move")) == len(s.of("move")), "a different number of moves from stock")
    over(t, h, s)
    t.note("the firmware's cancel routine: %d moves, %d of them planned lower than stock. After "
           "the watchdog's look: %s" % (len(mine), slower, show(lim(h.mark("after_print")))))


@test("R6", "A print that stops on an error",
      "A print that the firmware stops itself, running no end macro, also ends quiet mode: the "
      "watchdog sees the print is no longer running and restores the limits.",
      "errstop_stock errstop_on")
def t_errstop(t, R):
    h, s = R("errstop_on"), R("errstop_stock")
    for r in (h, s):
        t.need(r.rc == 0 and r.of("done") and not r.of("problem"),
               "run '%s' broke: %s" % (r.name, "; ".join(r.why_not_clean())[:500]))
        t.need(r.mark("C") is None and r.mark("B2") is not None, "run '%s' did not stop where expected" % r.name)
    state = h.mark("after_print")["print_state"]
    t.need(state == s.mark("after_print")["print_state"] and state not in ("printing", "paused"),
           "print state after the error: %s (stock %s)" % (state, s.mark("after_print")["print_state"]))
    is_on(t, h, s, "B2", "night")
    over(t, h, s)
    t.note("the firmware rejected 'G1 X9999' and left the print in state '%s' (%d moves after the "
           "rejected line, stock %d); after the watchdog's look: %s" % (
               state, len(h.moves("B2")), len(s.moves("B2")), show(lim(h.mark("after_print")))))


@test("R7", "The watchdog's body, invoked directly",
      "Typing the one line the watchdog timer runs (_HUSH_TICK) after a print ends does what the "
      "timer does. This test calls the timer's body by hand instead of waiting for the timer.",
      "stock tick_direct")
def t_tick(t, R):
    h, s = R("tick_direct"), R("stock")
    t.clean(h, s)
    body = h.of("registry")[0]["settings"]["delayed_gcode _hush_watchdog"]["gcode"].strip().split("\n")
    t.need(body[-1].strip() == "_HUSH_TICK", "the watchdog's body does not end in _HUSH_TICK: %s" % body)
    over(t, h, s)


@test("S1", "HUSH typed before the print starts",
      "Asked for while idle, quiet mode waits: the start of the print runs at stock limits even "
      "though the watchdog looks twice during it, and quiet mode comes on by itself once the layer "
      "counter reaches 1. (The file is kept at a gate for 2.6 s so the real 2 s timer can fire; a "
      "batch-mode print is otherwise over in less than that.)", "stock armed")
def t_armed(t, R):
    h, s = R("armed"), R("stock")
    t.clean(h, s)
    t.need(hush_of(h.mark("typed")).get("mode") == "armed", "not waiting after HUSH while idle")
    t.same(lim(h.mark("typed")), lim(h.mark("boot")), "limits after HUSH while idle")
    for gate in ("START", "BEFORE_LAYER_1"):
        is_stock(t, h, s, gate, "armed")
    n = identical_moves(t, h.moves(None, "LAYER_1"), s.moves(None, "LAYER_1"), "before the first layer")
    t.need(n >= 5, "only %d moves before the first layer" % n)
    is_on(t, h, s, "LAYER_1", "night")
    capped(t, h, s, "night", "LAYER_1", "print_end", FIXTURE)
    over(t, h, s)
    t.need("WAITING" in h.said() and "No print is running" in h.said(), "HUSH_STATUS did not say why it waits")


@test("S2", "HUSH NOW=1 typed while idle is not accepted as NOW",
      "NOW=1 cannot be left armed for a print that has not begun: typed while idle it is turned "
      "into a plain HUSH, so the next print's start still runs at stock limits.", "stock now_idle")
def t_now_idle(t, R):
    h, s = R("now_idle"), R("stock")
    t.clean(h, s)
    t.need("NOW=1 only applies" in h.said(), "no message about NOW=1")
    t.need(hush_of(h.mark("typed")).get("forced") is False, "NOW=1 was kept while idle")
    is_stock(t, h, s, "START", "armed")
    identical_moves(t, h.moves(None, "LAYER_1"), s.moves(None, "LAYER_1"), "before the first layer")
    is_on(t, h, s, "LAYER_1", "night")


@test("S3", "HUSH NOW=1 during a print that has not reached layer 1",
      "NOW=1 is the owner's override for files with no layer counter: typed while a print runs, "
      "quiet mode comes on at once.", "stock forced")
def t_forced(t, R):
    h, s = R("forced"), R("stock")
    t.clean(h, s)
    is_on(t, h, s, "START", "night")
    t.need(h.mark("START")["layer"] == 0, "the layer counter is %s" % h.mark("START")["layer"])
    capped(t, h, s, "night", "START", "LAYER_1", what="start moves under NOW=1")
    capped(t, h, s, "night", "LAYER_1", "print_end", FIXTURE)
    over(t, h, s)


@test("S6", "HUSH_STATUS says why quiet mode is waiting, and HUSH waits for a firmware routine",
      "Each reason for waiting is reported in words: no layer yet, a firmware routine running, "
      "about to start. HUSH typed while the firmware reports a routine running does not start "
      "quiet mode under it. Once on, HUSH_STATUS shows what is in force, what the print asked "
      "for and the ceiling. On a freshly started printer it prints the line the README gives "
      "under 'Check that it loaded'.", "stock status timer_idle")
def t_status(t, R):
    h, s = R("status"), R("stock")
    t.clean(h, s)
    fresh = " ".join(line.lstrip("/ ") for line in typed_output(R("timer_idle"), "HUSH_STATUS").split("\n"))
    t.need(fresh == "Hush: off. 500 mm/s top speed, 20000 mm/s2 acceleration and 8 mm/s corner speed "
           "are in force.", "HUSH_STATUS on a freshly started printer said: %r" % fresh[:300])
    is_stock(t, h, s, "START", "armed")
    first = typed_output(h, "HUSH")
    t.need("WAITING" in first and "has not reached its first layer" in first and "NOW=1" in first,
           "HUSH before the first layer said: %r" % first[:300])
    routine = h.mark("routine")
    t.need(hush_of(routine)["mode"] == "armed" and routine["machine"][1] != 0 and routine["layer"] == 1,
           "HUSH during a firmware routine: %s %s" % (hush_of(routine)["mode"], routine["machine"]))
    t.same(lim(routine), lim(s.mark("LAYER_1")), "limits while a firmware routine is running")
    t.need("A firmware routine is running" in typed_output(h, "HUSH", 1), "no reason given during the routine")
    t.need("starts within a few seconds" in typed_output(h, "HUSH_STATUS"), "no 'about to start' message")
    is_on(t, h, s, "LAYER_1", "night")
    shown = typed_output(h, "HUSH_STATUS", 1)
    t.need("night is ON" in shown and "2500 mm/s2 acceleration in force. The print asked for 6000, the "
           "ceiling is 2500." in shown and "Bed ceiling: 15 mm/s and 200 mm/s2." in shown,
           "HUSH_STATUS while on said: %r" % shown[:400])
    t.note("while on, HUSH_STATUS printed: %s" % " / ".join(line.lstrip("/ ") for line in shown.split("\n")))


@test("S7", "HUSH_STATUS says whether Snapmaker's Motor Vibration Compensation is calibrated",
      "Firmware 2.2.0 has its own compensation against motor vibration, and it does nothing until "
      "its owner has run the calibration once. With the firmware's own code for it loaded, "
      "HUSH_STATUS tells a printer that never ran it from one that did, and from one where it is "
      "switched off.", "vibration_fresh vibration_on vibration_off")
def t_vibration(t, R):
    for name, words in (("fresh", "is not calibrated, so it is off. Run it once on the touchscreen"),
                        ("on", "is calibrated and on."), ("off", "is calibrated but switched off.")):
        run = R("vibration_" + name)
        t.clean(run)
        said = typed_output(run, "HUSH_STATUS").split("\n")[-1].lstrip("/ ")
        t.need(said.startswith("Motor Vibration Compensation " + words), "%s: %r" % (name, said[:300]))
        t.note("%s: %s" % (name, said))


def back_to_back(run, how):
    def fn(t, R):
        h, s = R(run), R("b2b_stock")
        t.clean(h, s)
        t.need(hush_of(h.mark("D")).get("mode") == "on", "quiet mode was not on in the first print")
        is_stock(t, h, s, "START:2", "off")
        n = identical_moves(t, h.moves("START:2", "print_end:2"), s.moves("START:2", "print_end:2"),
                            "the second print")
        t.need(n > 100, "only %d moves in the second print" % n)
        t.note("second print started with no gap; at its first watchdog look quiet mode ended (%s) "
               "and all %d of its moves after that are identical to stock" % (how, n))
    return fn


test("S4", "A second print started straight after the first, quiet mode on by layer counter",
     "Quiet mode never runs into the next print's start sequence, even when the next print starts "
     "before the watchdog has seen the first one end: the new print's layer counter is back at 0.",
     "b2b_stock b2b_layer")(back_to_back("b2b_layer", "layer counter back at 0"))
test("S5", "The same with quiet mode forced on by NOW=1",
     "With NOW=1 the layer counter is not consulted, so the watchdog notices the new print by its "
     "running time having gone backwards.", "b2b_stock b2b_forced")(
         back_to_back("b2b_forced", "running time went backwards"))


@test("K1", "variable_keep: True keeps quiet mode across prints",
      "With keep set, the end of a print restores the limits and leaves quiet mode waiting; the "
      "next print starts at stock limits and goes quiet at its first layer; HUSH_OFF ends it.",
      "twice_stock keep")
def t_keep(t, R):
    h, s = R("keep"), R("twice_stock")
    t.clean(h, s)
    is_on(t, h, s, "D", "night")
    is_stock(t, h, s, "between", "armed")
    t.need(h.mark("between")["timers"].get("_HUSH_WATCHDOG") is True, "the watchdog stopped between prints")
    is_stock(t, h, s, "START:2", "armed")
    n = identical_moves(t, h.moves("between", "LAYER_1:2"), s.moves("between", "LAYER_1:2"),
                        "second print before its first layer")
    t.need(n >= 5, "only %d moves before the second first layer" % n)
    is_on(t, h, s, "LAYER_1:2", "night")
    capped(t, h, s, "night", "LAYER_1:2", "print_end:2", FIXTURE, what="second print")
    is_stock(t, h, s, "after_print", "armed")
    end = h.mark("end")
    t.need(hush_of(end).get("mode") == "off" and end["timers"].get("_HUSH_WATCHDOG") is False,
           "HUSH_OFF did not end the waiting")


@test("C1", "Changing level while on",
      "A new HUSH LEVEL= while quiet mode is on applies the new ceilings to what the file asked "
      "for, not to the previous level's ceilings, in both directions; an unknown level changes "
      "nothing.", "stock levels")
def t_levels(t, R):
    h, s = R("levels"), R("stock")
    t.clean(h, s)
    is_on(t, h, s, "A", "evening")
    is_on(t, h, s, "B", "silent")
    is_on(t, h, s, "C", "night")
    is_on(t, h, s, "D", "night")
    capped(t, h, s, "evening", "A", "B", FIXTURE, what="evening")
    capped(t, h, s, "silent", "B", "C", FIXTURE, what="silent")
    capped(t, h, s, "night", "C", "print_end", FIXTURE, what="night")
    t.need("there is no level 'loud'" in h.said(), "no message for the unknown level")
    over(t, h, s)


@test("W1", "Console lines through the wrappers while quiet mode is on",
      "For 18 lines typed during a print (unknown parameters, quoted values, lower case, a comment, "
      "ACCEL_TO_DECEL alone, MINIMUM_CRUISE_RATIO, M204 with S, with P and T, with nothing, with "
      "nonsense, with a line number) the limit in force after each is min(what stock has after "
      "the same line, the ceiling), "
      "and the cruise ratio is exactly stock's. Then HUSH_OFF gives exactly the stock values.",
      "w_stock w_on")
def t_console_on(t, R):
    h, s = R("w_on"), R("w_stock")
    t.clean(h, s)
    lower = 0
    for i, line in enumerate(W_LINES):
        is_on(t, h, s, "w%d" % i, "night", asked=False)
        hm, sm = h.mark("w%d" % i), s.mark("w%d" % i)
        if hm and sm and lim(hm)[:4] != lim(sm)[:4]:
            lower += 1
        if line.upper().startswith("SET_VELOCITY_LIMIT") and "=" in line and hm and sm:
            state = hush_of(hm)
            t.same((state["asked_velocity"], state["asked_corner"]),
                   (sm["max_velocity"], sm["square_corner_velocity"]), "request recorded after '%s'" % line)
    t.need(lower >= 10, "only %d of the lines were held lower than stock" % lower)
    t.same(hush_of(h.mark("w%d" % (len(W_LINES) - 1)))["asked_accel"], 6000.0,
           "acceleration request recorded after the last line")
    is_stock(t, h, s, "D", "off")
    identical_moves(t, h.moves("D"), s.moves("D"), "after HUSH_OFF")
    ratios = sorted({round(s.mark("w%d" % i)["min_cruise_ratio"], 4) for i in range(len(W_LINES))})
    t.note("%d lines; on %d of them Hush held a value below stock's; cruise ratios seen %s, each "
           "equal to stock; after HUSH_OFF: %s" % (len(W_LINES), lower, ratios, show(lim(h.mark("D")))))


@test("W2", "Unknown parameters and odd lines reach the stock command untouched",
      "The wrapper does not parse or rebuild the line: the stock command receives the parameter "
      "text exactly as typed, with quiet mode on and off, so anything the firmware accepts today "
      "or adds later is handled by the firmware.", "w_stock w_on w_off")
def t_console_text(t, R):
    s = R("w_stock")
    t.clean(s)
    for name in ("w_on", "w_off"):
        h = R(name)
        t.clean(h)
        base = [r for r in h.of("cmd") if r["name"] in HUSH_WRAPPED.values()]
        got = []
        for line in W_LINES:
            # the stock command's call that carries this line's parameter text, comment and all
            tail = re.sub(r"^N\d+\s+", "", line).split(None, 1)
            params = tail[1].strip() if len(tail) > 1 else ""
            hits = [r for r in base if r["text"].partition(" ")[2].strip() == params
                    and r["name"] == HUSH_WRAPPED[tail[0].upper()]]
            got.append(bool(hits))
        t.need(all(got), "'%s': lines whose text did not reach the stock command: %s"
               % (name, [l for l, ok in zip(W_LINES, got) if not ok]))
    t.need(plain(R("w_off").said()) == plain(s.said()), "console output with Hush off differs from stock")
    n, marks = identical_runs(t, R("w_off"), s, "typed lines with Hush installed but off")
    t.note("each of the %d lines reached the stock command with its parameter text unchanged, e.g. "
           "'%s'; with Hush off the %d snapshots and the console output equal stock's"
           % (len(W_LINES), W_LINES[1].split(None, 1)[1], marks))


@test("W3", "SET_VELOCITY_LIMIT with no parameters still reports the limits",
      "The stock way to read the limits keeps working, and with quiet mode on it reports what is "
      "really in force, ceilings included.", "w_stock w_on w_off")
def t_report(t, R):
    seen = {}
    for name in ("w_stock", "w_on", "w_off"):
        text = typed_output(R(name), "SET_VELOCITY_LIMIT")
        found = re.search(r"max_velocity: ([\d.]+)\W+max_accel: ([\d.]+)\W+minimum_cruise_ratio: ([\d.]+)"
                          r"\W+square_corner_velocity: ([\d.]+)", text)
        if t.need(found is not None, "'%s' printed no limits: %r" % (name, text[:200])):
            seen[name] = tuple(float(x) for x in found.groups())
            m = R(name).mark("w0")
            t.same(seen[name], (m["max_velocity"], m["max_accel"], m["min_cruise_ratio"],
                                m["square_corner_velocity"]), "'%s': reported against in force" % name)
    if len(seen) == 3:
        t.need(seen["w_off"] == seen["w_stock"], "the report with Hush off differs from stock")
        t.need(seen["w_on"][1] < seen["w_stock"][1], "the report with Hush on does not show the ceiling")
        t.note("stock reports %s; with Hush night on the same line reports %s" % (seen["w_stock"], seen["w_on"]))


@test("E1", "Lines the stock command rejects",
      "A bad value is rejected by the stock command with the stock message, Hush on or off. Hush's "
      "own macros raise nothing. While the error leaves the print's own values in force they are "
      "never above what the print asked for, and the watchdog puts the ceilings back within one "
      "look.", "e_stock e_on")
def t_errors(t, R):
    h, s = R("e_on"), R("e_stock")
    for r in (h, s):
        t.need(r.rc == 0 and r.of("done") and not r.of("problem"), "run '%s' broke: %s"
               % (r.name, "; ".join(r.why_not_clean())[:500]))
    mine, theirs = h.of("raised"), s.of("raised")
    t.need([r["text"] for r in mine] == E_LINES == [r["text"] for r in theirs],
           "lines that raised: with Hush %s, stock %s" % ([r["text"] for r in mine], [r["text"] for r in theirs]))
    for a, b in zip(mine, theirs):
        t.need(plain(a["msg"]) == plain(b["msg"]), "different message for '%s': %s / %s" % (a["text"], a["msg"], b["msg"]))
    for i in range(len(E_LINES)):
        hm, sm = h.mark("e%d" % i), s.mark("e%d" % i)
        t.need(all(x <= y + 1e-6 for x, y in zip(lim(hm), lim(sm))), "after '%s' a limit is above stock: %s"
               % (E_LINES[i], show(lim(hm))))
        t.need(hm["print_state"] == sm["print_state"] == "printing", "the print stopped after '%s'" % E_LINES[i])
    is_on(t, h, s, "D2", "night", asked=False)
    over(t, h, s)
    t.note("%d rejected lines, same message as stock apart from the command name (e.g. \"%s\"); the "
           "print kept running; in force after the last of them: %s; after the watchdog's look: %s"
           % (len(mine), mine[0]["msg"][:90] if mine else "", show(lim(h.mark("e%d" % (len(E_LINES) - 1)))),
              show(lim(h.mark("D2")))))


@test("A1", "A firmware routine that announces itself by action code",
      "While the firmware reports one of its in-print routines running, M204 passes through "
      "unclamped and the corner speed is handed back, wherever the head is; when the routine is "
      "over the watchdog takes the ceilings back, and counts the routine's M204 as a request only "
      "downwards.", "action_stock action")
def t_action(t, R):
    h, s = R("action"), R("action_stock")
    t.clean(h, s)
    busy, sbusy = h.mark("busy"), s.mark("busy")
    t.need(busy["machine"][1] != 0, "the action code was not set: %s" % busy["machine"])
    t.same((busy["max_accel"], busy["square_corner_velocity"]), (9000.0, sbusy["square_corner_velocity"]),
           "acceleration and corner speed during the routine")
    t.same(busy["max_velocity"], 200.0, "top speed during the routine")
    t.same(hush_of(busy)["asked_accel"], 10000.0, "the print's request during the routine")
    is_on(t, h, s, "B2", "night", asked=False)
    t.same(hush_of(h.mark("B2"))["asked_accel"], 9000.0, "the print's request after the routine")
    over(t, h, s)


@test("B1", "A broken level table in hush.cfg",
      "A level with a zero, missing or non-numeric value is refused with a message. Nothing is "
      "half applied and no error is raised, idle or printing.", "stock badtable")
def t_badtable(t, R):
    h, s = R("badtable"), R("stock")
    t.clean(h, s)
    for i in range(3):
        m = h.mark("bad%d" % i)
        t.need(hush_of(m).get("mode") == "off", "a broken level was accepted (%d)" % i)
        t.same(lim(m), lim(h.mark("boot")), "limits after a refused level")
    t.need(h.said().count("missing, out of range or not a number") == 4, "expected four refusals:\n%s" % h.said()[-400:])
    n, marks = identical_runs(t, h, s, "print with a refused level")
    t.note("three broken levels refused while idle and one during the print; the print's %d moves are identical to stock" % n)


@test("T1", "HUSH_IN on the real clock, no print running",
      "The two delayed_gcode timers fire: HUSH_IN MINUTES=0.02 FOR=0.04 switches quiet mode to "
      "waiting after 1.2 s and off again 2.4 s later, on the firmware's own reactor clock. "
      "HUSH_CANCEL_TIMERS and a second HUSH_IN replace what was scheduled.", "timer_idle")
def t_timer_idle(t, R):
    h = R("timer_idle")
    t.clean(h)
    def state(tag):
        m = h.mark(tag)
        # The one-off that loads the night hours a second after the start may still be waiting.
        return hush_of(m), {k: v for k, v in m["timers"].items() if k != "_HUSH_NIGHT_START"}
    st, timers = state("t_set")
    t.need(st["mode"] == "off" and near(st["timer_start"], 0.02) and timers == {
        "_HUSH_TIMER_START": True, "_HUSH_TIMER_STOP": False, "_HUSH_TIMER_BACK": False, "_HUSH_WATCHDOG": False,
        "_HUSH_NIGHT_CLOCK": False}, "after HUSH_IN: %s %s" % (st, timers))
    st, timers = state("t_started")
    t.need(st["mode"] == "armed" and st["timer_start"] == -1 and near(st["timer_stop"], 0.04) and timers == {
        "_HUSH_TIMER_START": False, "_HUSH_TIMER_STOP": True, "_HUSH_TIMER_BACK": False, "_HUSH_WATCHDOG": True,
        "_HUSH_NIGHT_CLOCK": False}, "after the start timer: %s %s" % (st, timers))
    t.same(lim(h.mark("t_started")), lim(h.mark("boot")), "limits while waiting with no print")
    st, timers = state("t_stopped")
    t.need(st["mode"] == "off" and st["timer_stop"] == -1 and not any(timers.values()), "after the stop timer: %s %s" % (st, timers))
    st, timers = state("t_long")
    t.need(near(st["timer_start"], 45) and st["timer_level"] == "silent" and st["timer_length"] == 0
           and timers["_HUSH_TIMER_START"], "a second HUSH_IN did not replace the first: %s" % st)
    st, timers = state("t_cancelled")
    t.need(st["timer_start"] == -1 and not any(timers.values()), "HUSH_CANCEL_TIMERS left a timer: %s %s" % (st, timers))
    st, timers = state("t_now")
    t.need(st["mode"] == "armed" and st["timer_start"] == -1, "HUSH_IN MINUTES=0 did not act at once: %s" % st)
    armed = h.mark("idle_armed")
    t.same(armed["max_accel"], 4000.0, "while waiting, M204 and SET_VELOCITY_LIMIT pass straight through")
    st, timers = state("idle_off")
    t.need(st["mode"] == "off" and not any(timers.values()), "HUSH_OFF while waiting: %s %s" % (st, timers))
    t.need("will switch on in 0.02 min and off 0.04 min after that" in h.said(), "no confirmation message")


@test("T2", "Input that HUSH_IN and HUSH must refuse",
      "Missing, negative, non-numeric, 'nan', 'inf' and out-of-range values, and unknown levels, "
      "set no timer, change nothing and raise no error.", "timer_idle")
def t_timer_bad(t, R):
    h = R("timer_idle")
    t.clean(h)
    for i, line in enumerate(T_BAD):
        m = h.mark("bad%d" % i)
        st = hush_of(m)
        t.need(st["mode"] == "off" and st["timer_start"] == -1 and st["timer_stop"] == -1
               and not any(m["timers"].values()), "'%s' was accepted: %s" % (line, st))
        said = typed_output(h, line)
        t.need("No timer was set" in said, "'%s' gave no refusal: %r" % (line, said[:120]))
    t.need(hush_of(h.mark("loud"))["mode"] == "off" and "there is no level 'loud'" in h.said(),
           "HUSH LEVEL=loud was not refused")
    t.note("%d bad HUSH_IN lines and one bad HUSH line refused, none raised an error" % len(T_BAD))


@test("T3", "HUSH_IN on the real clock during a print",
      "A timer set during a print switches quiet mode on when it fires and off again after FOR. "
      "The file is kept at two gates (1.8 s and 3.2 s) so that the real 1.2 s and 2.4 s timers "
      "fire while the print is still running.", "stock timer_print")
def t_timer_print(t, R):
    h, s = R("timer_print"), R("stock")
    t.clean(h, s)
    is_stock(t, h, s, "A", "off")
    identical_moves(t, h.moves(None, "AFTER_TOOL_CHANGE"), s.moves(None, "AFTER_TOOL_CHANGE"), "before the timer fired")
    is_on(t, h, s, "AFTER_TOOL_CHANGE", "silent")
    capped(t, h, s, "silent", "AFTER_TOOL_CHANGE", "B", FIXTURE, what="while the timer held quiet mode on")
    is_stock(t, h, s, "B", "off")
    identical_moves(t, h.moves("B"), s.moves("B"), "after the timer switched it off")
    over(t, h, s)


@test("T4", "The timers' bodies, invoked directly",
      "The start and stop timers each run one line. This test types those lines during a print "
      "instead of waiting for the timers, and says so: it proves what the timers do when they "
      "fire, not that they fire (T1 and T3 do that, with short delays).", "stock timer_direct")
def t_timer_direct(t, R):
    h, s = R("timer_direct"), R("stock")
    t.clean(h, s)
    settings = h.of("registry")[0]["settings"]
    t.need(settings["delayed_gcode _hush_timer_start"]["gcode"].strip() == "_HUSH_TIMER FIRED=START",
           "the start timer's body is not the line this test types")
    t.need(settings["delayed_gcode _hush_timer_stop"]["gcode"].strip() == "_HUSH_TIMER FIRED=STOP",
           "the stop timer's body is not the line this test types")
    st = hush_of(h.mark("scheduled"))
    t.need(st["mode"] == "off" and near(st["timer_start"], 30) and h.mark("scheduled")["timers"]["_HUSH_TIMER_START"],
           "HUSH_IN MINUTES=30 did not schedule: %s" % st)
    is_on(t, h, s, "A", "evening")
    st = hush_of(h.mark("A"))
    t.need(st["timer_start"] == -1 and near(st["timer_stop"], 45) and h.mark("A")["timers"]["_HUSH_TIMER_STOP"],
           "the stop timer was not set by the start body: %s" % st)
    capped(t, h, s, "evening", "A", "B", FIXTURE, what="between the two bodies")
    stopped = h.mark("stopped")
    t.need(hush_of(stopped)["mode"] == "off" and not stopped["timers"]["_HUSH_TIMER_STOP"], "the stop body left quiet mode on")
    is_stock(t, h, s, "B", "off")
    identical_moves(t, h.moves("B"), s.moves("B"), "after the stop body")


@test("T5", "HUSH and HUSH_OFF with UNTIL= or FOR=, by the clock",
      "Each sets the timer for the minutes that are left, says so, and lasts from print to print. At "
      "the end the night hours decide at once if there are any; without them, or after a level "
      "chosen by hand, HUSH_OFF UNTIL= brings that level or the default back. A time that is not "
      "one, or an unknown clock, changes nothing. The timers' bodies are invoked directly.",
      "twice_stock until loud")
def t_until(t, R):
    h, s = R("until"), R("twice_stock")
    t.clean(h, s)
    def at(tag):
        x = hush_of(h.mark(tag))
        return x["mode"], x["level"], x["until"], x["loud_until"]
    def due(tag, timer, minutes):
        left = h.mark(tag)["due"].get(timer)
        t.need(left is not None and minutes * 60 - 5 < left <= minutes * 60, "at %s %s is due in %s s, expected %d" % (tag, timer, left, minutes * 60))
    for i, line in enumerate(UNTIL_BAD):
        t.need(hush_of(h.mark("bad%d" % i)) == hush_of(h.mark("boot")), "'%s' changed something" % line)
        t.need("Nothing was changed" in typed_output(h, line), "'%s' was not refused" % line)
    t.need(at("typed") == ("armed", "night", 420, -1), "typed: %s" % (at("typed"),))
    due("typed", "_HUSH_TIMER_STOP", 9 * 60 + 15)
    t.need("night until 07:00, which is in 9 h 15 min, from print to print." in typed_output(h, "HUSH UNTIL=07:00"), "the end is not said")
    is_stock(t, h, s, "START", "armed")
    is_on(t, h, s, "LAYER_1", "night")
    capped(t, h, s, "night", "LAYER_1", "print_end", FIXTURE, what="until 07:00")
    is_stock(t, h, s, "after_print", "armed", stag="between")
    t.need(at("louder") == ("armed", "silent", 420, -1) and h.mark("louder")["timers"]["_HUSH_TIMER_STOP"], "a new level dropped the end: %s" % (at("louder"),))
    t.need("Quiet mode ends at 07:00." in typed_output(h, "HUSH_STATUS"), "HUSH_STATUS does not name the end")
    t.need(at("ended")[0] == "off" and at("ended")[2] == -1, "the end: %s" % (at("ended"),))
    due("a_day", "_HUSH_TIMER_STOP", 24 * 60)
    t.need(at("level_kept") == ("armed", "evening", 495, -1), "UNTIL alone changed the level: %s" % (at("level_kept"),))
    due("level_kept", "_HUSH_TIMER_STOP", 75)
    t.need(at("cancelled") == ("armed", "evening", -1, -1) and not h.mark("cancelled")["timers"]["_HUSH_TIMER_STOP"], "HUSH_CANCEL_TIMERS: %s" % (at("cancelled"),))
    t.need(at("no_hours")[3] == 22 * 60 and hush_of(h.mark("no_hours"))["loud_level"] == "night", "without night hours: %s" % hush_of(h.mark("no_hours")))
    due("no_hours", "_HUSH_TIMER_BACK", 15 * 60)
    t.need(at("plain_off")[3] == -1 and not h.mark("plain_off")["timers"]["_HUSH_TIMER_BACK"], "a plain HUSH_OFF left the timer")
    t.need(at("for_a_while") == ("armed", "silent", 510, -1), "FOR=90 at 07:00: %s" % (at("for_a_while"),))
    due("for_a_while", "_HUSH_TIMER_STOP", 90)
    t.need(at("loud_day")[0] == "off" and at("loud_day")[3] == 420 and hush_of(h.mark("loud_day"))["loud_level"] == "silent", "HUSH_OFF FOR=1440: %s" % (at("loud_day"),))
    due("loud_day", "_HUSH_TIMER_BACK", 24 * 60)
    t.need(hush_of(h.mark("no_clock")) == hush_of(h.mark("plain_again")), "an unknown clock was used")
    t.need("the time is not known" in typed_output(h, "HUSH UNTIL=09:00") and "the time is not known" in typed_output(h, "HUSH_OFF UNTIL=09:00"), "an unknown clock is not reported")

    h = R("loud")
    t.clean(h)
    def night(tag):
        x = hush_of(h.mark(tag))
        return x["mode"], x["level"], x["own_night"]
    due("loud", "_HUSH_TIMER_BACK", 90)
    t.need(night("loud")[0] == "off" and night("still")[0] == "off", "the night hours did not wait: %s" % (night("still"),))
    t.need("It stays off until 22:00. Then the night hours decide again." in typed_output(h, "HUSH_STATUS"), "HUSH_STATUS does not name the loud time")
    t.need(night("quiet") == ("armed", "silent", True), "22:00: %s" % (night("quiet"),))
    t.need(hush_of(h.mark("by_hand"))["loud_level"] == "night" and night("hand_back") == ("armed", "night", False), "a level by hand did not come back: %s" % (night("hand_back"),))
    t.need(night("skipped")[0] == "off" and night("after_skip") == ("armed", "silent", True), "a skipped night: %s" % (night("after_skip"),))
    t.need(night("taken_over") == ("armed", "silent", False) and night("given_back") == ("armed", "silent", True), "06:00 left a gap: %s" % (night("given_back"),))
    t.need(night("changed_mind")[0] == "armed" and hush_of(h.mark("changed_mind"))["loud_until"] == -1 and not h.mark("changed_mind")["timers"]["_HUSH_TIMER_BACK"], "HUSH did not end the loud time")


@test("T6", "HUSH_TOGGLE",
      "On and off with one command during a print, with a level if one is given. During night hours "
      "off means not tonight, and on again is the level of the night hours, which then also end it.",
      "stock toggle toggle_night")
def t_toggle(t, R):
    h, s = R("toggle"), R("stock")
    t.clean(h, s)
    is_on(t, h, s, "A", "night")
    is_stock(t, h, s, "B", "off")
    is_on(t, h, s, "C", "silent")
    over(t, h, s)
    h = R("toggle_night")
    t.clean(h)
    def state(tag):
        return hush_of(h.mark(tag))["mode"], hush_of(h.mark(tag))["own_night"], night_of(h.mark(tag))["skip"]
    t.need(state("off") == ("off", False, True), "off at night: %s" % (state("off"),))
    t.need(state("on") == ("armed", True, False) and hush_of(h.mark("on"))["level"] == "silent", "on at night: %s" % (state("on"),))
    t.need(state("morning")[0] == "off", "the night hours did not end it")


def night_of(mark):
    return mark.get("_HUSH_NIGHT") or {}


@test("H1", "Night hours in hush.cfg: a print that runs into the night and out of it",
      "With night_hours 22:00-07:00=silent in the settings and nothing typed, the print is "
      "stock to the bit until 22:00, held at the chosen level from the first look at the clock at "
      "or after 22:00 until the first at or after 07:00, and stock again from there.", "stock night_start")
def t_night(t, R):
    h, s = R("night_start"), R("stock")
    t.clean(h, s)
    settings = h.of("registry")[0]["settings"]
    lines = [line.strip() for line in settings["delayed_gcode _hush_night_clock"]["gcode"].strip().split("\n")]
    t.need(lines == ["UPDATE_DELAYED_GCODE ID=_HUSH_NIGHT_CLOCK DURATION=20"] + LOOK,
           "the clock timer's body is not the lines this test types: %s" % lines)
    loaded = night_of(h.mark("loaded"))
    t.need((loaded["hours"], loaded["minute"], loaded["active"]) == ("22:00-07:00=silent", 21 * 60 + 30, ""),
           "loaded from the settings: %s" % loaded)
    t.need(h.mark("loaded")["timers"]["_HUSH_NIGHT_CLOCK"] is True, "the clock timer is not running")
    t.need("Night hours: every day 22:00 to 07:00 silent.\n// It is about Sat 21:30 now. Silent starts at 22:00." in h.said(), "HUSH_STATUS does not name the night hours")
    is_stock(t, h, s, "before22", "off", stag="A")
    n = identical_moves(t, h.moves(None, "before22"), s.moves(None, "A"), "before 22:00")
    is_on(t, h, s, "A", "silent")
    capped(t, h, s, "silent", "A", "C", FIXTURE, what="between 22:00 and 07:00")
    t.need(hush_of(h.mark("before7"))["mode"] == "on", "quiet mode ended before 07:00")
    is_stock(t, h, s, "C", "off")
    m = identical_moves(t, h.moves("C"), s.moves("C"), "after 07:00")
    t.need(n >= 5 and m >= 5, "only %d and %d moves outside the night" % (n, m))
    t.need("the night hours are over" in h.said(), "the end of the night was not announced")
    over(t, h, s)


@test("H2", "Night hours: several prints in one night",
      "Two prints that start during the night each run their start sequence at stock limits and go "
      "quiet at their first layer with nothing typed; between them the limits are restored. At "
      "07:00 with no print running quiet mode is off and its timers are stopped.", "twice_stock night_twice")
def t_night_twice(t, R):
    h, s = R("night_twice"), R("twice_stock")
    t.clean(h, s)
    is_stock(t, h, s, "boot", "armed")
    for tag in ("", ":2"):
        is_stock(t, h, s, "START" + tag, "armed")
        is_on(t, h, s, "LAYER_1" + tag, "silent")
        capped(t, h, s, "silent", "LAYER_1" + tag, "print_end" + tag, FIXTURE, what="print" + tag)
    identical_moves(t, h.moves("between", "LAYER_1:2"), s.moves("between", "LAYER_1:2"), "second print before its first layer")
    is_stock(t, h, s, "between", "armed")
    is_stock(t, h, s, "after_print", "armed")
    is_stock(t, h, s, "end", "off", stag="after_print")
    timers = h.mark("end")["timers"]
    t.need(timers["_HUSH_WATCHDOG"] is False and timers["_HUSH_NIGHT_CLOCK"] is True, "timers after 07:00: %s" % timers)


@test("H3", "Night hours give way to a person",
      "A level typed by hand is not replaced at 22:00 and not ended at 07:00. HUSH_OFF during the "
      "night means not tonight, and the next night starts by itself. The end of a HUSH_IN timer "
      "hands over to the night hours at once. HUSH_NIGHT OFF=1 ends both.", "stock night_hand night_off")
def t_night_hand(t, R):
    h, s = R("night_hand"), R("stock")
    t.clean(h, s)
    def state(tag):
        return hush_of(h.mark(tag))["mode"], hush_of(h.mark(tag))["level"], hush_of(h.mark(tag))["own_night"]
    is_on(t, h, s, "A", "evening")
    is_on(t, h, s, "B", "evening")
    is_on(t, h, s, "C", "evening")
    capped(t, h, s, "evening", "A", "print_end", FIXTURE, what="typed by hand, through 22:00 and 07:00")
    t.need(state("after_print")[0] == "off", "the hand-typed level outlived its print")
    t.need(state("night2") == ("armed", "night", True), "the next night did not start: %s" % (state("night2"),))
    t.need(state("not_tonight")[0] == "off" and night_of(h.mark("not_tonight"))["skip"] is True, "HUSH_OFF did not hold for the night")
    t.need("the night hours are skipped until they start again at 22:00." in h.said(), "HUSH_OFF did not say what it means at night")
    t.need(state("next_night") == ("armed", "night", True), "the night after a skipped one did not start")
    t.need(state("by_timer") == ("armed", "night", False) and state("timer_over") == ("armed", "night", True)
           and night_of(h.mark("timer_over"))["skip"] is False, "the end of a timer left a gap or counted as HUSH_OFF: %s" % (state("timer_over"),))
    t.need(state("back") == ("armed", "night", True), "the night hours did not stay on after the timer")
    end = h.mark("off")
    t.need(state("off")[0] == "off" and night_of(end)["windows"] == [] and not any(end["timers"].values()),
           "HUSH_NIGHT OFF=1 left something: %s %s" % (night_of(end), end["timers"]))
    h = R("night_off")
    t.clean(h)
    is_on(t, h, s, "A", "night")
    is_stock(t, h, s, "B", "off")
    is_stock(t, h, s, "C", "off")
    identical_moves(t, h.moves("B"), s.moves("B"), "after HUSH_OFF at night")


@test("H4", "Night hours and a clock that is not set, wrong or out of reach",
      "With the year 1970 night hours wait and say why; HUSH_CLOCK NOW= gives the time and is "
      "dropped when the real clock arrives; on a set clock it is an offset that the message names. "
      "When a macro cannot reach the clock, nothing starts and nothing raises an error.", "night_clock")
def t_night_clock(t, R):
    h = R("night_clock")
    t.clean(h)
    def at(tag):
        n = night_of(h.mark(tag))
        return n["minute"], n["active"], hush_of(h.mark(tag))["mode"]
    t.need(at("unset") == (-1, "", "off"), "an unset clock was used: %s" % (at("unset"),))
    t.need("The printer's clock is not set, so night hours cannot start." in typed_output(h, "HUSH_NIGHT START=22:00 END=07:00"), "no warning about the clock")
    t.need("They cannot start: the printer's clock is not known." in typed_output(h, "HUSH_STATUS"), "HUSH_STATUS is silent about it")
    t.need(at("told") == (21 * 60 + 55, "", "off"), "HUSH_CLOCK on an unset clock: %s" % (at("told"),))
    t.need(at("ten") == (22 * 60, "night", "armed"), "five minutes later: %s" % (at("ten"),))
    t.need(at("set")[0] == 22 * 60 + 20 and night_of(h.mark("set"))["offset"] == 0, "the correction outlived the unset clock: %s" % night_of(h.mark("set")))
    t.need(at("zone") == (21 * 60 + 20, "", "off") and night_of(h.mark("zone"))["offset"] == -60, "one hour back: %s" % night_of(h.mark("zone")))
    t.need("set variable_clock_offset: -60 in hush.cfg" in typed_output(h, "HUSH_CLOCK NOW=21:20"), "the offset is not named")
    t.need(at("zone_night") == (22 * 60, "night", "armed"), "22:00 with the offset: %s" % (at("zone_night"),))
    t.need(at("noon") == (13 * 60 + 30, "evening", "armed") and hush_of(h.mark("noon"))["level"] == "evening", "hours within one day: %s" % (at("noon"),))
    t.need(at("noon_over") == (14 * 60, "", "off"), "the end of hours within one day: %s" % (at("noon_over"),))
    t.need(at("none") == (-1, "", "off"), "without a clock: %s" % (at("none"),))
    t.need("This firmware does not let a macro read the clock" in typed_output(h, "HUSH_NIGHT"), "a missing clock is not reported")


@test("H5", "Input that HUSH_NIGHT and HUSH_CLOCK must refuse",
      "A missing time, times out of range or not a time, equal times and an unknown level change "
      "nothing and raise no error.", "night_clock")
def t_night_bad(t, R):
    h = R("night_clock")
    t.clean(h)
    before = night_of(h.mark("noon_over"))
    for i, line in enumerate(N_BAD):
        after = night_of(h.mark("bad%d" % i))
        if line in N_BAD[:2]:  # one time is enough once hours are set: only that one changes
            t.need(after["hours"] == ("22:00-14:00=evening", "22:00-07:00=evening")[i], "'%s' gave %s" % (line, after["hours"]))
            before = after
        else:
            t.need(all(after[k] == before[k] for k in ("hours", "words", "windows", "offset")), "'%s' changed %s" % (line, after))
            t.need("not changed" in typed_output(h, line) or "Nothing was changed" in typed_output(h, line), "'%s' was not refused" % line)
    t.note("%d lines" % len(N_BAD))


@test("H6", "Night hours on the computer's real clock and Klipper's real timer",
      "Nothing is replaced here: the macro reads the time of day of the computer the test runs on. "
      "Hours that cover now start at once, hours two hours away do not, and with quiet mode taken "
      "off behind its back the 20 s timer puts it back. The print that follows is quiet from its "
      "first layer.", "stock night_real")
def t_night_real(t, R):
    h, s = R("night_real"), R("stock")
    t.clean(h, s)
    t.need(hush_of(h.mark("typed"))["mode"] == "armed" and night_of(h.mark("typed"))["minute"] >= 0, "hours that cover now did not start: %s" % night_of(h.mark("typed")))
    t.need(hush_of(h.mark("later"))["mode"] == "off" and night_of(h.mark("later"))["active"] == "", "hours two hours away started: %s" % night_of(h.mark("later")))
    t.need(hush_of(h.mark("cleared"))["mode"] == "off", "the test did not clear quiet mode")
    t.need(hush_of(h.mark("fired"))["mode"] == "armed", "the 20 s timer did not act: %s" % night_of(h.mark("fired")))
    is_stock(t, h, s, "START", "armed")
    is_on(t, h, s, "LAYER_1", "night")
    capped(t, h, s, "night", "LAYER_1", "print_end", FIXTURE, what="the whole print")


@test("H7", "The settings from before there were several spans",
      "night_start, night_end and night_level in an owner's own settings still give the hours they "
      "gave before.", "night_old night_start")
def t_night_old(t, R):
    old, new = R("night_old"), R("night_start")
    t.clean(old, new)
    t.need(night_of(old.mark("loaded")) == night_of(new.mark("loaded")), "the old settings gave %s" % night_of(old.mark("loaded")))


@test("H8", "Several spans in one night",
      "The level is handed from one span to the next during a print, and where two spans overlap "
      "the quieter one holds. No move between is planned on the limits in between, and none runs "
      "faster than stock. A paused print is handed over when it resumes. A level typed by hand is "
      "left alone, and HUSH_OFF lasts to the end of the last span.",
      "stock pause_stock night_two night_two_pause night_two_hand")
def t_night_two(t, R):
    h, s = R("night_two"), R("stock")
    t.clean(h, s)
    is_stock(t, h, s, "LAYER_1", "off")
    is_on(t, h, s, "A", "evening")
    capped(t, h, s, "evening", "A", "AFTER_TOOL_CHANGE", FIXTURE, what="19:00 to 21:45")
    is_on(t, h, s, "AFTER_TOOL_CHANGE", "silent")
    capped(t, h, s, "silent", "AFTER_TOOL_CHANGE", "C", FIXTURE, what="21:45 to 07:00")
    is_stock(t, h, s, "C", "off")
    identical_moves(t, h.moves("C"), s.moves("C"), "after 07:00")
    over(t, h, s)

    h, s = R("night_two_pause"), R("pause_stock")
    t.clean(h, s)
    t.need(hush_of(h.mark("paused"))["level"] == "evening", "handed over while the print was paused")
    t.need((hush_of(h.mark("resumed"))["level"], hush_of(h.mark("resumed"))["mode"]) == ("silent", "on"),
           "not handed over after the pause: %s" % hush_of(h.mark("resumed")))
    never_faster(t, h.moves(), s.moves(), "handed over around a pause")

    h = R("night_two_hand")
    t.clean(h)
    def state(tag):
        return hush_of(h.mark(tag))["mode"], hush_of(h.mark(tag))["level"]
    t.need(state("evening") == ("armed", "evening") and state("silent") == ("armed", "silent"), "with no print: %s %s" % (state("evening"), state("silent")))
    t.need(state("skipped")[0] == "off" and state("still")[0] == "off", "HUSH_OFF in the first span ended with it")
    t.need("skipped until they start again at 19:00." in h.said(), "HUSH_OFF did not say until when")
    t.need(state("by_hand") == ("armed", "night"), "a level typed by hand was replaced: %s" % (state("by_hand"),))
    t.need(state("again") == ("armed", "evening"), "the next day did not start: %s" % (state("again"),))
    t.need(state("all_day")[0] == "off" and state("no_gap")[0] == "off", "HUSH_OFF did not hold in hours without a gap")
    t.need("The night hours have no gap".lower() in h.said().lower(), "hours without a gap are not mentioned")


@test("H9", "Days of the week",
      "One week of night hours with overlapping spans, days of their own and a day off, looked at 98 "
      "times. The level, the time of the next change and the next start are compared with a model "
      "in Python that goes through the week minute by minute.", "night_week")
def t_week(t, R):
    h = R("night_week")
    t.clean(h)
    quiet = {"": 3, "evening": 2, "night": 1, "silent": 0}
    week = [""] * 10080
    for days, start, end, level in WEEK_SPANS:
        for day in days.split():
            for m in range(start, end):
                at = (DAYS.index(day) * 1440 + m) % 10080
                week[at] = min(week[at], level, key=quiet.get)
    for i, clock in enumerate(WEEK_LOOKS):
        n, hush = night_of(h.mark("week%d" % i)), hush_of(h.mark("week%d" % i))
        here = n["day"] * 1440 + n["minute"]
        t.need("%s %02d:%02d" % (DAYS[n["day"]], n["minute"] // 60, n["minute"] % 60) == clock, "%s was read as %s" % (clock, n))
        ahead = [week[(here + m) % 10080] for m in range(10081)]
        change = next(m for m, level in enumerate(ahead) if level != ahead[0])
        gap = next(m for m, level in enumerate(ahead) if level == "")
        back = next(m for m, level in enumerate(ahead) if m > gap and level != "")
        want = (week[here], (here + change) % 10080, ahead[change], (here + back) % 10080)
        got = (n["active"], n["change"], n["change_to"], n["back"])
        t.need(got == want, "%s: %s, expected %s" % (clock, got, want))
        t.need((hush["mode"], hush["level"]) == ("armed", want[0]) if want[0] else hush["mode"] == "off", "%s: quiet mode is %s %s" % (clock, hush["mode"], hush["level"]))
    t.need(len({night_of(h.mark("week%d" % i))["active"] for i in range(len(WEEK_LOOKS))}) == 4, "a level never came up")
    t.need("It is about Wed 12:00 now. Evening starts at Thu 20:00." in typed_output(h, "HUSH_STATUS"), "a change on another day is not named with its day")
    t.need("It is about Sat 01:00 now. They end at 09:00." in typed_output(h, "HUSH_STATUS", 1), "the end of the span is not named")
    t.need("start again at 23:00." in typed_output(h, "HUSH_OFF"), "HUSH_OFF named another start")
    t.note("%d looks" % len(WEEK_LOOKS))


@test("H10", "How night hours are written",
      "Every accepted way to write them, how Hush keeps it and how Hush says it.", "night_texts")
def t_night_texts(t, R):
    h = R("night_texts")
    t.clean(h)
    for i, (typed, hours, words) in enumerate((n["typed"], n["hours"], n["words"]) for n in N_TEXTS["good"]):
        n = night_of(h.mark("text%d" % i))
        t.need((n["hours"], n["words"]) == (hours, words), "%s: %s | %s" % (typed, n["hours"], n["words"]))
        t.need("set variable_night_hours: '%s' in hush.cfg" % hours in typed_output(h, 'HUSH_NIGHT HOURS="%s"' % typed), "%s: the setting is not named" % typed)


@test("H11", "The day when the printer's clock is far off or not set",
      "A clock nine hours ahead is put on the day before with DAY, and the day turns at the owner's "
      "midnight. Without a day on a clock that is not set, the hours of every day count.", "night_day")
def t_night_day(t, R):
    h = R("night_day")
    t.clean(h)
    def at(tag):
        n = night_of(h.mark(tag))
        return n["day"], n["minute"], n["offset"], n["active"]
    t.need(at("wrong_day") == (1, 22 * 60, 9 * 60, ""), "without a day: %s" % (at("wrong_day"),))
    t.need(at("right_day") == (0, 22 * 60, -15 * 60, "night"), "with a day: %s" % (at("right_day"),))
    t.need("The time is Mon 22:00, which is 900 min behind the printer's own clock." in h.said(), "the day is not named")
    t.need(at("morning") == (1, 7 * 60 + 1, -15 * 60, ""), "nine hours later: %s" % (at("morning"),))
    t.need(at("no_day")[0] == -1 and at("no_day")[3] == "night", "no day on an unset clock: %s" % (at("no_day"),))
    t.need("The day is not known, so the hours of every day count." in h.said(), "the missing day is not named")
    t.need((at("told_day")[0], at("told_day")[3]) == (6, ""), "a day on an unset clock: %s" % (at("told_day"),))
    t.need((at("next_day")[:2], at("next_day")[3]) == ((0, 23 * 60 + 5), "night"), "the day after: %s" % (at("next_day"),))


def pause_lines():
    with open(FIXTURE) as f:
        return {f.read().split("\n").index("HUSH_TEST_GATE NAME=B") + 1}


@test("P1", "PAUSE and RESUME while quiet mode is on",
      "The firmware's pause and resume routines complete; resume's cut-off, wipe and discard "
      "strokes behind the bed are planned exactly as without Hush; no move has a higher "
      "acceleration than stock; a watchdog look during the pause changes nothing; and the print "
      "carries on under the ceilings.", "pause_stock pause_on")
def t_pause(t, R):
    h, s = R("pause_on"), R("pause_stock")
    t.clean(h, s)
    for tag in ("paused", "resumed"):
        t.need(h.mark(tag)["print_state"] == s.mark(tag)["print_state"], "print state at '%s'" % tag)
    t.need(h.mark("paused")["print_state"] == "paused", "the print did not pause")
    t.need(hush_of(h.mark("paused"))["mode"] == "on", "quiet mode did not stay on through the pause")
    capped(t, h, s, "night", "A", "print_end", FIXTURE, typed_at=pause_lines())
    strokes = [m for m in h.moves("A") if m["top"] == "RESUME" and in_zone(m)]
    t.need(len(strokes) >= 10 and max(m["accel"] for m in strokes) >= 10000 - 1e-6,
           "resume made %d strokes behind the bed" % len(strokes))
    for gate in ("C", "D"):
        is_on(t, h, s, gate, "night")
    over(t, h, s)
    t.note("at the pause: %s. Right after RESUME: %s (stock: %s)" % (
        show(lim(h.mark("paused"))), show(lim(h.mark("resumed"))), show(lim(s.mark("resumed")))))


@test("P2", "HUSH typed while the print is paused",
      "Quiet mode waits for the resume instead of changing limits under the pause routine, then "
      "comes on.", "pause_stock pause_arm")
def t_pause_arm(t, R):
    h, s = R("pause_arm"), R("pause_stock")
    t.clean(h, s)
    is_stock(t, h, s, "paused", "armed")
    t.need("The print is paused" in h.said(), "HUSH_STATUS did not say it waits for the resume")
    identical_moves(t, h.moves(None, "B2"), s.moves(None, "B2"), "up to the resume")
    is_on(t, h, s, "B2", "night")
    capped(t, h, s, "night", "B2", "print_end", FIXTURE)
    over(t, h, s)


@test("P3", "HUSH_OFF typed while the print is paused (documented limitation)",
      "The pause saved the lowered acceleration and RESUME restores it, so after HUSH_OFF during a "
      "pause the print never has a higher acceleration than stock, and is exactly stock again "
      "from the file's next limit line on, but it may stay lower until then.",
      "pause_stock pause_off")
def t_pause_off(t, R):
    h, s = R("pause_off"), R("pause_stock")
    t.clean(h, s)
    t.need(hush_of(h.mark("paused"))["mode"] == "off", "HUSH_OFF during the pause did not switch off")
    back = next_limit_line(FIXTURE, "HUSH_TEST_GATE NAME=B2")
    split = lambda r: ([m for m in r.moves("paused") if m["line"] is not None and m["line"] < back],
                       [m for m in r.moves("paused") if m["line"] is None or m["line"] >= back])
    (mine_a, mine_b), (stock_a, stock_b) = split(h), split(s)
    slower = never_faster(t, mine_a, stock_a, "between RESUME and the file's next limit line")
    n = identical_moves(t, mine_b, stock_b, "from the file's next limit line on")
    over(t, h, s)
    t.note("after RESUME: Hush left %g mm/s2, stock has %g. %d of %d moves before line %d were planned "
           "lower than stock; the %d moves after are identical." % (
               h.mark("resumed")["max_accel"], s.mark("resumed")["max_accel"], slower, len(mine_a), back, n))


def aux(mark):
    return mark["fans"]["extendable_fan"]


def part_fan(mark):
    return mark["fans"]["main_fan"]


def cover_of(mark):
    return mark.get("cover") or {}


def cover_is(t, run, tag, **want):
    got = cover_of(run.mark(tag))
    for key, value in want.items():
        t.same(got.get(key), value, "%s: the top cover's %s at %s" % (run.name, key, tag))


def cover_lines(run):
    return [r["text"] for r in run.of("cmd") if r["name"] == "SET_PURIFIER_MODE"]


@test("U1", "The top cover's fan runs slower while quiet mode is on, and the firmware keeps the chamber cool",
      "With Snapmaker's own code for the cover running, the night level lowers the lowest speed of "
      "the fan from 60 % to 30 % and leaves both temperature limits as the slicer set them. When "
      "the chamber gets warm the firmware turns the fan up by itself, at the alarm temperature to "
      "100 %, exactly as without Hush, and back down to 30 % afterwards. HUSH_OFF gives the 60 % "
      "back, and the end of the print switches the cover off as always.", "cover_stock cover")
def t_cover(t, R):
    h, s = R("cover"), R("cover_stock")
    t.clean(h, s)
    same = dict(mode=1, desired=42.0, critical=48.0, delay=0, inner=0)
    cover_is(t, h, "typed", lowest=0.6, speed=0.6, **same)
    for tag in ("A", "AFTER_TOOL_CHANGE"):
        cover_is(t, h, tag, lowest=0.3, speed=0.3, **same)
        cover_is(t, s, tag, lowest=0.6, speed=0.6, **same)
    warm, hot = cover_of(h.mark("M")), cover_of(h.mark("B"))
    t.need(0.3 < warm["speed"] <= cover_of(s.mark("M"))["speed"] and warm["lowest"] == 0.3,
           "at 45 degrees the fan runs at %s, stock at %s" % (warm, cover_of(s.mark("M"))))
    cover_is(t, h, "B", speed=1.0, lowest=0.3, **same)
    cover_is(t, s, "B", speed=1.0, **same)
    cover_is(t, h, "C", speed=0.3, lowest=0.3, **same)
    t.need("Top cover fan: 30 % at least, where the print asked for 60 %." in typed_output(h, "HUSH_STATUS"),
           "HUSH_STATUS said: %r" % typed_output(h, "HUSH_STATUS")[-300:])
    cover_is(t, h, "D", speed=0.6, lowest=0.6, **same)
    for run in (h, s):
        cover_is(t, run, "after_print", mode=0, speed=0.0, lowest=0)
    own = [line for line in cover_lines(h) if line not in cover_lines(s)]
    t.need(len(own) == 2, "cover commands Hush issued: %s" % own)
    capped(t, h, s, "night", "A", "D", FIXTURE)
    over(t, h, s)
    t.note("the only cover commands Hush issued: %s" % "; ".join(own))
    t.note("chamber at 45 degrees: fan at %d %%, stock %d %%" % (warm["speed"] * 100, cover_of(s.mark("M"))["speed"] * 100))


@test("U2", "The top cover at silent: off while the chamber is cool, on by itself when it warms up",
      "HUSH typed before the print, the slicer's line for the cover in the start sequence: at the "
      "first layer the fan stops. The firmware switches it on again when the chamber passes the "
      "temperature the slicer asked for.", "cover_silent")
def t_cover_silent(t, R):
    h = R("cover_silent")
    t.clean(h)
    cover_is(t, h, "START", lowest=0.6, speed=0.6)
    cover_is(t, h, "LAYER_1", lowest=0, speed=0.0, desired=42.0, critical=48.0)
    t.need(cover_of(h.mark("A"))["speed"] > 0.05, "the fan is still off at 45 degrees: %s" % cover_of(h.mark("A")))
    cover_is(t, h, "B", lowest=0.6)
    t.note("at 45 degrees the firmware runs the fan at %d %%" % (cover_of(h.mark("A"))["speed"] * 100))


@test("U3", "Where Hush leaves the top cover alone",
      "A chamber that is already warmer than the slicer asked for keeps its fan until it has cooled "
      "down. The evening level never holds the fan. A cover that heats the chamber for ABS is not "
      "touched, and on a printer without a cover Hush issues no command for one.",
      "stock night cover_warm cover_abs")
def t_cover_alone(t, R):
    warm, abs_ = R("cover_warm"), R("cover_abs")
    t.clean(warm, abs_, R("night"))
    cover_is(t, warm, "A", lowest=0.6, speed=0.6)
    cover_is(t, warm, "B", lowest=0.3)
    cover_is(t, warm, "C", lowest=0.6)
    cover_is(t, warm, "D", lowest=0.6)
    for tag in ("typed", "A", "C", "D"):
        cover_is(t, abs_, tag, mode=3, inner=0.6, speed=0.0, desired=45.0)
    t.need(cover_lines(R("night")) == cover_lines(R("stock")), "cover commands without a cover: %s" % cover_lines(R("night")))


def light_is(t, run, **want):
    for tag, value in want.items():
        tag = tag.replace("_2", ":2")
        t.same(run.mark(tag)["light"], value, "%s: the chamber light at %s" % (run.name, tag))


def lamp_lines(run):
    return [r["text"] for r in run.of("cmd") if r["name"] == "SET_LED"]


@test("G1", "The chamber light through a night",
      "With light_off set the light goes off when quiet mode comes on at the first layer, stays off "
      "through a change of level and after the print, and is back at its old brightness when the "
      "night hours end. A second print whose start switched it on goes dark at its first layer too, "
      "and a light somebody then switches on stays on to the morning.", "light_night light_back")
def t_light_night(t, R):
    h = R("light_night")
    t.clean(h)
    light_is(t, h, typed=0.8, START=0.8, BEFORE_LAYER_1=0.8, A=0, B=0, B2=0, print_end=0, after_print=0)
    light_is(t, h, START_2=1, BEFORE_LAYER_1_2=1, A_2=0, B_2=0, C_2=0.5, D_2=0.5, print_end_2=0.5, morning=0.5)
    t.need(hush_of(h.mark("C"))["level"] == "silent" and hush_of(h.mark("D:2"))["level"] == "evening", "the levels did not change")
    h = R("light_back")
    t.clean(h)
    light_is(t, h, A=0, after_print=0, still=0, morning=0.8)


@test("G2", "The chamber light and a person",
      "HUSH_OFF and the end of a timer put the light back. The end of a print alone does not, and "
      "says so. A light that was touched, one that was off already, and one the printer itself "
      "switches off after a print are left as they are. Without the setting Hush never sends a "
      "light command.", "light_hand light_over light_touched light_dark light_printer light_default")
def t_light_hand(t, R):
    h, over_, touched, dark, printers, default = [R("light_" + name) for name in ("hand", "over", "touched", "dark", "printer", "default")]
    t.clean(h, over_, touched, dark, printers, default)
    light_is(t, h, START=0.8, A=0, AFTER_TOOL_CHANGE=0, B=0.8, C=0, D=0, D2=0.8, after_print=0.8)
    t.need("The camera sees nothing now" in h.said() and "The chamber light is off, so the camera sees nothing." in typed_output(h, "HUSH_STATUS"),
           "nothing says that the camera is blind")
    light_is(t, over_, A=0, print_end=0, after_print=0, typed_off=0.8)
    t.need("the chamber light stays off" in over_.said(), "nothing says that the light stays off")
    light_is(t, touched, A=0, B=1, B2=0, C=0, after_print=0)
    light_is(t, dark, A=0, D=0, after_print=0)
    light_is(t, printers, START=0.8, A=0, after_print=0, typed_off=0)
    light_is(t, default, A=0.8, D=0.8, after_print=0.8)
    for run, count in ((dark, 0), (default, 1)):
        t.need(len(lamp_lines(run)) == count, "%s: light commands: %s" % (run.name, lamp_lines(run)))


@test("X1", "hush_aux_fan.cfg: the auxiliary fan is held under the level's ceiling",
      "With the optional file installed, M106 P2 from the file is held at the night ceiling of "
      "50 %, the print switching the fan off is respected, the part cooling fan is never touched, "
      "and the end of the print leaves the fans as stock does.", "stock fan_night")
def t_fan(t, R):
    h, s = R("fan_night"), R("stock")
    t.clean(h, s)
    key = [k for k, v in aux(s.mark("B")).items() if v > 0.5]
    if not t.need(len(key) == 1, "could not tell which fan M106 P2 drives: %s" % aux(s.mark("B"))):
        return
    key, held_at = key[0], 0
    for gate in ("A", "AFTER_TOOL_CHANGE", "M", "B", "C", "D", "after_print"):
        hm, sm = h.mark(gate), s.mark(gate)
        t.same(aux(hm)[key], min(aux(sm)[key], 0.5), "auxiliary fan at %s" % gate)
        t.same(part_fan(hm), part_fan(sm), "part cooling fan at %s" % gate)
        t.need({k: v for k, v in aux(hm).items() if k != key} == {k: v for k, v in aux(sm).items() if k != key},
               "another fan differs at %s" % gate)
        held_at += aux(hm)[key] < aux(sm)[key] - 0.01
    t.need(held_at >= 3, "the fan was only held at %d snapshots" % held_at)
    fan_state = h.mark("B").get("_HUSH_AUX_FAN") or {}
    t.same(fan_state.get("asked"), 178 / 255.0, "the fan speed the print asked for, as recorded")
    asked = {r["text"].partition(" ")[2].strip() for r in h.of("cmd") if r["name"] in ("M106", "M107")}
    own = sorted({r["text"] for r in h.of("cmd") if r["name"] in ("M106.9", "M107.9")
                  and r["text"].partition(" ")[2].strip() not in asked})
    t.need(own and all(re.match(r"^M106\.9 P2 S[\d.]+$", text) and float(text.split("S")[1]) <= 127.6
                       for text in own), "fan commands Hush issued on its own: %s" % own)
    t.note("the only fan commands Hush issued itself: %s" % ", ".join(own))
    capped(t, h, s, "night", "A", "print_end", FIXTURE)
    over(t, h, s)
    t.note("fan %s: stock %.3f, with Hush night %.3f; part cooling fan equal at every snapshot (%.3f at B)"
           % (key, aux(s.mark("B"))[key], aux(h.mark("B"))[key], part_fan(h.mark("B"))))


@test("X2", "hush_aux_fan.cfg: a ceiling of 100 % changes nothing",
      "At the evening level the fan file never touches the fan.", "stock fan_evening")
def t_fan_evening(t, R):
    h, s = R("fan_evening"), R("stock")
    t.clean(h, s)
    for gate in GATES + ["after_print"]:
        t.need(h.mark(gate)["fans"] == s.mark(gate)["fans"], "fans differ at %s" % gate)
        t.need((h.mark(gate).get("_HUSH_AUX_FAN") or {}).get("held") == -1, "Hush holds the fan at %s" % gate)
    is_on(t, h, s, "D", "evening")


@test("X3", "hush_aux_fan.cfg: fan already running when HUSH is typed, and given back on HUSH_OFF",
      "Switching quiet mode on lowers an auxiliary fan that is already above the ceiling, and "
      "HUSH_OFF returns it to the speed the print asked for.", "stock fan_late")
def t_fan_late(t, R):
    h, s = R("fan_late"), R("stock")
    t.clean(h, s)
    key = [k for k, v in aux(s.mark("B")).items() if v > 0.5][0]
    t.same(aux(h.mark("B"))[key], 0.5, "auxiliary fan right after HUSH")
    t.same(aux(h.mark("C"))[key], aux(s.mark("C"))[key], "auxiliary fan right after HUSH_OFF")
    t.need(aux(s.mark("C"))[key] > 0.6, "the stock fan is not running at C")
    for gate in ("D", "after_print"):
        t.need(h.mark(gate)["fans"] == s.mark(gate)["fans"], "fans differ at %s" % gate)


@test("X4", "hush_aux_fan.cfg: fan lines typed at the console",
      "Only M106 P2 above the ceiling is changed. The part cooling fan, a P2 request under the "
      "ceiling and M107 P2 pass through, and HUSH_OFF does not switch a fan back on that the "
      "print switched off.", "fan_typed_stock fan_typed")
def t_fan_typed(t, R):
    h, s = R("fan_typed"), R("fan_typed_stock")
    t.clean(h, s)
    key = [k for k, v in aux(s.mark("f1")).items() if v > 0.9][0]
    seen = []
    for i, line in enumerate(FAN_LINES):
        hm, sm = h.mark("f%d" % i), s.mark("f%d" % i)
        t.same(aux(hm)[key], min(aux(sm)[key], 0.5), "auxiliary fan after '%s'" % line)
        t.same(part_fan(hm), part_fan(sm), "part cooling fan after '%s'" % line)
        seen.append("%s: %.3f (stock %.3f)" % (line, aux(hm)[key], aux(sm)[key]))
    t.same(aux(h.mark("B"))[key], aux(s.mark("B"))[key], "auxiliary fan after HUSH_OFF")
    t.same(part_fan(s.mark("f0")), 128 / 255.0, "the stock part fan after M106 S128")
    t.note("; ".join(seen))


# ---- real sliced files ------------------------------------------------------------------------

# Start-block lines that are kept: they set modes and limits and need no hardware. Everything
# else before the first layer (heating, homing, probing, cleaning, purge) is blanked, because
# batch mode has no heaters, endstops or probe. So these tests do not cover a real start sequence.
START_KEEP = re.compile(r"^\s*(M82|M83|G90|G91|G92|M204|M220|M221|EXCLUDE_OBJECT_DEFINE"
                        r"|SET_VELOCITY_LIMIT|SET_PRINT_STATS_INFO)\b", re.I)
# Records kept in memory for these runs: a real file gives over a hundred thousand moves.
CORPUS_KINDS = {"move", "mark", "error", "problem", "raised", "done", "boot", "registry", "skip",
                "print_end"}


def prepare_sliced(src, dst):
    """A sliced file made runnable in batch mode, line numbers kept. Returns the tools it uses."""
    with open(src, errors="replace") as f:
        lines = f.read().splitlines()
    layers = [i for i, line in enumerate(lines) if line.startswith(";LAYER_CHANGE")]
    if len(layers) < 4:
        return None
    tool, blanked = "0", []
    for i in range(layers[0]):
        m = re.match(r"^\s*T(\d+)\b", lines[i])
        if m:
            tool = m.group(1)
        if lines[i].strip() and not lines[i].startswith(";") and not START_KEEP.match(lines[i]):
            lines[i] = ""
            blanked.append(i)
    lines[blanked[0]] = "G28"
    lines[blanked[-1]] = "T" + tool
    # The gates take the place of comment lines, at the start of layer 2, past the middle and at
    # the last layer.
    for name, at in (("G1", layers[1]), ("G2", layers[int(len(layers) * 0.55)]), ("G3", layers[-1])):
        lines[at] = "HUSH_TEST_GATE NAME=" + name
    tools = sorted({int(m.group(1)) for line in lines for m in [re.match(r"^T(\d+)\s*(;.*)?$", line)] if m})
    with open(dst, "w") as f:
        f.write(re.sub(r"[^\x00-\x7f]", "_", "\n".join(lines)) + "\n")
    return tools, len(lines), len(layers)


def sliced_runs(path, tools, level, jinja):
    name = os.path.basename(path)
    short = name.split("-")[0]
    prelude = ["SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER=%d VENDOR=Generic FILAMENT_TYPE=PLA "
               "FILAMENT_SUBTYPE=Basic SOFT=0" % tool for tool in tools]
    prelude.append("SET_PRINT_USED_EXTRUDERS EXTRUDERS=" + ",".join(str(tool) for tool in tools))
    gates = ["G1", "G2", "G3"]
    on = ["HUSH LEVEL=" + level]
    specs = {
        "stock": ("stock", play(gates=gates, name=name, prelude=prelude), True),
        "stock2": ("stock", play(gates=gates, name=name, prelude=prelude), True),
        "off": ("hush", play(gates=gates, name=name, prelude=prelude), True),
        "on": ("hush", play({"G1": on}, gates=gates, name=name, prelude=prelude), False),
        "on_off": ("hush", play({"G1": on, "G2": ["HUSH_OFF"]}, gates=gates, name=name,
                                prelude=prelude), False),
    }
    return {key: Run("%s.%s" % (short, key), variant, script, [path], jinja=jinja, timeout=1500,
                     digest=digest, kinds=CORPUS_KINDS)
            for key, (variant, script, digest) in specs.items()}


def sliced_checks(runs, path, level):
    """The three checks for one real file. Returns [(id suffix, title, proves, Check)]."""
    s, off, on, on_off = runs["stock"], runs["off"], runs["on"], runs["on_off"]

    def check_off(t):
        t.clean(s, off, runs["stock2"])
        n, marks = identical_runs(t, off, s, "installed but off")
        t.note("%d planned moves and %d snapshots identical to stock" % (n, marks))
        mcu_compare(t, off, s, "installed but off")
        mcu_compare(t, runs["stock2"], s, "control, stock against stock")

    def check_on(t):
        t.clean(s, on)
        identical_moves(t, on.moves(None, "G1"), s.moves(None, "G1"), "before HUSH was typed")
        is_on(t, on, s, "G1", level)
        for gate in ("G2", "G3"):
            is_on(t, on, s, gate, level, corner=False, asked=False)
        capped(t, on, s, level, "G1", "print_end", path)
        routine = [m for m in on.moves("G1", "print_end") if kind_of(m) == "SM_PRINT_PREEXTRUDE_FILAMENT"]
        if routine:
            last = max(m["seq"] for m in routine)
            later = [m for m in on.moves("G1", "print_end")
                     if m["seq"] > last and m["top"] in SLICED and m["kin"]]
            t.need(later and max(m["accel"] for m in later) <= LEVELS[level][1] + 1e-6,
                   "a sliced move after the pre-extrude routine is above the ceiling")
            t.note("the firmware's pre-extrude routine ran in the middle of this print; the %d sliced "
                   "moves after it reach at most %g mm/s2" % (len(later), max(m["accel"] for m in later)))
        over(t, on, s)

    def check_on_off(t):
        t.clean(s, on_off)
        is_on(t, on_off, s, "G1", level)
        is_stock(t, on_off, s, "G2", "off")
        capped(t, on_off, s, level, "G1", "G2", path, what="between HUSH and HUSH_OFF")
        n = identical_moves(t, on_off.moves("G2"), s.moves("G2"), "after HUSH_OFF")
        t.need(n > 1000, "only %d moves after HUSH_OFF" % n)
        over(t, on_off, s)
        t.note("after HUSH_OFF past the middle of the print: %s; all %d later moves identical to stock"
               % (show(lim(on_off.mark("G2"))), n))

    return [
        ("off", "installed, quiet mode off",
         "On a real sliced file, every planned move and every step command is identical to the "
         "firmware without hush.cfg.", run_check(check_off)),
        ("on", "HUSH LEVEL=%s typed at the start of layer 2" % level,
         "On a real sliced file, every later move the file asks for is planned at or under the "
         "ceilings, no move has a higher acceleration than stock, the path is unchanged, the "
         "firmware's purge and cut-off strokes are untouched, and the print ends on stock limits.",
         run_check(check_on)),
        ("on_off", "HUSH LEVEL=%s at layer 2, HUSH_OFF past the middle" % level,
         "On a real sliced file, HUSH_OFF returns the rest of the print, move for move, to what "
         "it is without Hush.", run_check(check_on_off)),
    ]


# ---- timing -----------------------------------------------------------------------------------

def bench(derived, jinja):
    """Not a pass/fail test. How long a wrapped line takes in this container, one run at a time."""
    path = os.path.join(derived, "bench.gcode")
    gates = ["ON", "MID", "END"]
    prelude = PRELUDE[:1] + ["SET_PRINT_USED_EXTRUDERS EXTRUDERS=0"]
    result = {}
    for key, variant, at in (("stock", "stock", {}), ("off", "hush", {}),
                             ("on", "hush", {"ON": ["HUSH LEVEL=night"]})):
        run = Run("bench." + key, variant, play(at, gates=gates, name="bench.gcode", prelude=prelude),
                  [path], jinja=jinja, kinds={"mark", "done", "error", "problem", "raised"}).execute()
        if not run.clean():
            return None, "; ".join(run.why_not_clean())[:300]
        clock = {tag: run.mark(tag)["clock"] for tag in gates}
        result[key] = ((clock["MID"] - clock["ON"]) / BENCH_LINES * 1e6,
                       (clock["END"] - clock["MID"]) / BENCH_LINES * 1e6)
    return result, None


# ---- main -------------------------------------------------------------------------------------

JINJA_VERSIONS = {"new": "3.1.4", "old": "2.11.3"}


class Pick:
    def __init__(self, runs, jinja):
        self.runs, self.jinja, self.jinja_version = runs, jinja, JINJA_VERSIONS[jinja]

    def __call__(self, name):
        return self.runs[(name, self.jinja)]


def run_check(fn, *args):
    t = Check()
    try:
        fn(t, *args)
    except Exception:
        t.fails.append("the check itself broke: " + traceback.format_exc(limit=4).strip().replace("\n", " | "))
    return t


def wrap(text, indent):
    out, line = [], ""
    for word in text.split():
        if len(line) + len(word) + 1 > 100 - len(indent) and line:
            out.append(indent + line)
            line = word
        else:
            line = (line + " " + word).strip()
    return "\n".join(out + [indent + line])


def report(tid, title, proves, results):
    """results: [(label, Check)]."""
    failed = any(t.fails for _, t in results)
    print("%s  %s  %s" % ("FAIL" if failed else "PASS", tid, title))
    print(wrap("proves: " + proves, "        "))
    shown = None
    for label, t in results:
        for fail in t.fails:
            print(wrap("FAILED%s: %s" % (label, fail), "        "))
        if t.notes and t.notes != shown:
            for note in t.notes:
                print(wrap("%s%s" % (label.strip() + ": " if label else "", note), "        "))
            shown = t.notes
        elif t.notes:
            print("        %s: the same" % label.strip())
    sys.stdout.flush()
    return not failed


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--jobs", type=int, default=max(1, min(8, (os.cpu_count() or 2) - 1)))
    ap.add_argument("--only", default="", help="comma-separated test ids, e.g. N1,R1 (default: all)")
    ap.add_argument("--corpus", default="/corpus", help="folder of real sliced .gcode files")
    ap.add_argument("--jinja", default="new,old", help="which Jinja2 to run under: new, old or both")
    ap.add_argument("--no-bench", action="store_true")
    ap.add_argument("--commit", default=COMMIT, help="the firmware commit the image was built from (default: 2.2.0)")
    args = ap.parse_args()
    globals()["COMMIT"] = args.commit

    os.makedirs("/home/lava/printer_data/klippy", exist_ok=True)  # the firmware hard-codes it
    shutil.copy(os.path.join(HERE, "hush_harness.py"), os.path.join(KLIPPER, "klippy", "extras"))
    shutil.rmtree(WORK, ignore_errors=True)
    derived = os.path.join(WORK, "derived")
    write_derived_files(derived)
    jinjas = [j for j in ("new", "old") if j in args.jinja.split(",")]
    only = {x.strip().upper() for x in args.only.split(",") if x.strip()}
    selected = [x for x in TESTS if not only or x[0] in only]
    if not os.path.exists(os.path.join(KLIPPER, "klippy", "extras", "phase_stepping.py")):
        absent = [x for x in selected if any(name.startswith("vibration_") for name in x[3])]
        selected = [x for x in selected if x not in absent]
        for x in absent:
            print("%s is left out: this firmware has no Motor Vibration Compensation.\n" % x[0])
    started = time.time()
    with open(os.path.join(KLIPPER, "COMMIT")) as f:
        commit = f.read().strip()
    print("Hush firmware tests: hush.cfg against Snapmaker's u1-klipper at %s" % commit)
    print("Klipper batch mode on the shipped lava/printer.cfg and lava/fluidd.cfg. No printer is "
          "involved:\nthese results show what the firmware's planner decides, not what a machine does.\n")

    # -- the fixture scenarios, under each Jinja2
    specs = fixture_runs(derived)
    wanted = sorted({name for x in selected for name in x[3]})
    runs = [Run(name, jinja=jinja, **specs[name]) for jinja in jinjas for name in wanted]
    done = run_all(runs, args.jobs)
    print("%d firmware runs of the fixture file in %.0f s (%s)\n" % (
        len(runs), time.time() - started, ", ".join("Jinja2 " + JINJA_VERSIONS[j] for j in jinjas)))
    passed, failed = [], []
    for tid, title, proves, needs, fn in selected:
        results = [(" [Jinja2 %s]" % JINJA_VERSIONS[j], run_check(fn, Pick(done, j))) for j in jinjas]
        (passed if report(tid, title, proves, results) else failed).append(tid)
    del done, runs

    # -- real sliced files
    files = sorted(glob.glob(os.path.join(args.corpus, "*.gcode"))) if not only or "F" in only else []
    skipped = []
    if not files and (not only or "F" in only):
        skipped.append("F")
        print("SKIP  F   Real sliced files\n        no .gcode files in %s. Mount a folder of U1 files there "
              "to run these." % args.corpus)
    prepared = os.path.join(WORK, "sliced")
    os.makedirs(prepared, exist_ok=True)
    levels = ["night", "silent", "evening"]
    smallest = min(files, key=os.path.getsize) if files else None
    for index, src in enumerate(files):
        dst = os.path.join(prepared, os.path.basename(src))
        info = prepare_sliced(src, dst)
        tid = "F%d" % (index + 1)
        if info is None:
            skipped.append(tid)
            print("SKIP  %s  %s: no layer markers" % (tid, os.path.basename(src)))
            continue
        tools, n_lines, n_layers = info
        level = levels[index % len(levels)]
        # the smallest file also runs under the firmware's pinned Jinja2
        both = "old" in jinjas and src == smallest
        t0 = time.time()
        sets = {j: sliced_runs(dst, tools, level, j) for j in (jinjas if both else jinjas[:1])}
        run_all([r for group in sets.values() for r in group.values()], args.jobs)
        checks = {j: sliced_checks(group, dst, level) for j, group in sets.items()}
        first = checks[next(iter(checks))]
        print("      %s: %d lines, %d layers, tools %s; %d moves; %d firmware runs in %.0f s" % (
            os.path.basename(src), n_lines, n_layers, tools,
            len(sets[next(iter(sets))]["stock"].of("move")), sum(len(g) for g in sets.values()),
            time.time() - t0))
        for position, (suffix, title, proves, _) in enumerate(first):
            results = [(" [Jinja2 %s]" % JINJA_VERSIONS[j], checks[j][position][3]) for j in checks]
            full = "%s.%s" % (tid, suffix)
            (passed if report(full, "%s: %s" % (os.path.basename(src), title), proves, results)
             else failed).append(full)
        for group in sets.values():
            for r in group.values():
                r.records = []
                shutil.rmtree(r.dir, ignore_errors=True)

    # -- timing, for information
    if not args.no_bench and (not only or "V" in only):
        result, problem = bench(derived, jinjas[-1])
        print("INFO  V1  What a wrapped line costs")
        if result is None:
            print("        the timing run did not finish: %s" % problem)
        else:
            print(wrap("%d SET_VELOCITY_LIMIT lines and %d M204 lines in a row, no moves, one run at a "
                       "time, Jinja2 %s, in this container on this computer. Microseconds per line, "
                       "harness overhead included in all three:" % (
                           BENCH_LINES, BENCH_LINES, JINJA_VERSIONS[jinjas[-1]]), "        "))
            for key, label in (("stock", "stock firmware"), ("off", "hush.cfg installed, off"),
                               ("on", "hush.cfg, night on")):
                print("        %-26s SET_VELOCITY_LIMIT %6.0f   M204 %6.0f" % ((label,) + result[key]))
            print(wrap("A U1's processor is slower than this one by a factor this test cannot know. "
                       "Nothing here was measured on a printer.", "        "))

    print("\n%d passed, %d failed%s, in %.0f s" % (
        len(passed), len(failed), ", %d skipped (%s)" % (len(skipped), ", ".join(skipped)) if skipped else "",
        time.time() - started))
    if failed:
        print("failed: " + ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--digest":
        digest_main(sys.argv[2])
        sys.exit(0)
    try:
        code = main()
    except Exception:
        traceback.print_exc()
        code = 2
    sys.exit(code)
