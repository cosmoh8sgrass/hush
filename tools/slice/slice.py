#!/usr/bin/env python3
"""Slice the jobs in jobs.json with Snapmaker Orca's command line.

Runs inside the u1-hush-slice image (see Dockerfile), with the repository mounted at /work.
The image holds only the slicer; this script is run from the mounted repository:

    docker run --rm -v "$PWD:/work" u1-hush-slice                 # every job
    docker run --rm -v "$PWD:/work" u1-hush-slice box-1t-pla      # named jobs
    docker run --rm -v "$PWD:/work" u1-hush-slice --list

For each job it flattens the presets, applies the job's setting overrides, moves the
models to the requested place on the plate, runs the slicer and copies the G-code
(and the sliced .gcode.3mf) to the output directory. A job with several plates gives
one .gcode.3mf that holds every plate's G-code.
"""
import argparse
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flatten_profiles import flatten_set  # noqa: E402

ORCA_ROOT = os.environ.get("ORCA_ROOT", "/opt/orca")
ORCA_VERSION = os.environ.get("ORCA_VERSION", "2.4.3")

# The clock the slicer sees. It writes the time of slicing into the G-code header and into the
# zip entries of the 3MF, so a fixed clock is what makes two runs give the same bytes.
FIXED_CLOCK = "2026-12-21 00:00:00"


def translate_stl(src, dst, dx, dy):
    """Copy a binary STL, shifted in X and Y.

    With --arrange 0 the slicer takes STL coordinates as plate coordinates, and the models are
    stored centred on the origin, which is a corner of the U1's plate.
    """
    with open(src, "rb") as f:
        data = f.read()
    (count,) = struct.unpack_from("<I", data, 80)
    if len(data) != 84 + 50 * count:
        raise SystemExit("%s is not a binary STL" % src)
    out = bytearray(data)
    for i in range(count):
        base = 84 + 50 * i + 12
        v = list(struct.unpack_from("<9f", data, base))
        for k in (0, 3, 6):
            v[k] += dx
            v[k + 1] += dy
        struct.pack_into("<9f", out, base, *v)
    with open(dst, "wb") as f:
        f.write(out)


def provide_printer_model(machine_preset):
    """Put the printer's model file where the command line looks for it.

    The 3MF's slice_info.config carries printer_model_id ("SM_U1" from the GUI). The command line
    reads it from profiles/BBL/machine_full/<printer_model>.json, a path left over from the
    slicer's ancestor that only exists for that vendor's printers, so without this the field is
    written empty. The file copied there is the vendor's own model file, unchanged.
    """
    with open(machine_preset, encoding="utf-8") as f:
        model = json.load(f).get("printer_model", "")
    profiles = os.path.join(ORCA_ROOT, "resources", "profiles")
    src = os.path.join(profiles, "Snapmaker", "machine", model + ".json")
    dst = os.path.join(profiles, "BBL", "machine_full", model + ".json")
    if model and os.path.exists(src) and not os.path.exists(dst):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(src, dst)


def write_assemble_list(plates, repo, work, cx, cy):
    """Describe a project with several plates in the slicer's own format.

    --load-assemble-list is the command line's way to say which object goes on which plate
    (keys from src/Snapmaker_Orca.hpp at tag v2.4.3, JSON_ASSEMPLE_*). A position is given per
    object and is relative to that object's plate.
    """
    listed = []
    for plate in plates:
        objects = [{"path": os.path.join(repo, "tools", "slice", obj["model"]), "count": 1,
                    "filaments": [obj.get("filament", 1)], "pos_x": [cx], "pos_y": [cy], "pos_z": [0.0]}
                   for obj in plate["objects"]]
        listed.append({"plate_name": plate.get("name", ""), "need_arrange": False, "objects": objects})
    path = os.path.join(work, "assemble_list.json")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"plates": listed}, f, indent=1)
        f.write("\n")
    return path


def apply_overrides(path, overrides):
    if not overrides:
        return
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    for key, value in overrides.items():
        old = data.get(key)
        # Per-toolhead and per-variant settings are lists; a single value in the job means "all of them".
        if isinstance(old, list) and not isinstance(value, list):
            value = [str(value)] * len(old)
        elif isinstance(value, list):
            value = [str(v) for v in value]
        else:
            value = str(value)
        data[key] = value
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")


def quiet_preset(repo, folder, level, process):
    """What a Hush preset sets, without the bookkeeping keys: the GUI's importer lays exactly this over
    the stock parent (`PresetBundle::import_json_presets`), and the command line cannot follow `inherits`.
    """
    path = os.path.join(repo, "presets", folder, level, "Hush %s %s.json" % (level.capitalize(), process))
    with open(path, encoding="utf-8") as f:
        preset = json.load(f)
    if preset["inherits"] != process:
        raise SystemExit("%s inherits %r" % (path, preset["inherits"]))
    return {k: v for k, v in preset.items() if k not in ("type", "name", "inherits", "from", "version", "print_settings_id")}


def merged(defaults, job):
    out = dict(defaults)
    out.update(job)
    # A job adds to the default overrides; it does not have to repeat them.
    overrides = {}
    for source in (defaults.get("overrides", {}), job.get("overrides", {})):
        for group, values in source.items():
            overrides.setdefault(group, {}).update(values)
    out["overrides"] = overrides
    return out


def run_job(job, repo, out_dir, keep_work, clock, verbose):
    name = job["name"]
    filaments = job["filaments"]
    if len(filaments) != job["toolheads"]:
        raise SystemExit("%s: %d filaments listed for %d toolheads" % (name, len(filaments), job["toolheads"]))
    work = tempfile.mkdtemp(prefix="hush-slice-%s-" % name)
    try:
        presets = flatten_set(os.path.join(ORCA_ROOT, "resources", "profiles", "Snapmaker"),
                              os.path.join(work, "presets"), job["machine"], job["process"], filaments,
                              ORCA_VERSION + ".0",
                              drop_wipe_tower_filament=job.get("drop_wipe_tower_filament", False))
        overrides = job.get("overrides", {})
        unknown = set(overrides) - {"machine", "process", "filament"}
        if unknown:
            raise SystemExit("%s: overrides must be grouped under machine/process/filament, got %s" % (name, unknown))
        apply_overrides(presets["machine"], overrides.get("machine"))
        provide_printer_model(presets["machine"])
        if job.get("quiet"):
            apply_overrides(presets["process"], quiet_preset(repo, job["presets"], job["quiet"], job["process"]))
        apply_overrides(presets["process"], overrides.get("process"))
        for path in presets["filaments"]:
            apply_overrides(path, overrides.get("filament"))

        cx, cy = job["center"]
        models_dir = os.path.join(work, "models")
        os.makedirs(models_dir)
        plates = job.get("plates")
        if plates and (job.get("objects") or job.get("assemble") or not job.get("export_3mf", True)):
            raise SystemExit("%s: a job with plates has no objects of its own, cannot be assembled, "
                             "and is exported as a .gcode.3mf" % name)
        models, ids = [], []
        for obj in job.get("objects", []):
            src = os.path.join(repo, "tools", "slice", obj["model"])
            dst = os.path.join(models_dir, os.path.basename(obj["model"]))
            translate_stl(src, dst, cx, cy)
            models.append(dst)
            ids.append(str(obj.get("filament", 1)))

        slicer_out = os.path.join(work, "out")
        os.makedirs(slicer_out)
        cmd = [os.path.join(ORCA_ROOT, "AppRun"), "--debug", "2",
               "--load-settings", "%s;%s" % (presets["machine"], presets["process"]),
               "--load-filaments", ";".join(presets["filaments"])]
        if plates:
            # --arrange counts as a transform, and the slicer refuses an assemble list together
            # with any transform ("should not be used with transforms", return -2).
            cmd += ["--load-assemble-list", write_assemble_list(plates, repo, work, cx, cy)]
        else:
            cmd += ["--arrange", "0", "--load-filament-ids", ",".join(ids)]
        if job.get("colours"):
            cmd += ["--filament-colour", ";".join(job["colours"])]
        if job.get("assemble"):
            # Loads the models as parts of one object, the way a multi-colour model sits in the
            # GUI. As separate objects, nested parts draw a "too close to others" warning.
            cmd.append("--assemble")
        # No action flag at all starts the GUI, so --slice is always present.
        cmd += ["--slice", "0", "--outputdir", slicer_out]
        if job.get("export_3mf", True):
            # The path is taken relative to --outputdir.
            cmd += ["--export-3mf", name + ".gcode.3mf"]
        cmd += job.get("extra_args", [])
        cmd += models
        if clock:
            cmd = ["faketime", "-f", clock] + cmd
        log_path = os.path.join(out_dir, name + ".log")
        started = time.time()
        with open(log_path, "w", encoding="utf-8", newline="\n") as log:
            log.write("$ " + " ".join(cmd) + "\n")
            log.flush()
            proc = subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, cwd=work,
                                  timeout=job.get("timeout", 1800))
        elapsed = time.time() - started

        result = {}
        result_path = os.path.join(slicer_out, "result.json")
        if os.path.exists(result_path):
            with open(result_path, encoding="utf-8") as f:
                result = json.load(f)
        gcode = os.path.join(slicer_out, "plate_1.gcode")
        threemf = os.path.join(slicer_out, name + ".gcode.3mf")
        status = {"name": name, "exit_code": proc.returncode, "seconds": round(elapsed, 1),
                  "slicer_result": result, "gcode": False, "gcode_3mf": False}
        if plates:
            # Several plates leave the corpus as one package. Loose plate files would be the same
            # G-code a second time under names that say nothing about the job.
            status["gcode"] = all(os.path.exists(os.path.join(slicer_out, "plate_%d.gcode" % n))
                                  for n in range(1, len(plates) + 1))
        elif os.path.exists(gcode):
            shutil.copyfile(gcode, os.path.join(out_dir, name + ".gcode"))
            status["gcode"] = True
        if os.path.exists(threemf):
            shutil.copyfile(threemf, os.path.join(out_dir, name + ".gcode.3mf"))
            status["gcode_3mf"] = True
        if verbose or proc.returncode != 0:
            with open(log_path, encoding="utf-8", errors="replace") as log:
                sys.stderr.write(log.read()[-4000:])
        return status
    finally:
        if keep_work:
            print("work directory kept: %s" % work)
        else:
            shutil.rmtree(work, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description="Slice the Hush corpus with Snapmaker Orca.")
    ap.add_argument("names", nargs="*", help="job names (default: all)")
    ap.add_argument("--repo", default="/work", help="repository root")
    ap.add_argument("--jobs", help="job file (default: <repo>/tools/slice/jobs.json)")
    ap.add_argument("--out", help="output directory (default: <repo>/corpus/hush)")
    ap.add_argument("--list", action="store_true", help="list job names and exit")
    ap.add_argument("--keep-work", action="store_true", help="keep the flattened presets and slicer output")
    ap.add_argument("--real-clock", action="store_true", help="do not pin the slicer's clock")
    ap.add_argument("--verbose", action="store_true", help="print the end of each slicer log")
    args = ap.parse_args()

    jobs_path = args.jobs or os.path.join(args.repo, "tools", "slice", "jobs.json")
    with open(jobs_path, encoding="utf-8") as f:
        spec = json.load(f)
    jobs = [merged(spec.get("defaults", {}), j) for j in spec["jobs"]]
    if args.list:
        for j in jobs:
            print(j["name"])
        return 0
    if args.names:
        known = {j["name"] for j in jobs}
        missing = [n for n in args.names if n not in known]
        if missing:
            raise SystemExit("unknown job(s): %s" % ", ".join(missing))
        jobs = [j for j in jobs if j["name"] in args.names]

    out_dir = args.out or os.path.join(args.repo, "corpus", "hush")
    os.makedirs(out_dir, exist_ok=True)
    failed = 0
    for job in jobs:
        status = run_job(job, args.repo, out_dir, args.keep_work, None if args.real_clock else FIXED_CLOCK,
                         args.verbose)
        code = status["slicer_result"].get("return_code", status["exit_code"])
        ok = status["exit_code"] == 0 and status["gcode"] and (status["gcode_3mf"] or not job.get("export_3mf", True))
        failed += not ok
        print("%-26s %-6s exit=%d slicer=%s gcode=%s 3mf=%s %.1fs %s" % (
            status["name"], "ok" if ok else "FAILED", status["exit_code"], code,
            "yes" if status["gcode"] else "no", "yes" if status["gcode_3mf"] else "no", status["seconds"],
            status["slicer_result"].get("error_string", "")))
        sys.stdout.flush()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
