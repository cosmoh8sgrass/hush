#!/usr/bin/env python3
"""Compare the firmware's timeline with the simulator's prediction for the same file.

    python3 verify/compare.py verify/out/<name>/timeline.json <simulator timeline.json>

Both files have the shape documented in verify/README.md. Prints a per-layer table, the
totals and the tool changes, writes compare.json, and exits:
  0  within the thresholds
  1  total error above --max-total-error-pct, or a layer above --max-layer-error-pct
  2  the two timelines cannot be compared (different layer count, unreadable file)

Plain Python 3, no dependencies.
"""
import argparse
import json
import os
import sys


def pct(error, reference):
    return None if not reference else 100.0 * error / reference


def fmt_pct(value):
    return "    n/a" if value is None else "%+6.2f%%" % value


def compare(firmware, simulator, max_total_pct=2.0, max_layer_pct=5.0, min_layer_seconds=5.0):
    fw_layers, sim_layers = firmware["layers"], simulator["layers"]
    result = {
        "firmware": {"source": firmware.get("source"), "file": firmware.get("file"), "total": firmware["total"]},
        "simulator": {"source": simulator.get("source"), "file": simulator.get("file"), "total": simulator["total"]},
        "thresholds": {"maxTotalErrorPct": max_total_pct, "maxLayerErrorPct": max_layer_pct,
                       "minLayerSeconds": min_layer_seconds},
        "comparable": len(fw_layers) == len(sim_layers) and len(fw_layers) > 0,
        "layers": [], "toolChanges": [], "failures": [],
    }
    if not result["comparable"]:
        result["failures"].append("layer count differs: firmware %d, simulator %d"
                                  % (len(fw_layers), len(sim_layers)))
        result["pass"] = False
        return result

    for fw, sim in zip(fw_layers, sim_layers):
        error = sim["duration"] - fw["duration"]
        error_pct = pct(error, fw["duration"])
        judged = fw["duration"] >= min_layer_seconds
        failed = judged and error_pct is not None and abs(error_pct) > max_layer_pct
        result["layers"].append({
            "index": fw["index"], "z": fw.get("z"), "firmware": fw["duration"], "simulator": sim["duration"],
            "error": round(error, 4), "errorPct": None if error_pct is None else round(error_pct, 3),
            "judged": judged, "pass": not failed,
        })
        if failed:
            result["failures"].append("layer %d: %+.2f%% (%.2f s vs %.2f s)"
                                      % (fw["index"], error_pct, sim["duration"], fw["duration"]))

    total_error = simulator["total"] - firmware["total"]
    total_pct = pct(total_error, firmware["total"])
    result["total"] = {"firmware": firmware["total"], "simulator": simulator["total"],
                       "error": round(total_error, 4),
                       "errorPct": None if total_pct is None else round(total_pct, 3)}
    if total_pct is None or abs(total_pct) > max_total_pct:
        result["failures"].append("total: %s (%.2f s vs %.2f s)"
                                  % (fmt_pct(total_pct).strip(), simulator["total"], firmware["total"]))

    # Tool changes are matched by the line of their T<n> command, so one side listing a
    # change the other left out shows up as unmatched instead of shifting every row.
    sim_by_line = {c["line"]: c for c in simulator.get("toolChanges", [])}
    seen = set()
    for fw in firmware.get("toolChanges", []):
        sim = sim_by_line.get(fw["line"])
        row = {"line": fw["line"], "layer": fw["layer"], "from": fw["from"], "to": fw["to"],
               "firmwareDock": fw["dockMotion"], "firmwareDuration": fw["duration"],
               "simulatorDock": None, "simulatorDuration": None, "dockError": None, "dockErrorPct": None,
               "durationError": None}
        if sim is not None:
            seen.add(fw["line"])
            dock_error = sim["dockMotion"] - fw["dockMotion"]
            dock_pct = pct(dock_error, fw["dockMotion"])
            row.update(simulatorDock=sim["dockMotion"], simulatorDuration=sim["duration"],
                       dockError=round(dock_error, 4),
                       dockErrorPct=None if dock_pct is None else round(dock_pct, 3),
                       durationError=round(sim["duration"] - fw["duration"], 4))
        result["toolChanges"].append(row)
    result["toolChangesOnlyInSimulator"] = [c for line, c in sorted(sim_by_line.items()) if line not in seen]
    matched = [r for r in result["toolChanges"] if r["simulatorDock"] is not None]
    result["dockTotal"] = {
        "matched": len(matched),
        "onlyInFirmware": len(result["toolChanges"]) - len(matched),
        "onlyInSimulator": len(result["toolChangesOnlyInSimulator"]),
        "firmware": round(sum(r["firmwareDock"] for r in matched), 4),
        "simulator": round(sum(r["simulatorDock"] for r in matched), 4),
    }
    result["pass"] = not result["failures"]
    return result


def print_report(result, out=sys.stdout):
    w = out.write
    w("firmware : %s  %s\n" % (result["firmware"]["source"], result["firmware"]["file"]))
    w("simulator: %s  %s\n" % (result["simulator"]["source"], result["simulator"]["file"]))
    if not result["comparable"]:
        w("CANNOT COMPARE: %s\n" % "; ".join(result["failures"]))
        return
    limits = result["thresholds"]
    w("\n%5s %8s %11s %11s %9s %8s\n" % ("layer", "z", "firmware s", "simulator s", "error s", "error"))
    for row in result["layers"]:
        note = "" if row["judged"] else "  (under %g s, not judged)" % limits["minLayerSeconds"]
        if not row["pass"]:
            note = "  FAIL"
        w("%5d %8s %11.2f %11.2f %+9.2f %8s%s\n" % (
            row["index"], "" if row["z"] is None else "%.3f" % row["z"], row["firmware"], row["simulator"],
            row["error"], fmt_pct(row["errorPct"]), note))
    total = result["total"]
    w("%5s %8s %11.2f %11.2f %+9.2f %8s\n" % ("total", "", total["firmware"], total["simulator"],
                                               total["error"], fmt_pct(total["errorPct"])))

    if result["toolChanges"] or result["toolChangesOnlyInSimulator"]:
        w("\ntool changes (dock motion = time inside the T<n> command)\n")
        w("%8s %5s %7s %11s %11s %9s %8s %13s\n" % ("line", "layer", "tools", "firmware s", "simulator s",
                                                    "error s", "error", "whole change"))
        for row in result["toolChanges"]:
            tools = "T%d>T%d" % (row["from"], row["to"])
            if row["simulatorDock"] is None:
                w("%8d %5d %7s %11.3f %11s\n" % (row["line"], row["layer"], tools, row["firmwareDock"],
                                                  "missing"))
                continue
            w("%8d %5d %7s %11.3f %11.3f %+9.3f %8s %+12.2fs\n" % (
                row["line"], row["layer"], tools, row["firmwareDock"], row["simulatorDock"],
                row["dockError"], fmt_pct(row["dockErrorPct"]), row["durationError"]))
        for extra in result["toolChangesOnlyInSimulator"]:
            w("%8d %5d %7s %11s %11.3f   only in the simulator\n" % (
                extra["line"], extra["layer"], "T%d>T%d" % (extra["from"], extra["to"]), "missing",
                extra["dockMotion"]))
        dock = result["dockTotal"]
        w("dock motion over %d matched changes: firmware %.2f s, simulator %.2f s\n"
          % (dock["matched"], dock["firmware"], dock["simulator"]))

    w("\n%s  (limits: total %g%%, layer %g%% for layers of %g s or more)\n" % (
        "PASS" if result["pass"] else "FAIL", limits["maxTotalErrorPct"], limits["maxLayerErrorPct"],
        limits["minLayerSeconds"]))
    for failure in result["failures"]:
        w("  " + failure + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("firmware", help="timeline.json written by the harness")
    ap.add_argument("simulator", help="timeline.json written by the simulator for the same file")
    ap.add_argument("--max-total-error-pct", type=float, default=2.0)
    ap.add_argument("--max-layer-error-pct", type=float, default=5.0)
    ap.add_argument("--min-layer-seconds", type=float, default=5.0,
                    help="layers the firmware finishes faster than this are shown but not judged")
    ap.add_argument("--out", help="where to write compare.json (default: next to the firmware timeline)")
    args = ap.parse_args(argv)
    try:
        with open(args.firmware, encoding="utf-8") as f:
            firmware = json.load(f)
        with open(args.simulator, encoding="utf-8") as f:
            simulator = json.load(f)
        result = compare(firmware, simulator, args.max_total_error_pct, args.max_layer_error_pct,
                         args.min_layer_seconds)
    except (OSError, ValueError, KeyError, TypeError) as e:
        print("compare: cannot read the timelines: %s: %s" % (type(e).__name__, e), file=sys.stderr)
        return 2
    out_path = args.out or os.path.join(os.path.dirname(os.path.abspath(args.firmware)), "compare.json")
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(result, f, indent=2)
        f.write("\n")
    print_report(result)
    if not result["comparable"]:
        return 2
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
