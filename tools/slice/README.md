# tools/slice: the Hush G-code corpus

Hush needs real Snapmaker U1 G-code to test against. This folder makes it: test models written
by a script, sliced headless by the real slicer (Snapmaker Orca) in Docker, then checked.
Nothing here depends on anybody else's sample files.

| | |
|---|---|
| Slicer | Snapmaker Orca **2.4.3**, Linux AppImage `Snapmaker_Orca_Linux_ubuntu_V2.4.3_x86_64.AppImage` (tag `v2.4.3`, commit `4e2cec3`), SHA-256 pinned in the `Dockerfile` |
| Image | `u1-hush-slice`, 1.17 GB (Ubuntu 24.04 + GTK/WebKitGTK runtime + the unpacked slicer) |
| Output | `corpus/hush/` (git-ignored): 25 jobs, 24 `.gcode` and 25 `.gcode.3mf` (one of them with two plates), slicer logs, `manifest.json` |
| Committed | the scripts, `jobs.json`, the models in `models/`, and `CORPUS.md` (the manifest's facts) |

## Rebuild the corpus

From the repository root, with Docker running:

```sh
sh tools/slice/run.sh
```

That builds the image if it is missing (about 2 minutes, one 138 MB download), slices every job
(under a minute), runs the checks and rewrites `corpus/hush/manifest.json` and `CORPUS.md`.
The same thing step by step:

```sh
docker build -t u1-hush-slice tools/slice
docker run --rm -v "$PWD:/work" u1-hush-slice                  # all jobs; add names to pick some
docker run --rm -v "$PWD:/work" --entrypoint python3 u1-hush-slice /work/tools/slice/check.py --write
```

On Windows use Git Bash, with `MSYS_NO_PATHCONV=1` and a drive path (`D:/...`) for the mount;
`run.sh` does both. `check.py` needs only Python 3, so `python tools/slice/check.py` on the host
works too.

The G-code is byte-identical on every run: the slicer's clock is pinned (see "Fixed clock").
`CORPUS.md` lists the SHA-256 of each file, so a rebuild can be compared with it.

## Files

| File | Job |
|---|---|
| `Dockerfile` | The image: slicer plus the libraries it links. Holds no scripts; they run from the mounted repository. |
| `run.sh` | Build if needed, slice, check, write the manifest. |
| `slice.py` | Runs in the image. Reads `jobs.json`, flattens presets, places models, runs the slicer. |
| `flatten_profiles.py` | Merges a preset's `inherits` chain into one file the command line can load. Adapted from u1-dryrun (GPL-3.0); the header lists the changes. |
| `check.py` | Sanity checks, `manifest.json`, `CORPUS.md`. `--fingerprint FILE...` prints marker counts for any G-code file. |
| `jobs.json` | One entry per corpus file. |
| `models/make_models.py` | Writes the test models as binary STL. Plain Python, deterministic (`--check` compares with the committed files). |
| `models/*.stl` | The models, 18 files, 317 kB together. |
| `probe/` | The post-processing script experiment (below). |
| `CORPUS.md` | Written by `check.py --write`. |
| `quiet-presets.ts`, `check-presets.ts`, `preset-jobs.json` | Write the [quiet presets](../../presets/README.md), and hold the files sliced with them to their level. |
| `pair-jobs.json` | The box again with the two settings of [Slicing a quieter print](../../docs/SLICE-QUIETER.md), for the page that compares two files: `docker run --rm -v "$PWD:/work" u1-hush-slice --jobs /work/tools/slice/pair-jobs.json --out /work/corpus/pair` |
| `orcaslicer.Dockerfile`, `orcaslicer-jobs.json` | The same with OrcaSlicer 2.5.4 and its own U1 profiles: `docker run --rm -v "$PWD:/work" u1-hush-orcaslicer --jobs /work/tools/slice/orcaslicer-jobs.json --out /work/corpus/orcaslicer` |

## Job format

```json
{
  "slicer": {"name": "Snapmaker Orca", "version": "2.4.3"},
  "defaults": { "machine": "...", "process": "...", "center": [135.5, 136.0],
                "export_3mf": true, "overrides": {"process": {"curr_bed_type": "Textured PEI Plate"}} },
  "jobs": [
    {
      "name": "duo-2t-pla",
      "description": "...",
      "toolheads": 2,
      "filaments": ["Snapmaker PLA Basic @U1 0.4 nozzle", "Snapmaker PLA Basic @U1 0.4 nozzle"],
      "colours": ["#FFFFFF", "#161616"],
      "assemble": true,
      "objects": [ {"model": "models/duo_body.stl", "filament": 1},
                   {"model": "models/duo_core.stl", "filament": 2} ],
      "overrides": {"process": {"enable_prime_tower": "0"}},
      "expect": {"tools": [0, 1], "prime_tower": true, "toolchanges": "every-layer"}
    }
  ]
}
```

- `name`: output file name. `machine`, `process`, `filaments`: preset names exactly as the
  slicer shows them; one filament per toolhead, in slot order, and `toolheads` must match.
- `objects`: model path (relative to this folder) and the filament slot (from 1) that prints it.
- `assemble`: load the models as parts of one object, the way a multi-colour model sits in the GUI.
- `center`: where the models' origin goes on the plate, in mm.
- `overrides`: setting values, grouped by the preset they belong to (`machine`, `process`,
  `filament`). A job's overrides are added to the defaults. A single value given for a
  per-toolhead setting is applied to every toolhead.
- `expect`: what `check.py` holds the output to. `toolchanges` is a number, `"every-layer"`
  (layers × (tools − 1)) or `"interface-layers"` (between one and two per layer that has support
  interface). Optional: `z_hop_types`, `estimate_hours: [min, max]`, `settings` (values the
  file's settings block must hold, as written there, for example `"layer_height": "0.12"`),
  `types` (`;TYPE:` names that must appear), `arc_extrusions` (G2/G3 moves that extrude),
  `spiral_vase` (walls that rise while they print) and `z_restarts` (how often the layer height
  starts again from the bottom, once per object after the first when printing by object).
- `machine`, `process` on a job replace the defaults for that job.
- `plates`: instead of `objects`, a list of plates, each with its own `objects` and `expect`.
  The job leaves the corpus as one `.gcode.3mf` with a `Metadata/plate_<n>.gcode` per plate and
  no loose `.gcode`. The plates are handed to the slicer with `--load-assemble-list`.
- `varies`: why this job's G-code is not byte-identical between runs. Only fuzzy skin has one:
  the slicer draws new random numbers for it on every run.
- Also: `export_3mf` (default true), `drop_wipe_tower_filament`, `extra_args`, `timeout`.

## The models

`models/make_models.py` builds each model from extruded outlines and checks that every solid is
closed and wound correctly before writing it. All are centred on the origin and sit on Z = 0.

| Model | What it is |
|---|---|
| `box` | 40 mm calibration-style block: four vertical holes, a horizontal hole, a 6 mm bridge, overhangs at 45° and 55° |
| `tower` | Ladder 18 × 8 × 100 mm: 500 layers, two islands per layer, a bridge at each rung |
| `plate` | 200 mm frame, 2 mm tall, with nine pads inside: long travels on every layer |
| `duo_body`, `duo_core` | Square body with a round core, 12 mm tall |
| `quad_a`…`quad_d` | Four nested parts, 44 mm, 8 mm tall |
| `long_a`…`long_d` | The same shape at 80 mm, 36 mm tall |
| `mini` | The block at a third of the volume: a round and a square hole, a 6 mm bridge, two 45° overhangs, a flat top. The control for the jobs that change one setting each |
| `cup` | Solid cylinder 30 mm across and 30 mm tall, printed as one wall in spiral vase mode |
| `tee` | A 6 mm stem with a 16 mm cap that overhangs it by 5 mm all round: needs support |
| `pair_a`, `pair_b` | A square and a round post 100 mm apart, so the U1's 72.5 mm `extruder_clearance_radius` allows printing them one after the other |

## Checks (`check.py`)

For every job's `.gcode`: the header says Snapmaker Orca at the expected version;
`printer_model` is `Snapmaker U1`; the presets were fully resolved (`gcode_flavor = klipper`,
`travel_speed = 500`); the four layer counts agree (header, tail, `;LAYER_CHANGE` lines,
`TOTAL_LAYER=`); `PRINT_START` and `PRINT_END` appear once each, around the layers; no CRLF;
the tools selected and the tools that used filament are the expected ones; the tool-change count
is what the job implies; the prime tower setting is as expected and there is one
`; CP TOOLCHANGE START` per tool change (none without a tower); the estimate is present or in
the given range. For every `.gcode.3mf`: exactly one G-code member; its `.md5` member is the
upper-case MD5 of that member; the member is byte-identical to the `.gcode`; `model_settings`
points at it; `slice_info` gives the same time and `printer_model_id="SM_U1"`. A job with
plates is held to each plate's `expect` in turn, inside its one `.gcode.3mf`.

Where a job sets them: the settings named in `settings` hold the given values; the `types` are
present; arcs extrude; a vase has moves that rise while they extrude and one closing pass more
than the tail's layer count; the layer height starts again `z_restarts` times.

A tool change is counted as a `T<n>` line that selects a different tool from the one before.
The start block repeats `T<initial>` three or four times; those are not changes.

Each check was seen to fail on a damaged copy (a removed `T1` and `;LAYER_CHANGE`, a 3MF whose
G-code was edited without its `.md5`) before being trusted. The checks for the jobs that vary one
setting were seen to fail when each of those files was replaced by `mini-1t-pla.gcode`, and the
plate check when plate 2 of `pair-2t-pla-2plates` was replaced by plate 1 with its `.md5`
rewritten.

## Process presets for the U1

Snapmaker Orca 2.4.3 ships 18 process presets for the U1 (`resources/profiles/Snapmaker/process/*@Snapmaker U1*`).
For the 0.4 nozzle: 0.08, 0.12, 0.16, 0.20, 0.24 and 0.28 mm Standard, 0.10 mm Color Mixing and
0.20 mm High Quality. For the 0.2 nozzle: 0.08 and 0.10 mm High Quality, 0.12 mm Standard. For the
0.6 nozzle: 0.18, 0.24 and 0.30 mm Standard. For the 0.8 nozzle: 0.24, 0.32 and 0.40 mm Standard,
0.40 mm Strength.

**None is a silent or quiet preset**: no process or machine file for the U1 contains "silent",
"quiet" or "stealth". The slower ones lower print moves only. `0.20mm High Quality`, sliced as
`mini-1t-pla-hq` for a comparison at the same layer height, sets the default acceleration to
4000 mm/s² (Standard: 10000), the outer wall to 60 mm/s and the inner wall to 150 mm/s;
`0.12mm Standard` sets the same three values. No U1 process file sets its own travel speed, and
in every preset sliced here (0.12, 0.20, 0.20 High Quality, 0.28, and 0.30 for the 0.6 nozzle)
travel runs at 500 mm/s and 10000 mm/s², the moves Hush slows most.

Measured with the firmware's planner (`verify/matrix.sh --corpus`, batch mode, no sound measured):

| File | Planned time | Moves above the evening caps | Above the night caps |
|---|---:|---:|---:|
| `mini-1t-pla` (0.20 Standard), as sliced | 488.6 s | 6,755 of 9,460 (71.4 %) | 8,410 (88.9 %) |
| `mini-1t-pla-hq` (0.20 High Quality), as sliced | 556.4 s | 2,713 of 9,489 (28.6 %) | 6,744 (71.1 %) |
| `mini-1t-pla` through Hush, evening, whole print | 535.7 s | 0 | |
| `mini-1t-pla` through Hush, night, whole print | 619.5 s | | 0 |

The High Quality preset costs more time than Hush's evening level and still leaves most moves
above the night caps.

## Workarounds, all of them

**The AppImage cannot mount itself.** It needs FUSE, which a container lacks.
`--appimage-extract` unpacks it instead; the slicer then runs from `/opt/orca/AppRun`.

**The binary links the whole GUI.** `snapmaker-orca` is one executable for GUI and command line,
so GTK 3, WebKitGTK 4.1, GStreamer and libGL must be installed or it will not start. No display
is needed: slicing and 3MF export gave the same result with and without `xvfb-run`, so the image
has no X server. The Mesa drivers and LLVM that `libgl1` pulls in (185 MB) are removed again with
`dpkg --purge --force-depends`, because nothing can use them (next item). `apt-get install` in a
container from this image therefore complains about unmet dependencies.

**No thumbnails.** The slicer asks for `thumbnails = 48x48/PNG, 300x300/PNG` but the headless
Linux build cannot render them. The log says `Wayland: Failed to connect to display`,
`glfwInit return error, code 65544`, `init opengl failed! skip thumbnail generating`. The bundled
GLFW wants Wayland even when X is there (same error under `xvfb-run`). With a headless Wayland
compositor (`weston --backend=headless`) `glfwInit` succeeds and the next step fails:
`Unable to init glew library`. So in this corpus the G-code has no `; THUMBNAIL_BLOCK_START`
block, and each `.gcode.3mf` has no PNG members while its `_rels/.rels` still points at
`/Metadata/plate_1.png` and `/Metadata/plate_1_small.png`. u1-dryrun reports the same as
Snapmaker/OrcaSlicer issue 1298 with a fix proposed in pull request 1299. When a release fixes
it, put the Mesa drivers back and run under a display.

**Stock presets must be flattened, and the failure is silent.** The command line does not follow
`inherits`. Given the stock JSON files, 2.4.3 exits 0 and writes a file that looks fine and is
wrong: `gcode_flavor = marlin`, `travel_speed = 120`, `default_acceleration = 500`, estimate
43 minutes where the real preset gives 18. `flatten_profiles.py` merges the chain; `check.py`
tests two of those values so this cannot slip through.

**Flattened presets must say `"from": "system"`.** With `"User"` the slicer stops with
`process not compatible with printer` (return −17, exit 239).

**`wipe_tower_filament` no longer crashes.** u1-dryrun removes this key because the 2.4.1 command
line crashed on it. 2.4.3 slices with it, and with or without it the G-code is byte-identical, so
it is kept. `"drop_wipe_tower_filament": true` on a job removes it for older builds.

**An action flag is required.** Without `--slice` (or another action) the binary tries to open
the GUI and dies with GTK errors. A value after a space is read as an input file for some
flags: `--normative-check 1` fails with "The input files to the slicer are not found"; write
`--normative-check=0`.

**`--export-3mf` takes a name, not a path.** It is resolved against `--outputdir`; an absolute
path gives `Unable to open the file/out//out/x.gcode.3mf.tmp` (return −13).

**With `--arrange 0`, STL coordinates are plate coordinates.** A model centred on the origin is
"not fully inside the print volume" (return −50). `slice.py` writes a shifted copy of each STL
(default: the plate centre, 135.5 × 136). Auto-arrange is left off so nested parts keep their
relative position and runs are repeatable.

**Nested parts need `--assemble`.** Loaded as separate objects they slice, with the warning
`... is too close to others, there may be collisions when printing`. With `--assemble` they
become one object named `Assembly` whose parts keep the filament given by `--load-filament-ids`.

**The command line defaults to "Cool Plate".** The U1's default in the GUI is
`Textured PEI Plate`. The plate type decides the bed temperature, and third-party files sliced
with the default have `M140 S0`, a cold bed. `jobs.json` sets `curr_bed_type` for every job.

**Filament colours go on the command line** (`--filament-colour "#FFFFFF;#161616"`). u1-dryrun
found that 2.4.1 switched the prime tower off, still exiting 0, when a project's filaments shared
one preset name and colour. This pipeline loads STL files with `--load-filament-ids` and distinct
colours, and `check.py` confirms `enable_prime_tower` and the tower markers in every file.

**`printer_model_id` was empty in the 3MF.** The command line reads it from
`resources/profiles/BBL/machine_full/<printer_model>.json`, a path that exists only for another
vendor's printers. `slice.py` copies the stock `Snapmaker U1.json` model file there, and
`slice_info.config` then says `SM_U1` as a GUI export does. `X-SM-Client-Version` stays empty.

**Version strings.** `--help` prints `Snapmaker_Orca-01.10.01.50`, an internal number. The
G-code header says `Snapmaker Orca 2.4.3`; that is the one to read.

### Fixed clock

The slicer writes the time of slicing into the G-code header and the 3MF's zip entries.
`faketime` freezes its clock at 2026-12-21 00:00:00, and three runs gave identical G-code.
`--real-clock` turns this off.

One thing escapes: the zip timestamp of `Metadata/project_settings.config` in each `.gcode.3mf`
is the real time, because the slicer writes that member through a temporary file and reads its
date with a call this version of faketime does not intercept. Every member's content is
identical between runs; the container differs in those two timestamp fields. The manifest
therefore records, for a `.gcode.3mf`, the file's own SHA-256 (this run) and a digest of its
member names and contents (stable), and `CORPUS.md` lists the stable one.

### Not needed

The Windows build was not tried: the Linux route works, including 3MF export.

## Post-processing scripts

Snapmaker Orca has the usual "Post-processing Scripts" process setting (`post_process`).
Findings for 2.4.3, from the source at tag `v2.4.3` and from running the Linux command line.
**The command-line rows were run here. The GUI rows are read from the source and were not run**
(no display in this pipeline); an owner has since seen the "Print plate" row happen. See "Still to
confirm by hand" for the rest.

| Path | Scripts run? | Evidence |
|---|---|---|
| Command line, `--slice` | **No** | The call is commented out: `src/Snapmaker_Orca.cpp` line 5214, `//run_post_process_scripts(outfile, print->full_print_config());`. Run: `probe/run_probe.sh` |
| Command line, sliced 3MF from `--export-3mf` | **No**, embedded G-code is not post-processed | Same run |
| Command line, input project (`.3mf`) that has `post_process` set | Refuses: `post_process is not supported under CLI.` (return −19, exit 237). With `--normative-check=0` it slices and still does not run the script | `Snapmaker_Orca.cpp` lines 1451–1460; run here |
| GUI, "Export G-code file" (`.gcode`) | Yes, on a copy `<temp>.gcode.pp`, then that copy is written to the chosen path | `BackgroundSlicingProcess::finalize_gcode()`, `BackgroundSlicingProcess.cpp` line 800 |
| GUI, "Export plate sliced file" (`.gcode.3mf`) | **No for the U1** | The package takes the plate's temporary G-code (`PartPlate.cpp` line 6055). Only for Bambu printers is that file post-processed in place (`BackgroundSlicingProcess.cpp` lines 241–242, `is_BBL_printer()`; the U1 is not one, `PresetBundle.cpp` line 564) |
| GUI, "Print plate" / "Print all" to a U1 | **No** | Calls `send_gcode_legacy(..., use_3mf = true)` (`Plater.cpp` lines 15850, 15975), which builds a 3MF from the temporary G-code; `prepare_upload()` skips scripts when `use_3mf` (`BackgroundSlicingProcess.cpp` line 913). Seen by an owner in 2.4.3 on 2026-12-22: [forum topic 45279](https://forum.snapmaker.com/t/45279), with a fix still open as [pull request 1373](https://github.com/Snapmaker/OrcaSlicer/pull/1373) |
| GUI, send as plain G-code (`send_gcode_legacy()` with `use_3mf = false`, `Plater.cpp` line 15991) | Yes, with the host name in `SLIC3R_PP_HOST` | `BackgroundSlicingProcess.cpp` lines 926–931 |

How a script is called (`src/libslic3r/GCode/PostProcessor.cpp`):

- Each line of the setting is one command. The G-code path is added as the **last argument**.
  On Linux and macOS: `$SHELL -c "<line> '<path>'"` (`/bin/sh` if `SHELL` is unset). On
  Windows: the line is split into arguments and started directly; `.pl` goes through a bundled
  Perl and `.bat` through `cmd.exe /C`, so anything else must name its interpreter, for example
  `"C:\...\node.exe" "C:\...\hush.js"`.
- The script must change the file **in place**. If the file is gone afterwards, or the exit code
  is not 0, the export fails and the script's stderr is shown.
- Environment: every setting as `SLIC3R_<KEY>` (`config.setenv_()`), `SLIC3R_PP_HOST` (`File`
  for an export, else the print host's name), `SLIC3R_PP_OUTPUT_NAME` (final path or file name).
- To rename the output, the script writes the new name as one line to `<path>.output_name`.

The experiment: `probe/pp_probe.sh` appends `; hush-pp-probe: post-processing script ran` to the
file it is given and logs its arguments. `probe/jobs.json` slices the block with
`post_process` set to it. `sh tools/slice/probe/run_probe.sh` printed:

```
pp-probe                   ok     exit=0 slicer=0 gcode=yes 3mf=yes 2.1s Success.
--- sanity: the probe script itself works when called the way the slicer would call it
; hush-pp-probe: post-processing script ran
--- post_process as recorded in the sliced G-code
; post_process = /work/tools/slice/probe/pp_probe.sh
--- probe comment lines in the .gcode: 0
--- probe comment lines in the G-code inside the .gcode.3mf: 0
--- the slicer never called the script (no call log)
```

The setting was loaded (it is in the file's settings block) and the script was never started.

**What this means for Hush.** A post-processing script reaches only the "Export G-code file"
path and a plain G-code upload. It does not reach the U1's normal "Print" button or a
`.gcode.3mf` export, and it does nothing in headless slicing. Hush therefore needs to work on
finished files (`.gcode` and `.gcode.3mf`, with the `.md5` member rewritten) as its main route,
and can offer the post-processing hook as an extra for people who export plain G-code.

### Still to confirm by hand

On a machine with the GUI (2.4.3): set Process → Others → Post-processing Scripts to a script
that appends a comment, slice the block, then (1) "Export G-code file" and look for the comment;
(2) "Export plate sliced file" and look inside `Metadata/plate_1.gcode`; (3) "Print plate" to a
U1 and look at the uploaded file. Expected from the source: yes, no, no. An owner has seen (1) and (3)
go that way with a script of their own (forum topic 45279); (2) is still open.

## Differences from the third-party samples

Compared with the five files in `corpus/dryrun/` (Snapmaker Orca 2.4.1 and 2.5.0-alpha, upstream
OrcaSlicer 2.4.2), using `check.py --fingerprint` and diffs of the start, tool-change and end
blocks. The overall layout is the same: `; HEADER_BLOCK_START…END`, `; EXECUTABLE_BLOCK_START`,
`EXCLUDE_OBJECT_DEFINE`, `M73`, start block (`;===== date: 20260128`), per-layer
`;LAYER_CHANGE` / `;Z:` / `;HEIGHT:` / `;BEFORE_LAYER_CHANGE` / `;AFTER_LAYER_CHANGE`,
tool-change and end blocks (`;===== date: 20261003`), tail statistics, `; CONFIG_BLOCK_START`.

| What | Samples | This corpus (2.4.3) |
|---|---|---|
| Wait before a tool change | `M104 S<t> T<n>` then `M400`, `T<n>` (no wait) | `M109 S<t> T<n>` then `M400`, `T<n>`: the template now waits for the incoming nozzle |
| Start block | one `ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD` | `G1 E-2 F1200` after the pre-extrude, a second `ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD`, and `M109 T0 S…` with the tool named. The date stamp did not change |
| `; CP TOOLCHANGE START` count | 2.4.1: tool changes **+ 1** (a final purge on the tower before the end block); 2.5.0-alpha: equal | equal to the tool changes |
| `SM_PRINT_PREEXTRUDE_FILAMENT` | start block, and after `T<n>` only when the incoming tool is not the first tool of the print | the same rule (it is in the template), so about half of the changes in a two-colour file have none |
| Tool-change markers without a tower | no such sample | `quad-4t-notower`: no `; CP TOOLCHANGE` lines at all; the `; Change Tool<a> -> Tool<b> (layer <n>)` block is still there |
| Single-tool files | `ring`: 2 `T0` lines | 3 `T0` lines and no `; Change Tool` block |
| Thumbnail block | only `helado` has one (two thumbnails) | none (headless) |
| `SET_PRESSURE_ADVANCE` after each tool selection | in the files sliced with "Snapmaker PLA" (`enable_pressure_advance = 1`) | none: "Snapmaker PLA Basic @U1 0.4 nozzle" has `enable_pressure_advance = 0` |
| Plate type | `Cool Plate` in the command-line slices, bed at `S0` | `Textured PEI Plate`, bed at 65 |
| End block comment | `; layer 15` for a 15-layer print | `; layer 59` for a 60-layer print (last layer's index), plus `; filament end gcode` lines |
| Object names | one `EXCLUDE_OBJECT_DEFINE` per STL | assembled jobs define one object, `Assembly_id_0_copy_0` |
| Header | `ring` says `generated by OrcaSlicer 2.4.2` (upstream slicer) | `generated by Snapmaker Orca 2.4.3` |
| Z-hop | `Auto Lift` only | both: `Auto Lift` (slope moves `G1 X Y Z` and spiral `G2`/`G3` with Z) and, in `box-1t-pla-normalhop`, `Normal Lift` (`G1 Z` alone, no arcs) |

## Licences

- The scripts are part of Hush, GPL-3.0-or-later. `flatten_profiles.py` is adapted from
  u1-dryrun (GPL-3.0).
- The models are generated by `models/make_models.py` and carry the project's licence.
- Snapmaker Orca (AGPL-3.0) is downloaded when the image is built. It and its presets are not
  redistributed here; the sliced files contain the preset values the slicer writes into every
  G-code file.
