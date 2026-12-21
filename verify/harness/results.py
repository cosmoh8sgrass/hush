"""Turn one firmware run (trace, batch report, klippy.log) into accept.json and timeline.json."""
import json
import re

Z_COMMENT = re.compile(r"^;\s*Z:\s*(-?\d*\.?\d+)")
EXIT_LINE = re.compile(r"Exiting \(print time ([0-9.]+)s\)")
SHUTDOWN_LINE = re.compile(r"Transition to shutdown state: (.*)")
TRACEBACK = "Traceback (most recent call last)"

LIMIT_KEYS = ("max_velocity", "max_accel", "max_accel_to_decel", "square_corner_velocity",
              "max_z_velocity", "max_z_accel")

# Seconds are written with this many decimals: 0.1 ms, far below anything a comparison needs
# and still exact enough that layer durations add up to the total.
DECIMALS = 4


def load_trace(path):
    records = []
    try:
        with open(path, encoding="utf-8") as f:
            for raw in f:
                raw = raw.strip()
                if raw:
                    try:
                        records.append(json.loads(raw))
                    except ValueError:
                        # klippy was killed mid-write; the lines before it are still good
                        break
    except FileNotFoundError:
        pass
    return records


def read_log(path):
    """What klippy's own log says about how the run ended."""
    found = {"exitPrintTime": None, "shutdown": None, "tracebacks": 0}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                m = EXIT_LINE.search(line)
                if m:
                    found["exitPrintTime"] = float(m.group(1))
                m = SHUTDOWN_LINE.search(line)
                if m and found["shutdown"] is None:
                    found["shutdown"] = m.group(1).strip()
                if TRACEBACK in line:
                    found["tracebacks"] += 1
    except FileNotFoundError:
        pass
    return found


def layer_z(lines, layer_line):
    """Z of a layer from the ;Z: comment the slicer writes right after ;LAYER_CHANGE."""
    for line in lines[layer_line:layer_line + 6]:
        m = Z_COMMENT.match(line)
        if m:
            return float(m.group(1))
    return None


def tool_index(extruder_name):
    return int(extruder_name[len("extruder"):] or 0)


def build(lines, line_map, facts, trace, batch, log, run):
    """lines: the original file. run: dict with firmware, file, rc, timedOut, removedSections."""
    def orig(n):
        return line_map[n - 1] if 0 < n <= len(line_map) else 0

    marks = {r["id"]: r["t"] for r in trace if r["k"] == "mark"}

    def at(mark):
        return marks.get(mark)

    layer_events = [r for r in trace if r["k"] == "layer" and at(r["m"]) is not None]
    tool_events = [r for r in trace if r["k"] == "tool"]
    block_events = [r for r in trace if r["k"] == "block"]
    end_event = next((r for r in trace if r["k"] == "end"), None)
    closed = next((r for r in trace if r["k"] == "closed"), None)

    # ----- accept.json -----------------------------------------------------------------
    errors = [{"line": orig(r["n"]), "message": r["msg"]} for r in trace if r["k"] == "error"]
    for r in trace:
        if r["k"] == "unknown":
            errors.append({"line": orig(r["n"]),
                           "message": r["msg"] + " (the printer prints this notice and ignores the line)"})
    if run["timedOut"]:
        # The trace is written in blocks, so the last line in it is at or before the stuck one.
        reached = max((r["n"] for r in trace if "n" in r), default=0)
        errors.append({"line": orig(reached),
                       "message": "harness: klippy did not finish within %d s; a command after this "
                                  "line is waiting on hardware that batch mode does not have"
                                  % run["timeout"]})
    elif not errors:
        if log["shutdown"]:
            errors.append({"line": 0, "message": "klippy shut down: " + log["shutdown"]})
        elif run["rc"] != 0:
            errors.append({"line": 0, "message": "klippy exited with code %d; see klippy.log" % run["rc"]})
        elif end_event is None:
            errors.append({"line": 0, "message": "klippy ended without reaching the end of the file; see klippy.log"})
    errors.sort(key=lambda e: e["line"])

    skipped = []
    start = facts["startBlock"]
    if start:
        skipped.append({
            "kind": "start-block", "lines": start["lines"], "count": start["notRun"],
            "commands": start["notRunCommands"],
            "why": "homing, probing, nozzle cleaning, bed mesh and the purge line need sensors; "
                   "the harness homes instantly, runs the state-setting lines, tool selection and "
                   "pre-extrude of the block, and puts the nozzle where the block ends",
        })
    for entry in batch.get("skipped", []):
        skipped.append({"kind": "command", "command": entry["command"], "count": entry["count"],
                        "lines": [orig(n) for n in entry["lines"]],
                        "why": "needs " + entry["why"] + "; replaced by a no-op"})
    waits = batch.get("heating_waits") or {"count": 0, "lines": []}
    skipped.append({
        "kind": "heating-wait", "count": waits["count"], "lines": [orig(n) for n in waits["lines"]],
        "why": "klippy returns from every heating wait (M109, M190, also inside firmware macros) "
               "at once in batch mode: heating and cooling take zero time in every number "
               "reported here. count is how often the firmware asked to wait. The firmware's "
               "limit on how many nozzles heat at once (%s) is lifted, because a nozzle waiting "
               "for a slot would wait for a thermistor that does not exist."
               % batch.get("firmware_heating_slots"),
    })
    skipped.append({
        "kind": "sensors",
        "why": "there is no MCU: G28 declares the endstop position without moving, and the dock "
               "park sensors are answered by a mechanical model of the dock",
    })
    skipped.append({
        "kind": "config-sections", "sections": run["removedSections"],
        "why": "these sections of lava/printer.cfg open a device or a service and cannot load "
               "in batch mode; kinematics, limits, input shaper and macros are loaded as shipped",
    })
    if errors and closed and closed["n"] < len(line_map):
        skipped.append({"kind": "after-error", "lines": [orig(closed["n"]) or 1, facts["lines"]],
                        "why": "a print stops at its first error; nothing after it was run"})

    accept = {"ok": not errors, "firmware": run["firmware"], "errors": errors, "skipped": skipped}

    # ----- timeline.json ---------------------------------------------------------------
    timeline = {"source": "u1-klipper@" + run["firmware"][:7], "file": run["file"], "total": 0.0,
                "layers": [], "toolChanges": []}
    detail = {
        "file": run["file"], "firmware": run["firmware"],
        "firmwarePrintTimeAtExit": log["exitPrintTime"],
        "startBlock": start, "toolsUsed": facts["toolsUsed"],
        "settleSeconds": facts["settleSeconds"],
        "end": None, "limits": None, "namedMarks": [], "toolChanges": [], "preExtrudes": [],
        "startBlockToolSelections": [],
    }

    # One row per line of the file that changed a limit: the value in force from that line on.
    detail["limits"] = {
        "columns": ["line"] + list(LIMIT_KEYS),
        "rows": [[orig(r["n"])] + [r[key] for key in LIMIT_KEYS] for r in trace if r["k"] == "limits"],
    }

    if not layer_events:
        detail["namedMarks"] = [{"name": r["name"], "line": orig(r["n"]), "time": None,
                                 "printTime": at(r["m"]), "limits": limit_dict(r["limits"])}
                                for r in trace if r["k"] == "named" and at(r["m"]) is not None]
        return accept, timeline, detail

    t0 = at(layer_events[0]["m"])
    first_layer_n = layer_events[0]["n"]

    def rel(mark):
        t = at(mark)
        return None if t is None else t - t0

    # End of the last layer: where the end G-code hands over to the firmware's PRINT_END.
    print_end = next((b for b in block_events
                      if b["cmd"].upper().startswith("PRINT_END") and b["n"] > layer_events[-1]["n"]), None)
    if print_end and at(print_end["m0"]) is not None:
        end_time, end_marker, end_line = at(print_end["m0"]), "PRINT_END", orig(print_end["n"])
    elif end_event is not None:
        end_time, end_marker, end_line = end_event["t"], "end of file", facts["lines"]
    else:
        # The run stopped early: the last time the planner committed is all there is.
        end_time, end_marker, end_line = max(marks.values()), "run stopped", orig(closed["n"]) if closed else 0
    detail["end"] = {"marker": end_marker, "line": end_line, "printTime": end_time, "firstLayerPrintTime": t0}

    starts = [at(r["m"]) for r in layer_events] + [end_time]
    for i, r in enumerate(layer_events):
        timeline["layers"].append({
            "index": i, "z": layer_z(lines, orig(r["n"])),
            "start": round(starts[i] - t0, DECIMALS),
            "duration": round(max(0.0, starts[i + 1] - starts[i]), DECIMALS),
        })
    timeline["total"] = round(end_time - t0, DECIMALS)

    def layer_of(n):
        index = 0
        for i, r in enumerate(layer_events):
            if r["n"] <= n:
                index = i
        return index

    moves_by_line = {}
    for r in trace:
        if r["k"] == "move" and r["src"] == "firmware":
            moves_by_line.setdefault(r["n"], []).append(r)

    def moves_of(n):
        return [{"to": m["to"][:3], "requestedSpeed": m["req"], "cruiseSpeed": round(m["v"], 3),
                 "accel": m["a"], "distance": round(m["dist"], 3), "duration": round(m["dur"], 5)}
                for m in moves_by_line.get(n, [])]

    preextrudes = [b for b in block_events if b["cmd"].upper().startswith("SM_PRINT_PREEXTRUDE_FILAMENT")]
    current = None
    for i, r in enumerate(tool_events):
        previous, current = current, r["to"]
        if r["n"] < first_layer_n:
            detail["startBlockToolSelections"].append({"line": orig(r["n"]), "to": r["to"]})
            continue
        if r["from_extruder"] == r["to_extruder"] or at(r["m0"]) is None or at(r["m1"]) is None:
            continue
        next_tool_n = next((t["n"] for t in tool_events[i + 1:]), float("inf"))
        next_layer_n = next((l["n"] for l in layer_events if l["n"] > r["n"]), float("inf"))
        pre = next((b for b in preextrudes
                    if r["n"] < b["n"] < min(next_tool_n, next_layer_n) and at(b["m1"]) is not None), None)
        dock = at(r["m1"]) - at(r["m0"])
        end = at(pre["m1"]) if pre else at(r["m1"])
        change = {
            "layer": layer_of(r["n"]), "line": orig(r["n"]),
            "from": previous if previous is not None else tool_index(r["from_extruder"]),
            "to": r["to"],
            "start": round(rel(r["m0"]), DECIMALS),
            "duration": round(end - at(r["m0"]), DECIMALS),
            "dockMotion": round(dock, DECIMALS),
        }
        timeline["toolChanges"].append(change)
        detail["toolChanges"].append(dict(
            change,
            velocityCap=r["limits_before"][0],
            accelBefore=r["limits_before"][1], accelAfter=r["limits_after"][1],
            preExtrudeLine=orig(pre["n"]) if pre else None,
            preExtrudeDuration=round(at(pre["m1"]) - at(pre["m0"]), DECIMALS) if pre else None,
            preExtrudeRan=bool(pre and moves_by_line.get(pre["n"])),
            dockMoves=moves_of(r["n"]),
        ))

    for b in preextrudes:
        if at(b["m0"]) is None or at(b["m1"]) is None:
            continue
        detail["preExtrudes"].append({
            "line": orig(b["n"]), "command": b["cmd"],
            "inStartBlock": b["n"] < first_layer_n,
            "duration": round(at(b["m1"]) - at(b["m0"]), DECIMALS),
            "ran": bool(moves_by_line.get(b["n"])),
            "moveAccels": sorted({m["a"] for m in moves_by_line.get(b["n"], [])}),
            "before": limit_dict(b["limits_before"]), "after": limit_dict(b["limits_after"]),
        })

    detail["namedMarks"] = [{"name": r["name"], "line": orig(r["n"]),
                             "time": round(at(r["m"]) - t0, 6), "printTime": at(r["m"]),
                             "limits": limit_dict(r["limits"])}
                            for r in trace if r["k"] == "named" and at(r["m"]) is not None]
    return accept, timeline, detail


def limit_dict(values):
    return dict(zip(LIMIT_KEYS, values))
