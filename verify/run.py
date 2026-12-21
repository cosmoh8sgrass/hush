#!/usr/bin/env python3
"""Run one sliced U1 G-code file through Snapmaker's firmware code in Klipper batch mode.

Writes into --out:
  accept.json    did the firmware accept every line; what was not run
  timeline.json  per-layer and per-tool-change time from the firmware's own motion planner
  detail.json    everything else that was measured (limits in force, dock moves, pre-extrude calls)
  passive.json   with --prove-passive: the same run without the tracer, compared
  input.gcode, klippy.log, trace.jsonl, batch.json, cfg/   the raw material

Exit code: 0 accepted, 2 the firmware rejected the file, 3 the harness itself failed,
4 the tracer changed the run (--prove-passive).

The way batch mode is driven (pinned commit, dictionaries from lava/*_config, hardware-bound
config sections commented out, file fed with -i) follows u1-dryrun
(https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0).
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import prep_cfg, prep_gcode, results  # noqa: E402

KLIPPER = os.environ.get("U1_KLIPPER", "/opt/klipper")
DICTS = os.environ.get("U1_DICTS", "/opt/dicts")
# The main board is an AT32F403A and each toolhead board an AT32F415 (lava/*_config).
MAIN_DICT, TOOL_DICT = "at32f403a_config.dict", "at32f415_config.dict"
ADDED_FILES = {"klippy/extras/hush_batch.py", "klippy/extras/hush_tracer.py", "klippy/chelper/c_helper.so"}


def firmware_commit():
    with open(os.path.join(KLIPPER, "COMMIT")) as f:
        return f.read().strip()


def check_firmware_tree():
    """Compare every firmware file with the git blob id recorded when the commit was checked out.

    Returns (files checked, list of problems). The harness adds files; it must not edit any.
    """
    expected = {}
    with open(os.path.join(KLIPPER, "TREE")) as f:
        for row in f:
            meta, path = row.rstrip("\n").split("\t", 1)
            expected[path] = meta.split()[2]
    problems = []
    for path, blob in expected.items():
        full = os.path.join(KLIPPER, path)
        if os.path.islink(full):
            data = os.readlink(full).encode()
        else:
            try:
                with open(full, "rb") as f:
                    data = f.read()
            except OSError:
                problems.append("missing: " + path)
                continue
        if hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest() != blob:
            problems.append("modified: " + path)
    for folder in ("klippy", "lava"):
        for root, _, names in os.walk(os.path.join(KLIPPER, folder)):
            if "__pycache__" in root:
                continue
            for name in names:
                path = os.path.relpath(os.path.join(root, name), KLIPPER).replace(os.sep, "/")
                if path not in expected and path not in ADDED_FILES:
                    problems.append("unexpected: " + path)
    return len(expected), problems


STEP_COMMANDS = ("queue_step ", "set_next_step_dir ", "reset_step_clock ")
# TMC driver register traffic. klippy sends it from wall-clock timers, so where it lands
# between the step commands changes from run to run of the same file. It carries no motion.
DRIVER_POLLING = ("spi_send ", "tmcuart_send ")


def digest_mcu_output(path, dictionary):
    """Decode one board's batch output with the firmware's own message parser and hash it.

    The raw file cannot be compared between runs: commands are packed into 64-byte blocks and
    the packing depends on timing. The decoded commands can. Step commands are hashed in file
    order. The rest are hashed sorted: each carries its own clock, but commands from different
    queues (a fan pin and a heater pin, say) reach the file in wall-clock order. Even sorted
    they are not a proof of anything: the power-supply fan is switched from a wall-clock timer.
    """
    sys.path.insert(0, os.path.join(KLIPPER, "klippy"))
    import msgproto
    parser = msgproto.MessageParser()
    with open(dictionary, "rb") as f:
        parser.process_identify(f.read(), decompress=False)
    steps, other = hashlib.sha256(), []
    counts = {"steps": 0, "driverPolling": 0}
    with open(path, "rb") as f:
        data = f.read()
    position = 0
    while position < len(data):
        # One block at a time: a five-hour print leaves 50 MB here, and handing the parser the
        # whole remainder for each 64-byte block made decoding take hours.
        block = bytearray(data[position:position + msgproto.MESSAGE_MAX])
        length = parser.check_packet(block)
        if length == 0:
            break
        if length < 0:
            position += -length
            continue
        for message in parser.dump(block[:length])[1:]:
            if message.startswith(STEP_COMMANDS):
                steps.update(message.encode() + b"\n")
                counts["steps"] += 1
            elif message.startswith(DRIVER_POLLING):
                counts["driverPolling"] += 1
            else:
                other.append(message)
        position += length
    other_sha = hashlib.sha256("\n".join(sorted(other)).encode()).hexdigest()
    return {"bytes": os.path.getsize(path), "stepCommands": counts["steps"],
            "stepSha256": steps.hexdigest(), "otherCommands": len(other),
            "otherSha256": other_sha, "driverPollingCommands": counts["driverPolling"]}


def run_klippy(gcode_path, work, traced, timeout, all_moves=False, digest=False):
    """One batch-mode run. Returns what it left behind. The MCU output is deleted, after
    decoding it if digest is set: decoding takes several times longer than the run itself."""
    cfg = os.path.join(work, "cfg")
    sections = ("hush_batch", "hush_tracer") if traced else ("hush_batch",)
    removed = prep_cfg.build(os.path.join(KLIPPER, "lava"), cfg, sections)
    # klippy has to write its MCU output somewhere; it is only ever needed for its hash.
    scratch = tempfile.mkdtemp(prefix="hush-mcu-")
    mcu_out = os.path.join(scratch, "mcu.out")
    log_path = os.path.join(work, "klippy.log")
    env = dict(os.environ,
               HUSH_TRACE=os.path.join(work, "trace.jsonl"),
               HUSH_BATCH_REPORT=os.path.join(work, "batch.json"),
               HUSH_TRACE_MOVES="1" if all_moves else "")
    cmd = [sys.executable, os.path.join(KLIPPER, "klippy/klippy.py"), os.path.join(cfg, "printer.cfg"),
           "-i", gcode_path, "-o", mcu_out, "-l", log_path, "-d", os.path.join(DICTS, MAIN_DICT)]
    for i in range(4):
        cmd += ["-d", "e%d=%s" % (i, os.path.join(DICTS, TOOL_DICT))]
    started = time.monotonic()
    proc = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    timed_out = False
    try:
        _, stderr = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        proc.kill()
        _, stderr = proc.communicate()
    wall = round(time.monotonic() - started, 1)
    outputs = {}
    for name in sorted(os.listdir(scratch)) if digest else ():
        board = name.partition("-")[2] or "mcu"
        dictionary = os.path.join(DICTS, MAIN_DICT if board == "mcu" else TOOL_DICT)
        outputs[board] = digest_mcu_output(os.path.join(scratch, name), dictionary)
    shutil.rmtree(scratch, ignore_errors=True)
    if stderr and stderr.strip():
        with open(os.path.join(work, "klippy.stderr"), "wb") as f:
            f.write(stderr)
    batch = {}
    try:
        with open(os.path.join(work, "batch.json")) as f:
            batch = json.load(f)
    except (OSError, ValueError):
        pass
    return {"rc": proc.returncode, "timedOut": timed_out, "timeout": timeout,
            "wallSeconds": wall, "removedSections": removed,
            "mcuOutput": outputs, "batch": batch, "log": results.read_log(log_path)}


def write_json(path, data):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("gcode", help=".gcode, .gcode.gz or a sliced .3mf")
    ap.add_argument("--out", default="hush-verify-out", help="output folder")
    ap.add_argument("--plate", type=int, help="which plate of a .3mf with several (default: the first)")
    ap.add_argument("--name", help="file name to put in the results (default: the input's base name)")
    ap.add_argument("--prove-passive", action="store_true",
                    help="run the file a second time without the tracer and require the same end "
                         "print time and the same step commands for every board")
    ap.add_argument("--moves", action="store_true",
                    help="record every planned move in trace.jsonl, not only the firmware's own")
    ap.add_argument("--timeout", type=int, default=0,
                    help="seconds klippy may take (default: 900, or 1 s per 2000 lines if larger)")
    args = ap.parse_args()

    try:
        text = prep_gcode.read_gcode(args.gcode, args.plate)
    except (OSError, ValueError) as e:
        print("hush-verify: cannot read %s: %s" % (args.gcode, e), file=sys.stderr)
        return 3
    checked, tree_problems = check_firmware_tree()
    if tree_problems:
        print("hush-verify: the firmware tree is not the pinned commit:\n  " + "\n  ".join(tree_problems[:20]),
              file=sys.stderr)
        return 3

    out = os.path.abspath(args.out)
    os.makedirs(out, exist_ok=True)
    for stale in ("accept.json", "timeline.json", "detail.json", "passive.json", "trace.jsonl",
                  "batch.json", "klippy.log", "klippy.stderr"):
        if os.path.exists(os.path.join(out, stale)):
            os.remove(os.path.join(out, stale))
    shutil.rmtree(os.path.join(out, "cfg"), ignore_errors=True)

    lines = prep_gcode.split_lines(text)
    timeout = args.timeout or max(900, len(lines) // 2000)
    prepared, line_map, facts = prep_gcode.prepare(text, settle_seconds=timeout + 60)
    gcode_path = os.path.join(out, "input.gcode")
    with open(gcode_path, "w", encoding="ascii", newline="\n") as f:
        f.write(prepared)
    label = args.name or os.path.basename(args.gcode)
    commit = firmware_commit()

    run = run_klippy(gcode_path, out, traced=True, timeout=timeout, all_moves=args.moves,
                     digest=args.prove_passive)
    run.update(firmware=commit, file=label)
    trace = results.load_trace(os.path.join(out, "trace.jsonl"))
    accept, timeline, detail = results.build(lines, line_map, facts, trace, run["batch"], run["log"], run)
    detail.update({
        "firmwareTree": {"filesChecked": checked, "modified": 0, "added": sorted(ADDED_FILES)},
        "klippy": {"exitCode": run["rc"], "timedOut": run["timedOut"], "wallSeconds": run["wallSeconds"]},
        "endPrintTime": run["batch"].get("end_print_time"),
    })
    write_json(os.path.join(out, "accept.json"), accept)
    write_json(os.path.join(out, "timeline.json"), timeline)
    write_json(os.path.join(out, "detail.json"), detail)

    passive_ok = True
    if args.prove_passive:
        bare_dir = tempfile.mkdtemp(prefix="hush-bare-")
        bare = run_klippy(gcode_path, bare_dir, traced=False, timeout=timeout, digest=True)
        shutil.copy(os.path.join(bare_dir, "klippy.log"), os.path.join(out, "klippy-untraced.log"))
        shutil.rmtree(bare_dir, ignore_errors=True)
        sides = {}
        for name, r in (("traced", run), ("untraced", bare)):
            sides[name] = {"endPrintTime": r["batch"].get("end_print_time"),
                           "klippyLogExitPrintTime": r["log"]["exitPrintTime"],
                           "plannerPrintTimeAtExit": r["batch"].get("print_time_at_exit"),
                           "exitCode": r["rc"], "mcuOutput": r["mcuOutput"]}
        # A rejected file never reaches the firmware's end-of-input message, so both of the
        # first two are absent there; the planner's clock when klippy gave up still has to match.
        same_time = (sides["traced"]["plannerPrintTimeAtExit"] is not None
                     and all(sides["traced"][key] == sides["untraced"][key]
                             for key in ("endPrintTime", "klippyLogExitPrintTime", "plannerPrintTimeAtExit")))
        def digests(r, count, sha):
            return {board: (o[count], o[sha]) for board, o in r["mcuOutput"].items()}

        same_steps = (bool(run["mcuOutput"])
                      and digests(run, "stepCommands", "stepSha256") == digests(bare, "stepCommands", "stepSha256"))
        same_other = digests(run, "otherCommands", "otherSha256") == digests(bare, "otherCommands", "otherSha256")
        passive_ok = same_time and same_steps
        write_json(os.path.join(out, "passive.json"), {
            "file": label, "firmware": commit, "identical": passive_ok,
            "sameEndPrintTime": same_time, "sameStepCommands": same_steps,
            "sameOtherCommands": same_other,
            "what": "The same input run with [hush_tracer] loaded and without it. endPrintTime is "
                    "the value klippy reports when the input ends, plannerPrintTimeAtExit the "
                    "planner's clock when klippy exits. Step commands are every queue_step, "
                    "set_next_step_dir and reset_step_clock klippy would send to the five boards, "
                    "decoded with the firmware's own parser and hashed in order: every step pulse "
                    "of X, Y, Z and the extruders. 'identical' requires the times and the step "
                    "commands to match. Other commands (fan and heater PWM, pin setup) are hashed "
                    "as a sorted list, because their order in the file follows the wall clock, and "
                    "reported separately as sameOtherCommands. That value can be false with a "
                    "passive tracer: the power-supply fan ([heater_fan power_fan]) is switched "
                    "from a wall-clock timer, and the clock on its command differs between two "
                    "runs of the same file without the tracer too. TMC driver polling is sent from "
                    "wall-clock timers; it is counted, not compared.",
            **sides,
        })

    total = timeline["total"]
    print("%s  firmware %s  %s  layers %d  tool changes %d  total %.1f s  (klippy %s s)" % (
        label, commit[:7], "ACCEPTED" if accept["ok"] else "REJECTED",
        len(timeline["layers"]), len(timeline["toolChanges"]), total, run["wallSeconds"]))
    for e in accept["errors"][:10]:
        print("  line %d: %s" % (e["line"], e["message"]))
    if args.prove_passive:
        print("  tracer passive: %s (end print time %s, untraced %s)" % (
            "yes, identical" if passive_ok else "NO, the runs differ",
            run["batch"].get("end_print_time"), sides["untraced"]["endPrintTime"]))
    if not accept["ok"]:
        return 3 if run["timedOut"] or not trace else 2
    return 0 if passive_ok else 4


if __name__ == "__main__":
    sys.exit(main())
