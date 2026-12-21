#!/usr/bin/env python3
"""Flatten Snapmaker Orca presets so the command-line slicer can load them.

Adapted from examples/flatten_profiles.py in the u1-dryrun project
(https://github.com/DesignMaster-Solutions/u1-dryrun), which is licensed GPL-3.0.
This file is distributed under GPL-3.0-or-later as part of Hush.

Changes from the original:
  - presets are chosen with arguments instead of being fixed in the script, and any
    number of filament slots can be written;
  - the inheritance chain is followed by preset name through the vendor index, not by
    file name;
  - the slicer version written into each file is read from the installed slicer;
  - wipe_tower_filament is kept unless asked otherwise (2.4.3 no longer crashes on it);
  - importable as a module (flatten_set) for slice.py.

The slicer's GUI resolves a preset's "inherits" chain when it loads the vendor bundle.
The command line does not: it reads each JSON file as it is, so a stock preset arrives
with most of its keys missing. Merging the chain into one file fixes that.

    python3 flatten_profiles.py --profiles <resources/profiles/Snapmaker> --out <dir> \
        --machine "Snapmaker U1 (0.4 nozzle)" \
        --process "0.20mm Standard @Snapmaker U1 (0.4 nozzle)" \
        --filament "Snapmaker PLA Basic @U1 0.4 nozzle" [--filament ...]
"""
import argparse
import json
import os
import sys

# Bookkeeping keys of the vendor bundle. Left in, the slicer treats the file as a child of a
# preset it has not loaded.
DROP = ("renamed_from", "description", "setting_id", "instantiation",
        "compatible_printers_condition", "compatible_prints_condition")

ID_KEY = {"machine": "printer_settings_id", "process": "print_settings_id", "filament": "filament_settings_id"}


class Profiles:
    def __init__(self, root):
        self.root = root
        self.paths = {}
        index = root.rstrip("/\\") + ".json"
        if os.path.exists(index):
            with open(index, encoding="utf-8-sig") as f:
                vendor = json.load(f)
            for kind, key in (("machine", "machine_list"), ("process", "process_list"), ("filament", "filament_list")):
                for entry in vendor.get(key, []):
                    self.paths[(kind, entry["name"])] = os.path.join(root, entry["sub_path"])

    def load(self, kind, name):
        path = self.paths.get((kind, name)) or os.path.join(self.root, kind, name + ".json")
        if not os.path.exists(path):
            raise SystemExit("preset not found: %s %r (looked for %s)" % (kind, name, path))
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
        parent = data.get("inherits")
        if parent:
            merged = self.load(kind, parent)
            merged.update(data)
            data = merged
        return data

    def flatten(self, kind, name, version, origin="system", drop_wipe_tower_filament=False):
        data = self.load(kind, name)
        data["inherits"] = ""
        for key in DROP:
            data.pop(key, None)
        # With "User" the CLI rejects the stock process as not compatible with the printer.
        data["from"] = origin
        data["type"] = kind
        data["name"] = name
        data["version"] = version
        data[ID_KEY[kind]] = [name] if kind == "filament" else name
        if kind == "process" and drop_wipe_tower_filament:
            # u1-dryrun reports that this key crashes the 2.4.1 CLI. 2.4.3 slices with it and gives
            # the same G-code either way, so it is only removed on request.
            data.pop("wipe_tower_filament", None)
        return data


def flatten_set(root, out, machine, process, filaments, version, origin="system", drop_wipe_tower_filament=False):
    """Write machine.json, process.json and filament_<n>.json into out; return their paths."""
    profiles = Profiles(root)
    os.makedirs(out, exist_ok=True)
    written = {"filaments": []}
    jobs = [("machine", machine, "machine.json"), ("process", process, "process.json")]
    jobs += [("filament", name, "filament_%d.json" % (i + 1)) for i, name in enumerate(filaments)]
    for kind, name, filename in jobs:
        data = profiles.flatten(kind, name, version, origin, drop_wipe_tower_filament)
        path = os.path.join(out, filename)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
            f.write("\n")
        if kind == "filament":
            written["filaments"].append(path)
        else:
            written[kind] = path
    return written


def main():
    ap = argparse.ArgumentParser(description="Flatten Snapmaker Orca presets for the command-line slicer.")
    ap.add_argument("--profiles", default=os.path.join(os.environ.get("ORCA_ROOT", "/opt/orca"),
                                                       "resources", "profiles", "Snapmaker"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--machine", default="Snapmaker U1 (0.4 nozzle)")
    ap.add_argument("--process", default="0.20mm Standard @Snapmaker U1 (0.4 nozzle)")
    ap.add_argument("--filament", action="append", required=True, help="one per toolhead slot, in order")
    ap.add_argument("--slicer-version", default=os.environ.get("ORCA_VERSION", "2.4.3") + ".0")
    ap.add_argument("--origin", default="system", choices=("system", "User"))
    ap.add_argument("--drop-wipe-tower-filament", action="store_true",
                    help="remove wipe_tower_filament from the process preset (needed on 2.4.1)")
    args = ap.parse_args()
    written = flatten_set(args.profiles, args.out, args.machine, args.process, args.filament,
                          args.slicer_version, args.origin, args.drop_wipe_tower_filament)
    print(json.dumps(written, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
