# verify: Hush's output, run through Snapmaker's firmware code

This folder runs Snapmaker's real U1 firmware code on a PC and feeds it a sliced file. It answers two questions without a printer:

1. **Does the firmware accept this file?** Every line goes through the firmware's own G-code handling, macros, tool-change routine and limit checks.
2. **How long does the firmware's own motion planner say it takes?** Per layer and per tool change, so Hush's time predictions can be checked against the firmware and not against a model of it.

It builds [`Snapmaker/u1-klipper`](https://github.com/Snapmaker/u1-klipper) at a pinned commit in Docker (default `ec74215`, firmware 2.2.0) and runs it in Klipper's batch mode with the printer's shipped `lava/printer.cfg` and `lava/fluidd.cfg`. No firmware file is edited; `run.py` checks all 237 files of `klippy/` and `lava/` against the commit before every run.

Measured results are in [EVIDENCE.md](EVIDENCE.md).

## Run it

You need Docker and bash (Git Bash on Windows works).

```bash
verify/verify.sh my-print.gcode                  # one or many .gcode, .gcode.gz or .3mf
verify/verify.sh --prove-passive my-print.gcode  # also prove the measurement changed nothing
verify/experiments.sh --check                    # re-measure every table in EVIDENCE.md
bash verify/matrix.sh                            # Hush's own output for every fixture, level and plan
python3 verify/compare.py verify/out/my-print.gcode/timeline.json simulator-timeline.json
```

The first run builds the image `u1-hush-verify` (335 MB; the build downloads an ARM compiler and takes several minutes). A two-hour print takes about 20 seconds to run, and about 50 seconds with `--prove-passive`, which runs it twice and decodes the step commands of both runs.

Results go to `verify/out/<file name>/`, which git ignores. Exit code: `0` accepted, `2` rejected by the firmware, `3` the harness itself failed, `4` the tracer changed the motion.

Another firmware version: `U1_KLIPPER_REF=7ac453b verify/verify.sh file.gcode` (2.1.0; `93cb12f` is 2.0.0, `10f2f69` is 1.6.0). `bash verify/matrix.sh --firmware 2.1.0` runs the whole matrix on one of them; results for these four are in [EVIDENCE.md](EVIDENCE.md). On a new version, re-check the two lists in `harness/prep_cfg.py` and `klippy_extras/hush_batch.py`.

## What you get

### `accept.json`

```json
{ "ok": true,
  "firmware": "ec74215dee209a47fcde0f5db42894fd1d4f2532",
  "errors": [ { "line": 138, "message": "Move out of range on X axis: 400.000 135.000 0.450 [53.070]" } ],
  "skipped": [ { "kind": "command", "command": "TIMELAPSE_TAKE_FRAME", "count": 15, "lines": [165], "why": "..." } ] }
```

- `ok` is true only if there are no errors.
- `errors[].line` is the 1-based line in the file you passed in. The run stops at the first firmware error, as a print would.
- A command the firmware does not know is an error here. Klipper itself only prints "Unknown command" and carries on, which on a printer means the line is silently dropped.
- `skipped` lists everything that was not run, with the reason. See "What is not run" below.

### `timeline.json`

```json
{ "source": "u1-klipper@ec74215", "file": "my-print.gcode", "total": 1234.5,
  "layers": [ { "index": 0, "z": 0.25, "start": 0.0, "duration": 80.1 } ],
  "toolChanges": [ { "layer": 0, "line": 2089, "from": 0, "to": 1,
                     "start": 60.1, "duration": 14.2, "dockMotion": 3.4 } ] }
```

All times are seconds of the firmware's `print_time`, the clock its planner schedules moves on.

| Field | Meaning |
|---|---|
| time 0 | The first `;LAYER_CHANGE` line. The start block before it is not timed. |
| `layers[i]` | From its `;LAYER_CHANGE` line to the next one. `z` is the `;Z:` comment that follows. |
| last layer | Ends where the `PRINT_END` line begins (or at the end of the file if there is none). End G-code written before `PRINT_END` counts into the last layer. |
| `total` | First layer start to last layer end. The layer durations add up to it. |
| `toolChanges[]` | One entry per `T<n>` after the first layer change that really changes the toolhead. |
| `line` | 1-based line of that `T<n>` in the file you passed in. |
| `start` | When the `T<n>` command begins. |
| `dockMotion` | `print_time` spent inside the `T<n>` command alone: travel to the dock, park, pick up. |
| `duration` | From `start` to the end of the `SM_PRINT_PREEXTRUDE_FILAMENT` call that follows the `T<n>`. Equal to `dockMotion` when there is no such call or the call does nothing. |

Heating takes zero time in every number (see below). The firmware runs the pre-extrude only on the first use of each tool, so only that tool change has a `duration` about 11.5 s longer than its `dockMotion`.

### Other files in the result folder

| File | What it is |
|---|---|
| `detail.json` | More than the timeline: every line that changed a limit and the value the firmware held afterwards, each dock move of each tool change (requested and reached speed, acceleration, duration), each pre-extrude call with the limits before and after, `; verify-mark: <name>` comments with their time. |
| `passive.json` | With `--prove-passive`: the comparison of the traced and the untraced run. |
| `input.gcode` | Exactly what the firmware was fed. |
| `trace.jsonl` | The raw events the times were built from. `--moves` adds every planned move: its line, the planner's exact X, Y, Z and E distances (`d`), the requested and planned speeds and its acceleration. |
| `klippy.log`, `klippy-untraced.log`, `klippy.stderr`, `batch.json`, `cfg/` | The firmware's own log, the config it loaded, and the hardware stand-in's report. `lava_io: not found` in `klippy.stderr` is the firmware trying to power-cycle its boards; it is harmless. |

## How the times are taken without changing the motion

Asking Klipper "what time is it now?" in the usual way (`get_last_move_time()`, `wait_moves()`, `M400`, a dwell) flushes the look-ahead queue. The toolhead then comes to a full stop at that point, and the print the planner computes is no longer the print in the file. A tracer that does this measures its own stops.

`klippy_extras/hush_tracer.py` never calls any of those. It takes a time in one of two ways:

- If moves are waiting in the look-ahead queue, it appends a callback to the last one. The planner calls it with that move's end time when it commits the move. This is the hook the firmware itself uses to time fan changes (`Move.timing_callbacks`).
- If the queue is empty, everything is committed, and `toolhead.print_time` is read as a plain attribute.

It adds no G-code, changes no limit and no position.

### The proof

`--prove-passive` runs the same input a second time without the tracer loaded and compares:

- the end print time klippy itself reports (`Exiting (print time ...)` in its log, and the value it sends with its end-of-input event),
- the planner's clock when klippy exits,
- every step command (`queue_step`, `set_next_step_dir`, `reset_step_clock`) klippy would send to the five boards, decoded with the firmware's own message parser and hashed in order. That is every step pulse of X, Y, Z and the extruders.

All three have to be identical. Results for 15 real sliced files, the fixtures and every experiment variant are in [EVIDENCE.md](EVIDENCE.md): identical in every case. Example, a 15-layer, 15-tool-change file: end print time `8103.445837081182` both times, and the same 1,233,266 step commands.

Two things are left out of the verdict on purpose, and `passive.json` says so. TMC driver polling is sent from wall-clock timers, so its count differs between any two runs of the same file. Fan and heater pin commands reach the output file in wall-clock order, and the power-supply fan (`[heater_fan power_fan]`) is switched from a wall-clock timer. They are compared as a sorted list and reported separately as `sameOtherCommands`. That value is true in most runs. Where it was looked into, the difference was the clock on that one fan command, and six runs of the same file without the tracer showed the same difference between two of them.

The raw MCU output cannot be compared byte for byte for the same reason: klippy packs commands into 64-byte blocks, and the packing depends on timing.

## What is not run

Batch mode has no boards, so nothing can be sensed. The harness lists exactly what it left out in `accept.json.skipped`. In full:

| What | What happens instead |
|---|---|
| **Heating and cooling** | Take **zero time**. klippy returns from every heating wait at once in batch mode (`heaters.py`, `_wait_for_temperature`), also inside firmware macros. `skipped` counts how often the firmware asked to wait. The firmware also lets only two nozzles heat at once and makes a third wait for a slot (`MAX_HEATING_EXTRUDERS`). That wait ends when a thermistor reports, so in batch mode it never ends; the harness lifts the limit. On a printer the third nozzle starts heating later. |
| **The start block** (everything before the first `;LAYER_CHANGE`) | Homing, bed detection, bed mesh, nozzle cleaning, flow calibration and the purge line need sensors and are not run. These lines of the block are run: `M82 M83 G90 G91 G92 G21 M204 M220 M221 EXCLUDE_OBJECT_DEFINE SET_VELOCITY_LIMIT SET_PRESSURE_ADVANCE SET_MAX_Z_ACCEL SET_MAX_Z_VELOCITY SM_PRINT_PREEXTRUDE_FILAMENT T<n>`. The nozzle is then put where the block's last move ends, with its last feed rate. The start block is not timed. |
| **Homing** (`G28`) | Declares the endstop position without moving. |
| **Dock sensors** | Answered by a mechanical model of the dock: a head stays where the carriage leaves it and comes along when the empty carriage pulls it out. The tool-change routine itself is the firmware's, unchanged. |
| **Commands that need a camera, a sensor or a service** | Replaced by a no-op and counted per line: `DEFECT_DETECTION_START`, `DEFECT_DETECTION_STOP`, `DEFECT_DETECTION_DETECT`, `DEFECT_DETECTION_DETECT_BED`, `DEFECT_DETECT_NOODLE_FIRST`, `DEFECT_DETECT_PRINT_TASK_STOP`, `DETECT_BED_PLATE`, `TIMELAPSE_START`, `TIMELAPSE_STOP`, `TIMELAPSE_TAKE_FRAME`, `SM_PRINT_AUTO_FEED`, `SM_PRINT_FLOW_CALIBRATE`, `SM_PRINT_END_AUTO_UNLOAD_FILAMENT`, `BED_MESH_CALIBRATE`, `WAIT_CHAMBER_TEMP`, `SET_PURIFIER_MODE`. |
| **Config sections that open a device or a service** | Commented out of `printer.cfg`: phase stepping, MQTT, timelapse, RFID reader, filament detection, resonance tester and accelerometers, `SHAPER_CALIBRATE`, and the two homing overrides. Kinematics, limits, input shaper, extruders, fans, heaters and all macros load as shipped. |
| **The print job** | The file is fed to the firmware's G-code input, not started as a print from storage. Layer and progress bookkeeping, power-loss recovery and print cancelling are not exercised. The harness tells the firmware which toolheads the file uses (`SET_PRINT_USED_EXTRUDERS`), which a print job does on a printer. |
| **Lines after the first error** | Not run. |

Four more differences from a printer:

- **Queue restarts cost no time.** When the motion queue runs empty (a tool change, `M400`, a macro that waits for moves), a printer schedules the next move at least 0.25 s ahead of real time (`BUFFER_TIME_START` in `toolhead.py`). Batch mode has no real time and adds nothing. A real print is longer by that amount per stop.
- **A long dwell is added before the file.** Some firmware timers fire on the wall clock, `print_time` seconds after start. A fixed `G4` of at least 960 s before the first line puts them out of reach, so the result does not depend on how fast the PC is. It is before time 0 and in no reported number.
- **Python packages are newer** than the versions the firmware pins (`cffi`, `greenlet`, `Jinja2`). The planner is plain Python arithmetic and does not use them for motion.
- **Where klippy's file reads fall changes a few hundredths of a second.** klippy reads its input 4096 bytes at a time (`gcode.py`, `_process_data`). Right after the firmware has waited, the planned time of the next layer depends on where those reads fall in the file. Adding 136 bytes of comments to the header of `box-1t-pla.gcode` changed its first layer from 79.8894 s to 79.8651 s; adding exactly 4096 or 8192 bytes changed nothing. Only two places were seen to move: the first layer after the start block, and a layer where a toolhead's first-use pre-extrude runs (`duo-2t-pla-petg.gcode` layer 56: 60.4574 s against 60.4581 s and 60.4497 s). Every other layer was identical to the 0.0001 s. The cause inside klippy was not found. The simulator does not model it, so its per-layer error on these files sits almost entirely in the first layer (about 0.07 s on `box-1t-pla.gcode`). The matrix's check for unchanged layers is built so that this effect cannot fail it or hide a real change (see below).

## What this proves, and what it cannot

It proves, for the pinned firmware commit:

- the firmware's parser, macros and limit checks accept every line of the file (apart from the skipped ones above),
- the time its planner assigns to each layer and tool change, with the limits the file sets,
- that a line Hush adds really changes the limit inside the firmware, and by how much it changes the planned motion.

It cannot show:

- **sound**. Nothing here is acoustic. Whether slower dock moves are quieter is measured on a printer.
- **physics**: skipped steps, ringing, resonance, belts, whether a dock pick-up succeeds at a given speed.
- **sensors and services**: homing, probing, filament handling, the camera, the screen.
- **heat**: heating and cooling times, and anything that depends on temperature.
- **wall-clock time of a real print**. `total` is motion time as planned. Add heating, the start block and the queue restarts.
- behaviour of **other firmware versions** until they are run.

## The evidence matrix

```bash
bash verify/matrix.sh                    # fixtures/corpus/: 6 files, 72 runs, several minutes
bash verify/matrix.sh --prove-checks     # break an output once per check; each check has to catch it
bash verify/matrix.sh --corpus           # every print file under corpus/ (git-ignored)
bash verify/matrix.sh FILE...            # only these files
```

Options: `--jobs N` firmware runs in parallel (default: the number of processors, at most 8), `--out DIR` (default `verify/out/matrix`), `--keep` keeps the traces and outputs of passing runs. It needs Docker, bash, Python 3 and bun, with `pnpm install` done once.

Each file is run through Hush (`matrix_hush.ts`, which calls `@u1-hush/core` with nothing but options an owner can set) at three levels and with four plans: the whole print, quiet hours over 40 to 55 % of the print time, the A/B test, and every option at once (limits of one's own, two speed bands to avoid, two windows with a level each over 15 to 70 % of the print time, the chamber light off, walls protected and half of the added time at most). The input and every output are run through the firmware with every planned move recorded. Each run has to pass every check:

| Check | Fails when |
|---|---|
| hush | Hush throws, or a whole-print plan leaves the file unchanged |
| plan | the quiet layers are not where the plan puts them, the header's `plan=` disagrees with the report, or the header's or the report's caps differ from `LEVELS` |
| firmware | the firmware reports an error or an unknown command |
| hush lines | a line Hush wrote was not run by the firmware (only `M106`, `M107` and `M73` in the start block may be left out by the harness: they move nothing) |
| timing | the simulator's total or a layer of at least 5 s is off from the firmware's planner by more than `compare.py`'s limits (2 % and 5 %) |
| caps | in a quiet layer, a move the firmware planned is faster or accelerates harder than the level allows, a move with Z goes over the bed limits, or the corner speed or bed limits in force are above the level's. Only the firmware's trace and the file's own layer markers are used. Not judged: a toolhead's first-use purge and wipe (the firmware's own `M204 S10000`), extrude-only moves, and outer walls when surface protection is on. Tool changes are judged against the level's dock speed. |
| normal layers | a layer the plan leaves as sliced, and that is not next to a quiet one, takes a different time from the same layer of a control file by more than 0.00011 s. The control is the input laid out byte for byte like the output (each line Hush added blanked to a comment of the same length, each changed line put back as sliced and padded), so the 4096-byte reads fall in the same places. |
| unhush | `unhush` of the output is not byte for byte the input |
| container | `.gcode.3mf`: a plate's `.md5` member does not match it, another member changed, the plate's time in `slice_info.config` is not Hush's prediction, or reopening the saved file gives a different plate |

Results: `verify/evidence/matrix.json` (one row per run), `verify/evidence/prove-checks.json`, and generated tables in [EVIDENCE.md](EVIDENCE.md). Exit code `0` every check passed, `1` a check failed, `2` the matrix itself could not run. The output files of failing runs, and the firmware's log, stay under `--out`.

## Comparing with the simulator

`compare.py` takes the firmware's `timeline.json` and one in the same shape from the simulator. It prints a per-layer table, the totals and the tool changes matched by `line`, and writes `compare.json`. It exits `1` if the total is off by more than `--max-total-error-pct` (default 2) or any layer of at least 5 s by more than `--max-layer-error-pct` (default 5), and `2` if the two cannot be compared (different layer count, unreadable file). Plain Python 3, no packages.

## Fixtures

`fixtures/` holds five small files written by `fixtures/make_fixtures.py`. They are laid out by the script, not sliced, with the structure Snapmaker Orca writes for a U1, and contain nothing from a third-party file.

| File | What it is |
|---|---|
| `single-tool.gcode` | One toolhead, four layers of a 40 mm square. |
| `tool-change-tower.gcode` | Two toolheads, a prime tower, three tool changes with `SM_PRINT_PREEXTRUDE_FILAMENT`. |
| `spiral-zhop.gcode` | 24 islands per layer; spiral Z-hops in layers 0 and 1, straight ones in 2 and 3. |
| `four-toolheads.gcode` | All four toolheads, six tool changes. The third head is the first that has to queue for a heating slot. |
| `must-be-rejected.gcode` | Travels off the bed in its second layer. The firmware has to refuse it at line 138. CI fails if it does not. |

## Files

| File | Role |
|---|---|
| `Dockerfile` | Builds the firmware's MCU dictionaries and C helper at the pinned commit, then a slim runtime image. |
| `verify.sh` | Host entry point. |
| `run.py` | In the image: one file in, result folder out. |
| `harness/prep_cfg.py` | Makes the shipped config loadable in batch mode. |
| `harness/prep_gcode.py` | Builds the firmware's input and maps its lines back to yours. |
| `harness/results.py` | Turns the trace into `accept.json`, `timeline.json`, `detail.json`. |
| `klippy_extras/hush_batch.py` | Klipper module: stands in for the missing hardware. Loaded in every run. |
| `klippy_extras/hush_tracer.py` | Klipper module: the passive observer. |
| `compare.py` | Firmware timeline against simulator timeline. |
| `experiments.sh`, `experiments.py` | The lever experiments behind EVIDENCE.md. |
| `matrix.sh`, `matrix.py` | The evidence matrix: Hush's output for every file, level and plan, checked with the firmware. |
| `matrix_hush.ts` | Runs Hush and `unhush` for the matrix (bun). |
| `evidence/` | The matrix's results, written by `matrix.sh`. |

## Credits and licence

Running the U1 firmware in Klipper batch mode was worked out by the **u1-dryrun** project (<https://github.com/DesignMaster-Solutions/u1-dryrun>, GPL-3.0). `Dockerfile`, `harness/prep_cfg.py`, `harness/prep_gcode.py` and `klippy_extras/hush_batch.py` are adapted from it; each names the original and what was changed in its header. `klippy_extras/hush_tracer.py` is new; it takes the idea of observing a run from an extras module from u1-dryrun and none of its code.

The firmware is Snapmaker's fork of [Klipper](https://www.klipper3d.org/) (GPL-3.0), fetched from Snapmaker's public repository at build time. It is not copied into this repository.

This folder is part of Hush and is licensed GPL-3.0-or-later.
