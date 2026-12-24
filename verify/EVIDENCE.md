# Evidence: what the firmware does with the lines Hush writes

Everything on this page was measured by running Snapmaker's `u1-klipper` at commit `ec74215dee209a47fcde0f5db42894fd1d4f2532` (firmware 2.2.0) in Klipper batch mode with the harness in this folder. Times are seconds of the firmware planner's `print_time`. Nothing here is a sound measurement, and heating takes zero time in batch mode. [README.md](README.md) lists everything batch mode leaves out.

To measure it again:

```bash
verify/experiments.sh            # prints the tables below
verify/experiments.sh --check    # fails if a table below no longer matches the firmware
```

The tables between `measured` markers are written by the script, not by hand. CI runs `--check` on every push. The variant files and raw results are in `verify/out/experiments/`.

Every file was run twice, with the tracer and without it. "Tracer on/off: identical" means the same end print time and the same step commands for all five boards in both runs.

## Summary

| Claim | Result on firmware 2.2.0 |
|---|---|
| `SET_VELOCITY_LIMIT VELOCITY=<cap>` before `T<n>` slows the firmware's own dock moves | **True.** Mean dock motion 3.04 s at 500 (stock), 3.29 s at 300, 3.89 s at 200, 4.55 s at 150. |
| `SET_MAX_Z_ACCEL A=200` is accepted and changes Z-hop time | **True.** 24 straight 0.4 mm hops spend 2.59 s in Z moves at 500 and 4.10 s at 200. |
| `SET_MAX_Z_VELOCITY V=15` is accepted and changes Z-hop time | **Accepted, but it changes nothing for a 0.4 mm hop.** The hop peaks at 14.2 mm/s, below the cap. |
| The slicer's `SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…` lines take effect | **True.** The firmware holds exactly those values and plans every XY move with them. |
| After `SM_PRINT_PREEXTRUDE_FILAMENT` the acceleration is 10000 again | **False.** After the call the acceleration is what it was before the call. Most calls do nothing at all. |
| Hush's output keeps every move in a quiet layer at or under the level's caps, in the firmware's own planner | **True in all 72 runs** of the 6 committed sample files (section 4): 0 of 1,836,663 planned moves over a cap, where 1,601,817 of the same moves are over it as sliced. Layers Hush leaves as sliced plan to the same time (3,535 compared). |
| Hush's time prediction matches the firmware's planner | **Within 0.008 %** on every whole print of section 4; the largest difference is 0.341 s of 5543.0 s. |

## 0. Real sliced files

Neither set of files is in this repository (`corpus/` is not committed), so the two tables in this section are not checked in CI. All 15 files: accepted, no errors, no unknown commands, and the traced and untraced runs agree on the end `print_time` to the last digit and on every step command.

### Third-party prints

Six U1 files sliced by other people with Snapmaker Orca 2.4.1 and 2.5.0-alpha and OrcaSlicer 2.4.2, unmodified. Command: `verify/verify.sh --prove-passive corpus/dryrun/*.gcode corpus/dryrun/*.3mf`.

| File | Lines | Layers | Tool changes | Firmware | Total (s) | `dockMotion` per tool change (s) | End `print_time`, traced and untraced | Step commands, both runs |
|---|---|---|---|---|---|---|---|---|
| bed-for-late-interface-orca-2.4.1.gcode | 121,057 | 60 | 2 | accepted | 1461.3798 | T0 to T1 2.9611, T1 to T0 3.1172 | 2456.414272005914 | 988,309 |
| helado-pipewrx-orca-2.4.1.gcode | 131,366 | 60 | 18 | accepted | 2209.4824 | T1 to T2 3.2918 (9 times), T2 to T1 3.4715 (9 times) | 3208.388464432505 | 1,094,421 |
| ring-orcaslicer-2.4.2.gcode | 24,317 | 15 | 0 | accepted | 5652.6621 | none | 6634.941565295512 | 922,153 |
| sign-orca-2.4.1.gcode | 39,532 | 15 | 15 | accepted | 7107.6293 | T0 to T1 3.0018 (8 times), T1 to T0 3.0763 (7 times) | 8103.445837081182 | 1,233,266 |
| tower-right-edge-orca-2.5.0-alpha.gcode | 39,644 | 15 | 15 | accepted | 7140.2089 | T0 to T1 3.8678 (8 times), T1 to T0 3.6765 (7 times) | 8136.119152467149 | 1,242,615 |
| tower-right-edge-orca-2.4.1.3mf | 39,496 | 15 | 15 | accepted | 7123.9568 | T0 to T1 3.8678 (8 times), T1 to T0 3.6765 (7 times) | 8120.232710093462 | 1,234,845 |

- `dockMotion` includes the travel from where the nozzle was, which is why it differs between files and directions.
- The first use of a toolhead adds an 11.496 s pre-extrude after the dock motion (20 mm purge, a 5 s fan dwell and nozzle cleaning moves; heating not counted). Every later tool change is dock motion only.
- The end `print_time` includes the harness's settle dwell before the file (see README). It is shown to full precision because the two runs have to agree to the last digit.

### Files sliced by this project

Nine files from `tools/slice` (Snapmaker Orca 2.4.3), as they were on 2026-12-21. Command: `verify/verify.sh --prove-passive corpus/hush/*.gcode`. Layer and tool-change counts match the slicer's own manifest for every file.

| File | Toolheads | Lines | Layers | Tool changes | Firmware | Total (s) | Slicer's estimate (s) | Mean `dockMotion` (s) | Step commands, both runs |
|---|---|---|---|---|---|---|---|---|---|
| box-1t-pla.gcode | 1 | 38,367 | 130 | 0 | accepted | 1091.200 | 1111 | none | 567,601 |
| box-1t-pla-normalhop.gcode | 1 | 38,390 | 130 | 0 | accepted | 1103.855 | 1111 | none | 555,038 |
| plate-1t-pla.gcode | 1 | 49,104 | 10 | 0 | accepted | 2002.467 | 2006 | none | 1,227,418 |
| tower-1t-pla.gcode | 1 | 59,893 | 500 | 0 | accepted | 2516.350 | 2510 | none | 852,657 |
| duo-2t-pla.gcode | 2 | 68,098 | 60 | 60 | accepted | 1886.392 | 2025 | 3.036 | 823,031 |
| duo-2t-pla-petg.gcode | 2 | 77,409 | 130 | 10 | accepted | 2015.816 | 2046 | 3.031 | 818,731 |
| quad-4t-pla.gcode | 4 | 97,614 | 40 | 120 | accepted | 3414.841 | 3623 | 3.285 | 1,302,042 |
| quad-4t-notower.gcode | 4 | 69,350 | 40 | 120 | accepted | 1775.432 | 1961 | 3.485 | 1,003,253 |
| long-4t-pla.gcode | 4 | 433,328 | 180 | 540 | accepted | 17604.066 | 18746 | 3.290 | 7,372,274 |

- The firmware total is planned motion from the first layer to `PRINT_END`. It has no heating and no start block, so it is not expected to equal the slicer's estimate. Single-toolhead files land within 2% of it; files with many tool changes come out 6 to 10% below it.
- `long-4t-pla.gcode` is a 4 h 53 min print with 540 tool changes over all four docks.

### Files with three or more toolheads

The first runs of files that use three or four toolheads never finished. The firmware lets two nozzles heat at once (`MAX_HEATING_EXTRUDERS = 2`, `klippy/extras/heaters.py` line 515) and makes a third wait until a thermistor reports one of them near its target. Batch mode has no thermistors, so the wait never ends. The harness now lifts that limit, and says so in `accept.json`. Heating takes zero time in batch mode in any case; on a printer the third nozzle starts heating later than the file asks. The fixture `four-toolheads.gcode` covers this in CI: six tool changes over all four docks, accepted, tracer on/off identical.

## 1. Dock speed

Fixture `tool-change-tower.gcode` (three tool changes). The line under test is added before each `T<n>`, and `SET_VELOCITY_LIMIT VELOCITY=500` after the pre-extrude call that follows it.

<!-- measured:dock -->
| Line added before each `T<n>` | Tool changes | Firmware `max_velocity` at `T<n>` | Fastest dock move (mm/s) | Mean `dockMotion` T0 to T1 (s) | Mean `dockMotion` T1 to T0 (s) | Mean `dockMotion` (s) | Against unmodified | File total (s) | Firmware | Tracer on/off |
|---|---|---|---|---|---|---|---|---|---|---|
| none | 3 | 500 | 400 | 3.002 | 3.118 | 3.041 | +0.000 s (+0%) | 84.230 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=500` | 3 | 500 | 400 | 3.002 | 3.118 | 3.041 | +0.000 s (+0%) | 84.230 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=300` | 3 | 300 | 300 | 3.246 | 3.370 | 3.287 | +0.246 s (+8%) | 84.969 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=200` | 3 | 200 | 200 | 3.833 | 4.011 | 3.893 | +0.852 s (+28%) | 86.786 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=150` | 3 | 150 | 150 | 4.471 | 4.712 | 4.552 | +1.511 s (+50%) | 88.920 | accepted | identical |
<!-- /measured:dock -->

- The cap reaches the firmware's own dock moves. They ask for 400 mm/s (`fast_move_speed` in `lava/printer.cfg`), and under a cap they cruise at the cap: 300, 200, 150. This is `velocity = min(speed, toolhead.max_velocity)` in `klippy/toolhead.py`, line 28.
- The slow dock moves (60 mm/s) and the grab move (10 mm/s) are below every cap and do not change. That is why cutting the top speed by 62% adds only 50% to the time.
- `VELOCITY=500` is the stock value and gives the same result as the unmodified file to the last digit.
- At 150 mm/s a tool change costs 1.51 s more.
- The dock moves always use an acceleration of 5000 mm/s² (`switch_accel`), whatever the file sets. See section 3.

The same experiment on a real sliced file with 15 tool changes (`verify/experiments.sh corpus/dryrun/sign-orca-2.4.1.gcode`; third-party file, not checked in CI):

<!-- measured:dock-real -->
| Line added before each `T<n>` | Tool changes | Firmware `max_velocity` at `T<n>` | Fastest dock move (mm/s) | Mean `dockMotion` T0 to T1 (s) | Mean `dockMotion` T1 to T0 (s) | Mean `dockMotion` (s) | Against unmodified | File total (s) | Firmware | Tracer on/off |
|---|---|---|---|---|---|---|---|---|---|---|
| none | 15 | 500 | 400 | 3.002 | 3.076 | 3.037 | +0.000 s (+0%) | 7107.629 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=500` | 15 | 500 | 400 | 3.002 | 3.076 | 3.037 | +0.000 s (+0%) | 7107.629 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=300` | 15 | 300 | 300 | 3.246 | 3.314 | 3.277 | +0.241 s (+8%) | 7111.244 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=200` | 15 | 200 | 200 | 3.833 | 3.927 | 3.877 | +0.841 s (+28%) | 7120.239 | accepted | identical |
| `SET_VELOCITY_LIMIT VELOCITY=150` | 15 | 150 | 150 | 4.471 | 4.600 | 4.531 | +1.495 s (+49%) | 7130.290 | accepted | identical |
<!-- /measured:dock-real -->

Capping all 15 tool changes at 150 mm/s makes this 1 h 58 min print 22.7 s longer.

## 2. Z acceleration and Z speed

Fixture `spiral-zhop.gcode`: 24 small islands per layer with a 0.4 mm hop before each. Layer 1 lifts with the slicer's spiral move, layer 2 with a straight lift.

<!-- measured:z -->
| Lines added before the first layer | Firmware `max_z_accel` | Firmware `max_z_velocity` | Layer 1, 24 spiral hops (s) | of which in moves that change Z (s) | Layer 2, 24 straight hops (s) | of which in moves that change Z (s) | Peak Z speed in a hop (mm/s) | File total (s) | Firmware | Tracer on/off |
|---|---|---|---|---|---|---|---|---|---|---|
| none | 500 | 30 | 24.453 | 4.875 | 22.186 | 2.590 | 14.2 | 127.538 | accepted | identical |
| `SET_MAX_Z_ACCEL A=200` | 200 | 30 | 27.026 | 7.438 | 23.694 | 4.095 | 9.0 | 135.699 | accepted | identical |
| `SET_MAX_Z_VELOCITY V=15` | 500 | 15 | 24.453 | 4.875 | 22.186 | 2.590 | 14.2 | 127.552 | accepted | identical |
| `SET_MAX_Z_ACCEL A=200`<br>`SET_MAX_Z_VELOCITY V=15` | 200 | 15 | 27.026 | 7.438 | 23.694 | 4.095 | 9.0 | 135.699 | accepted | identical |
| `SET_MAX_Z_VELOCITY V=5` | 500 | 5 | 25.278 | 5.700 | 23.821 | 4.225 | 5.0 | 132.647 | accepted | identical |
<!-- /measured:z -->

- **`SET_MAX_Z_ACCEL A=200`** is accepted and held by the firmware. For straight hops the time spent in Z moves goes from 2.590 s to 4.095 s, and the layer is 1.508 s longer: about 63 ms per hop (lift and drop). The peak Z speed in a hop falls from 14.2 to 9.0 mm/s. Spiral hops go from 4.875 s to 7.438 s.
- **`SET_MAX_Z_VELOCITY V=15`** is accepted and held, and the layer times do not change by a millisecond. A 0.4 mm hop at 500 mm/s² only reaches 14.2 mm/s, so a 15 mm/s cap never binds. The file total moves by 0.014 s because of one longer Z move at the start of the first layer.
- A Z move from rest peaks near √(acceleration × distance), which is 14.1 mm/s for 0.4 mm at 500 mm/s². So 15 mm/s binds only for a Z move longer than about 0.45 mm at 500 mm/s², or about 1.1 mm at 200 mm/s². This line is arithmetic, not a measurement.
- **`SET_MAX_Z_VELOCITY V=5`** was added to show the command does bind when it is below the peak: layer 2 goes from 22.186 s to 23.821 s.
- With both lines the result is the same as with `A=200` alone.

## 3. Acceleration

### 3.1 The slicer's lines take effect

Fixture `single-tool.gcode`, unmodified. For each value the slicer lines ask for: what the firmware held afterwards, and the acceleration of the XY moves it planned while that line was in force.

<!-- measured:accel-effect -->
| Slicer line | Times it changed the limit | Firmware `max_accel` and `max_accel_to_decel` after it | XY moves planned under it | Acceleration those moves were planned with (mm/s²) |
|---|---|---|---|---|
| `SET_VELOCITY_LIMIT ACCEL=500 ACCEL_TO_DECEL=250` | 3 | 500 and 250 | 27 | 500 |
| `SET_VELOCITY_LIMIT ACCEL=5000 ACCEL_TO_DECEL=2500` | 3 | 5000 and 2500 | 12 | 5000 |
| `SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000` | 6 | 10000 and 5000 | 80 | 10000 |
<!-- /measured:accel-effect -->

The same file with every slicer line above 2000 lowered to 2000 and its ratio kept, which is what an acceleration cap does:

<!-- measured:accel-cap -->
| File | Highest `ACCEL=` in the body | Layer 0 (s) | Layer 1 (s) | Layer 2 (s) | Layer 3 (s) | File total (s) | Firmware | Tracer on/off |
|---|---|---|---|---|---|---|---|---|
| unmodified | 10000 | 17.329 | 4.018 | 3.989 | 4.034 | 29.369 | accepted | identical |
| slicer lines capped at 2000 | 2000 | 17.619 | 6.607 | 6.583 | 6.639 | 37.447 | accepted | identical |
<!-- /measured:accel-cap -->

Layers 1 to 3 take 65% longer. This is a 40 mm square where nearly all the time is spent accelerating, so the size of the effect says nothing about a real print. Layer 0 already runs at 500 and changes only through its travel moves.

### 3.2 After a tool change the acceleration is not reset to 10000

Fixture `tool-change-tower.gcode`, unmodified. The first layer prints at 500 mm/s², the others at 10000.

<!-- measured:accel-reset-unmodified -->
| `T<n>` | Change | `max_accel` before `T<n>` | Acceleration of the dock moves | `max_accel` after `T<n>` | Pre-extrude call | Did it run? | Acceleration of its moves | `max_accel` before the call | `max_accel` after the call |
|---|---|---|---|---|---|---|---|---|---|
| start block | - | - | - | - | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0` (line 34) | yes, 12.926 s | 5000, 10000 | 10000 | 10000 |
| line 146 | T0 to T1 | 500 | 5000 | 500 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1` (line 147) | yes, 11.959 s | 500, 5000, 10000 | 500 | 500 |
| line 293 | T1 to T0 | 10000 | 5000 | 10000 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0` (line 294) | no, 0 s | - | 10000 | 10000 |
| line 459 | T0 to T1 | 10000 | 5000 | 10000 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1` (line 460) | no, 0 s | - | 10000 | 10000 |
<!-- /measured:accel-reset-unmodified -->

The same file with `SET_VELOCITY_LIMIT ACCEL=3000 ACCEL_TO_DECEL=1500` added before each `T<n>`:

<!-- measured:accel-reset -->
| `T<n>` | Change | `max_accel` before `T<n>` | Acceleration of the dock moves | `max_accel` after `T<n>` | Pre-extrude call | Did it run? | Acceleration of its moves | `max_accel` before the call | `max_accel` after the call |
|---|---|---|---|---|---|---|---|---|---|
| start block | - | - | - | - | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0` (line 34) | yes, 12.926 s | 5000, 10000 | 10000 | 10000 |
| line 147 | T0 to T1 | 3000 | 5000 | 3000 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1` (line 148) | yes, 11.560 s | 3000, 5000, 10000 | 3000 | 3000 |
| line 295 | T1 to T0 | 3000 | 5000 | 3000 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0` (line 296) | no, 0 s | - | 3000 | 3000 |
| line 462 | T0 to T1 | 3000 | 5000 | 3000 | `SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1` (line 463) | no, 0 s | - | 3000 | 3000 |
<!-- /measured:accel-reset -->

What the tables show:

1. **`T<n>` puts the acceleration back.** The dock moves run at 5000 (`switch_accel`, `klippy/kinematics/extruder.py` line 554), then the firmware restores the value from before: 500 stays 500, 3000 stays 3000.
2. **`SM_PRINT_PREEXTRUDE_FILAMENT` runs once per filament per print.** Later calls return at once: 0 s, no moves. In the fixture 2 of 4 calls run. In the 15 real files of section 0, 30 of 733 calls run: one per toolhead the file uses (one single-toolhead file has no such call). Source: `klippy/extras/print_stats.py`, lines 225 to 229.
3. **When it does run, it leaves the acceleration as it found it.** The macro contains `M204 S10000` (`lava/fluidd.cfg` line 1274), but it sits between `SAVE_GCODE_STATE NAME=preextrude` (line 1271) and `RESTORE_GCODE_STATE NAME=preextrude` (line 1290). Snapmaker's `klippy/extras/gcode_move.py` saves the acceleration in that state (line 290) and restores it (line 340). Measured: 500 before, 500 after; 3000 before, 3000 after. In all 733 calls in the real files the value after the call equals the value before.
4. **Inside the pre-extrude the file's cap does not hold.** Its first move, to the purge position, comes before the `M204` and uses the file's value (500 or 3000 above). The purge itself is an extruder-only move at the extruder's 5000. Every XY move after that runs at 10000 until the macro ends.

So, for a file that lowers acceleration for quiet:

- A cap written before a tool change is still in force after it. Writing it again after `SM_PRINT_PREEXTRUDE_FILAMENT` is harmless but not needed.
- The dock moves (5000) and the moves inside the first pre-extrude of each toolhead (10000) ignore the cap. A file cannot change either.
- What does reset acceleration every few lines is the slicer's own `SET_VELOCITY_LIMIT ACCEL=…` lines (section 3.1).

The same code is in every published release from 1.2.0 to 2.1.0 (`gcode_move.py` and the macro were read at each release commit). The figures above are from 2.2.0.

## 4. Hush's own output, run through the firmware

Every sample file in `fixtures/corpus/`, at each level (evening, night, silent) and with each plan (the whole print, quiet hours over the middle of the print, an A/B test, and every option at once), is run through Hush and then through the firmware with every planned move recorded. The checks are listed in [README.md](README.md#the-evidence-matrix). The cap check reads only the firmware's planned moves and the file's own layer and feature markers; it does not use Hush's simulator. This is the firmware's code on a PC, not a printer: no sound, no heat, no hardware.

One effect of batch mode had to be designed around. klippy reads the file 4096 bytes at a time, and right after the firmware has waited (the start block, a toolhead's first-use pre-extrude) the planned time of the next layer depends on where those reads fall. Hush's header moves every later byte, so the first layer of an output can differ from the input by a few hundredths of a second without any line in it being changed: 136 bytes of comments added to the header of `box-1t-pla.gcode` changed its first layer from 79.8894 s to 79.8651 s, and exactly 4096 bytes changed nothing. The check for unchanged layers therefore compares the output with the input laid out byte for byte like the output, not with the input itself, and requires every layer that is not next to a quiet one to match to 0.00011 s. The simulator does not model the effect; almost all of its per-layer error below is in the first layer.

<!-- matrix:fixtures -->
Written by `bash verify/matrix.sh`; do not edit by hand. Rows: `verify/evidence/matrix.json`.

Engine: the working tree at `v0.2.0-159-g0524177`, Hush version 0.4.0, format 2. Firmware: u1-klipper `ec74215dee209a47fcde0f5db42894fd1d4f2532` in batch mode, which is the firmware's code on a PC, not a printer: no sound, no heat, no hardware.

| | |
|---|---|
| Files | 6 |
| Runs (file or plate × 3 levels × 4 plans) | 72 |
| Accepted by the firmware, no error, no unknown command | 72 |
| Largest simulator error, whole print | -0.342 s (-0.006 %) of 5543.0 s, quad-4t-pla.gcode silent whole print |
| Largest simulator error in per cent, whole print | -0.008 % (-0.087 s of 1124.6 s), box-1t-pla-normalhop.gcode evening quiet hours |
| Largest simulator error, one layer of 5 s or more | -0.110 % (-0.0877 s), layer 0 of box-1t-pla.gcode evening quiet hours |
| Planned moves in quiet layers checked against the caps | 1,836,663 |
| Moves in the same layers of the input that break the caps | 1,601,817 |
| Moves there that ask for a speed to avoid (plan "every option") | 52,388 |
| Cap violations in Hush's output, speeds to avoid included | 0 |
| Normal layers timed against the input | 3,535, 0 different |
| `unhush` gives back the input byte for byte | 72 of 72 |
| `.gcode.3mf`: `.md5` matches, other members untouched | 24 of 24 |
| Failed runs | 0 |

Time cost of a whole quiet print: firmware planner time from the first layer to `PRINT_END`, heating not counted.

| File | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| box-1t-pla-normalhop.gcode | 18 min 24 s | 20 min 37 s (+12.1 %) | 24 min 57 s (+35.6 %) | 33 min 06 s (+79.9 %) |
| box-1t-pla.gcode | 18 min 11 s | 20 min 16 s (+11.5 %) | 24 min 32 s (+34.9 %) | 32 min 39 s (+79.5 %) |
| box-1t-pla.gcode.3mf | 18 min 11 s | 20 min 16 s (+11.5 %) | 24 min 32 s (+34.9 %) | 32 min 39 s (+79.5 %) |
| duo-2t-pla-petg.gcode | 33 min 36 s | 36 min 54 s (+9.8 %) | 43 min 14 s (+28.7 %) | 55 min 42 s (+65.8 %) |
| quad-4t-pla.gcode | 56 min 55 s | 1 h 02 min (+10.5 %) | 1 h 13 min (+29.9 %) | 1 h 32 min (+62.3 %) |
| quad-4t-pla.gcode.3mf | 56 min 55 s | 1 h 02 min (+10.5 %) | 1 h 13 min (+29.9 %) | 1 h 32 min (+62.3 %) |

| File | Level | Plan | Quiet layers | Firmware | Firmware total (s) | Simulator error | Moves checked | Breaking the caps in the input | Violations | Normal layers equal | unhush | Result |
|---|---|---|---:|---|---:|---:|---:|---:|---:|---|---|---|
| box-1t-pla-normalhop.gcode | evening | whole print | 130 of 130 | accepted | 1237.138 | -0.080 s (-0.006 %) | 25,795 | 16,960 | 0 | none left | identical | pass |
| box-1t-pla-normalhop.gcode | evening | quiet hours | 3 of 130 | accepted | 1124.624 | -0.087 s (-0.008 %) | 2,713 | 2,023 | 0 | 125 of 125 | identical | pass |
| box-1t-pla-normalhop.gcode | evening | A/B test | 78 of 130 | accepted | 1169.006 | -0.087 s (-0.007 %) | 11,432 | 7,903 | 0 | 43 of 43 | identical | pass |
| box-1t-pla-normalhop.gcode | evening | every option | 28 of 130 | accepted | 1225.562 | -0.079 s (-0.006 %) | 13,503 | 9,887 | 0 | 100 of 100 | identical | pass |
| box-1t-pla-normalhop.gcode | night | whole print | 130 of 130 | accepted | 1496.908 | -0.004 s (-0.000 %) | 25,795 | 23,699 | 0 | none left | identical | pass |
| box-1t-pla-normalhop.gcode | night | quiet hours | 3 of 130 | accepted | 1161.757 | -0.085 s (-0.007 %) | 2,713 | 2,072 | 0 | 125 of 125 | identical | pass |
| box-1t-pla-normalhop.gcode | night | A/B test | 65 of 130 | accepted | 1250.349 | -0.087 s (-0.007 %) | 9,394 | 9,136 | 0 | 55 of 55 | identical | pass |
| box-1t-pla-normalhop.gcode | night | every option | 23 of 130 | accepted | 1365.138 | -0.079 s (-0.006 %) | 12,466 | 9,130 | 0 | 105 of 105 | identical | pass |
| box-1t-pla-normalhop.gcode | silent | whole print | 130 of 130 | accepted | 1986.025 | -0.004 s (-0.000 %) | 25,795 | 24,819 | 0 | none left | identical | pass |
| box-1t-pla-normalhop.gcode | silent | quiet hours | 2 of 130 | accepted | 1201.847 | -0.085 s (-0.007 %) | 1,870 | 1,588 | 0 | 126 of 126 | identical | pass |
| box-1t-pla-normalhop.gcode | silent | A/B test | 65 of 130 | accepted | 1405.610 | -0.088 s (-0.006 %) | 8,911 | 8,796 | 0 | 54 of 54 | identical | pass |
| box-1t-pla-normalhop.gcode | silent | every option | 32 of 130 | accepted | 1196.432 | -0.079 s (-0.007 %) | 13,929 | 12,443 | 0 | 96 of 96 | identical | pass |
| box-1t-pla.gcode | evening | whole print | 130 of 130 | accepted | 1216.447 | -0.079 s (-0.007 %) | 26,659 | 17,824 | 0 | none left | identical | pass |
| box-1t-pla.gcode | evening | quiet hours | 5 of 130 | accepted | 1111.534 | -0.088 s (-0.008 %) | 2,777 | 2,077 | 0 | 123 of 123 | identical | pass |
| box-1t-pla.gcode | evening | A/B test | 76 of 130 | accepted | 1152.407 | -0.088 s (-0.008 %) | 11,717 | 8,317 | 0 | 45 of 45 | identical | pass |
| box-1t-pla.gcode | evening | every option | 30 of 130 | accepted | 1210.879 | -0.079 s (-0.007 %) | 13,823 | 10,170 | 0 | 98 of 98 | identical | pass |
| box-1t-pla.gcode | night | whole print | 130 of 130 | accepted | 1471.762 | -0.004 s (-0.000 %) | 26,659 | 24,563 | 0 | none left | identical | pass |
| box-1t-pla.gcode | night | quiet hours | 3 of 130 | accepted | 1147.747 | -0.087 s (-0.008 %) | 2,701 | 2,060 | 0 | 125 of 125 | identical | pass |
| box-1t-pla.gcode | night | A/B test | 65 of 130 | accepted | 1233.562 | -0.088 s (-0.007 %) | 9,738 | 9,480 | 0 | 55 of 55 | identical | pass |
| box-1t-pla.gcode | night | every option | 23 of 130 | accepted | 1347.274 | -0.079 s (-0.006 %) | 12,596 | 9,260 | 0 | 105 of 105 | identical | pass |
| box-1t-pla.gcode | silent | whole print | 130 of 130 | accepted | 1958.676 | -0.004 s (-0.000 %) | 26,659 | 25,683 | 0 | none left | identical | pass |
| box-1t-pla.gcode | silent | quiet hours | 2 of 130 | accepted | 1188.510 | -0.087 s (-0.007 %) | 1,868 | 1,586 | 0 | 126 of 126 | identical | pass |
| box-1t-pla.gcode | silent | A/B test | 65 of 130 | accepted | 1388.414 | -0.087 s (-0.006 %) | 9,346 | 9,230 | 0 | 54 of 54 | identical | pass |
| box-1t-pla.gcode | silent | every option | 34 of 130 | accepted | 1179.629 | -0.080 s (-0.007 %) | 14,285 | 12,892 | 0 | 94 of 94 | identical | pass |
| box-1t-pla.gcode.3mf | evening | whole print | 130 of 130 | accepted | 1216.447 | -0.079 s (-0.007 %) | 26,659 | 17,824 | 0 | none left | identical | pass |
| box-1t-pla.gcode.3mf | evening | quiet hours | 5 of 130 | accepted | 1111.534 | -0.088 s (-0.008 %) | 2,777 | 2,077 | 0 | 123 of 123 | identical | pass |
| box-1t-pla.gcode.3mf | evening | A/B test | 76 of 130 | accepted | 1152.407 | -0.088 s (-0.008 %) | 11,717 | 8,317 | 0 | 45 of 45 | identical | pass |
| box-1t-pla.gcode.3mf | evening | every option | 30 of 130 | accepted | 1210.879 | -0.079 s (-0.007 %) | 13,823 | 10,170 | 0 | 98 of 98 | identical | pass |
| box-1t-pla.gcode.3mf | night | whole print | 130 of 130 | accepted | 1471.762 | -0.004 s (-0.000 %) | 26,659 | 24,563 | 0 | none left | identical | pass |
| box-1t-pla.gcode.3mf | night | quiet hours | 3 of 130 | accepted | 1147.747 | -0.087 s (-0.008 %) | 2,701 | 2,060 | 0 | 125 of 125 | identical | pass |
| box-1t-pla.gcode.3mf | night | A/B test | 65 of 130 | accepted | 1233.562 | -0.088 s (-0.007 %) | 9,738 | 9,480 | 0 | 55 of 55 | identical | pass |
| box-1t-pla.gcode.3mf | night | every option | 23 of 130 | accepted | 1347.274 | -0.079 s (-0.006 %) | 12,596 | 9,260 | 0 | 105 of 105 | identical | pass |
| box-1t-pla.gcode.3mf | silent | whole print | 130 of 130 | accepted | 1958.676 | -0.004 s (-0.000 %) | 26,659 | 25,683 | 0 | none left | identical | pass |
| box-1t-pla.gcode.3mf | silent | quiet hours | 2 of 130 | accepted | 1188.510 | -0.087 s (-0.007 %) | 1,868 | 1,586 | 0 | 126 of 126 | identical | pass |
| box-1t-pla.gcode.3mf | silent | A/B test | 65 of 130 | accepted | 1388.414 | -0.087 s (-0.006 %) | 9,346 | 9,230 | 0 | 54 of 54 | identical | pass |
| box-1t-pla.gcode.3mf | silent | every option | 34 of 130 | accepted | 1179.629 | -0.080 s (-0.007 %) | 14,285 | 12,892 | 0 | 94 of 94 | identical | pass |
| duo-2t-pla-petg.gcode | evening | whole print | 130 of 130 | accepted | 2213.714 | -0.023 s (-0.001 %) | 61,518 | 52,572 | 0 | none left | identical | pass |
| duo-2t-pla-petg.gcode | evening | quiet hours | 17 of 130 | accepted | 2042.671 | -0.010 s (-0.001 %) | 10,244 | 9,589 | 0 | 111 of 111 | identical | pass |
| duo-2t-pla-petg.gcode | evening | A/B test | 62 of 130 | accepted | 2101.701 | -0.019 s (-0.001 %) | 26,222 | 22,603 | 0 | 51 of 51 | identical | pass |
| duo-2t-pla-petg.gcode | evening | every option | 48 of 130 | accepted | 2212.443 | -0.038 s (-0.002 %) | 36,560 | 32,777 | 0 | 80 of 80 | identical | pass |
| duo-2t-pla-petg.gcode | night | whole print | 130 of 130 | accepted | 2594.019 | -0.040 s (-0.002 %) | 61,518 | 59,312 | 0 | none left | identical | pass |
| duo-2t-pla-petg.gcode | night | quiet hours | 15 of 130 | accepted | 2077.992 | -0.011 s (-0.001 %) | 8,966 | 8,390 | 0 | 113 of 113 | identical | pass |
| duo-2t-pla-petg.gcode | night | A/B test | 61 of 130 | accepted | 2264.048 | -0.011 s (-0.000 %) | 25,936 | 25,273 | 0 | 53 of 53 | identical | pass |
| duo-2t-pla-petg.gcode | night | every option | 36 of 130 | accepted | 2429.038 | -0.010 s (-0.000 %) | 28,123 | 24,501 | 0 | 92 of 92 | identical | pass |
| duo-2t-pla-petg.gcode | silent | whole print | 130 of 130 | accepted | 3341.937 | -0.063 s (-0.002 %) | 61,518 | 60,435 | 0 | none left | identical | pass |
| duo-2t-pla-petg.gcode | silent | quiet hours | 11 of 130 | accepted | 2132.647 | -0.010 s (-0.000 %) | 6,535 | 6,333 | 0 | 117 of 117 | identical | pass |
| duo-2t-pla-petg.gcode | silent | A/B test | 62 of 130 | accepted | 2486.982 | -0.011 s (-0.000 %) | 23,607 | 23,440 | 0 | 53 of 53 | identical | pass |
| duo-2t-pla-petg.gcode | silent | every option | 48 of 130 | accepted | 2178.895 | -0.019 s (-0.001 %) | 36,560 | 35,138 | 0 | 80 of 80 | identical | pass |
| quad-4t-pla.gcode | evening | whole print | 40 of 40 | accepted | 3775.023 | -0.310 s (-0.008 %) | 78,550 | 58,606 | 0 | none left | identical | pass |
| quad-4t-pla.gcode | evening | quiet hours | 7 of 40 | accepted | 3470.154 | -0.111 s (-0.003 %) | 12,117 | 9,149 | 0 | 31 of 31 | identical | pass |
| quad-4t-pla.gcode | evening | A/B test | 18 of 40 | accepted | 3558.484 | -0.102 s (-0.003 %) | 33,091 | 24,539 | 0 | 4 of 4 | identical | pass |
| quad-4t-pla.gcode | evening | every option | 24 of 40 | accepted | 3792.120 | -0.102 s (-0.003 %) | 43,086 | 37,278 | 0 | 14 of 14 | identical | pass |
| quad-4t-pla.gcode | night | whole print | 40 of 40 | accepted | 4436.374 | -0.320 s (-0.007 %) | 78,550 | 73,964 | 0 | none left | identical | pass |
| quad-4t-pla.gcode | night | quiet hours | 6 of 40 | accepted | 3544.321 | -0.111 s (-0.003 %) | 10,386 | 7,852 | 0 | 32 of 32 | identical | pass |
| quad-4t-pla.gcode | night | A/B test | 17 of 40 | accepted | 3808.362 | -0.104 s (-0.003 %) | 30,639 | 30,138 | 0 | 5 of 5 | identical | pass |
| quad-4t-pla.gcode | night | every option | 21 of 40 | accepted | 4140.309 | -0.102 s (-0.002 %) | 37,896 | 29,056 | 0 | 17 of 17 | identical | pass |
| quad-4t-pla.gcode | silent | whole print | 40 of 40 | accepted | 5542.991 | -0.342 s (-0.006 %) | 78,550 | 75,440 | 0 | none left | identical | pass |
| quad-4t-pla.gcode | silent | quiet hours | 6 of 40 | accepted | 3672.541 | -0.111 s (-0.003 %) | 10,386 | 7,855 | 0 | 32 of 32 | identical | pass |
| quad-4t-pla.gcode | silent | A/B test | 17 of 40 | accepted | 4224.601 | -0.104 s (-0.002 %) | 30,639 | 30,146 | 0 | 5 of 5 | identical | pass |
| quad-4t-pla.gcode | silent | every option | 25 of 40 | accepted | 3758.136 | -0.102 s (-0.003 %) | 44,802 | 39,334 | 0 | 13 of 13 | identical | pass |
| quad-4t-pla.gcode.3mf | evening | whole print | 40 of 40 | accepted | 3775.023 | -0.310 s (-0.008 %) | 78,550 | 58,606 | 0 | none left | identical | pass |
| quad-4t-pla.gcode.3mf | evening | quiet hours | 7 of 40 | accepted | 3470.154 | -0.111 s (-0.003 %) | 12,117 | 9,149 | 0 | 31 of 31 | identical | pass |
| quad-4t-pla.gcode.3mf | evening | A/B test | 18 of 40 | accepted | 3558.484 | -0.102 s (-0.003 %) | 33,091 | 24,539 | 0 | 4 of 4 | identical | pass |
| quad-4t-pla.gcode.3mf | evening | every option | 24 of 40 | accepted | 3792.120 | -0.102 s (-0.003 %) | 43,086 | 37,278 | 0 | 14 of 14 | identical | pass |
| quad-4t-pla.gcode.3mf | night | whole print | 40 of 40 | accepted | 4436.374 | -0.320 s (-0.007 %) | 78,550 | 73,964 | 0 | none left | identical | pass |
| quad-4t-pla.gcode.3mf | night | quiet hours | 6 of 40 | accepted | 3544.321 | -0.111 s (-0.003 %) | 10,386 | 7,852 | 0 | 32 of 32 | identical | pass |
| quad-4t-pla.gcode.3mf | night | A/B test | 17 of 40 | accepted | 3808.362 | -0.104 s (-0.003 %) | 30,639 | 30,138 | 0 | 5 of 5 | identical | pass |
| quad-4t-pla.gcode.3mf | night | every option | 21 of 40 | accepted | 4140.309 | -0.102 s (-0.002 %) | 37,896 | 29,056 | 0 | 17 of 17 | identical | pass |
| quad-4t-pla.gcode.3mf | silent | whole print | 40 of 40 | accepted | 5542.991 | -0.342 s (-0.006 %) | 78,550 | 75,440 | 0 | none left | identical | pass |
| quad-4t-pla.gcode.3mf | silent | quiet hours | 6 of 40 | accepted | 3672.541 | -0.111 s (-0.003 %) | 10,386 | 7,855 | 0 | 32 of 32 | identical | pass |
| quad-4t-pla.gcode.3mf | silent | A/B test | 17 of 40 | accepted | 4224.601 | -0.104 s (-0.002 %) | 30,639 | 30,146 | 0 | 5 of 5 | identical | pass |
| quad-4t-pla.gcode.3mf | silent | every option | 25 of 40 | accepted | 3758.136 | -0.102 s (-0.003 %) | 44,802 | 39,334 | 0 | 13 of 13 | identical | pass |
<!-- /matrix:fixtures -->

### Older firmware

An owner who has not updated has an older planner and other macros. `--firmware` builds that release and runs the same matrix on it.

<!-- matrix:firmwares -->
Written by `bash verify/matrix.sh --firmware <version>`; do not edit by hand. The same files, levels, plans and checks as above, on the code of each release.

| Firmware | Commit | Runs | Accepted | Moves checked | Cap violations | Largest simulator error, whole print | `unhush` identical | Failed runs |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 2.2.0 | `ec74215d` | 72 | 72 | 1,836,663 | 0 | -0.008 % | 72 | 0 |
| 2.1.0 | `7ac453b5` | 72 | 72 | 1,836,663 | 0 | -0.008 % | 72 | 0 |
| 2.0.0 | `93cb12fa` | 72 | 72 | 1,836,663 | 0 | -0.008 % | 72 | 0 |
| 1.6.0 | `10f2f697` | 72 | 72 | 1,836,663 | 0 | -0.008 % | 72 | 0 |
<!-- /matrix:firmwares -->

### Every check can fail

<!-- matrix:prove-checks -->
Written by `bash verify/matrix.sh --prove-checks`; do not edit by hand. Each row takes Hush's night quiet-hours output of `fixtures/corpus/box-1t-pla.gcode.3mf`, breaks it in one way, and runs every check of the matrix on it. Edits carry Hush's marks where that keeps `unhush` exact, and the `.md5` member is rewritten for every edit but the one aimed at it, so each defect is seen by the check it is aimed at.

| Defect | What was done to the file | Check that has to fail | Checks that failed | Caught |
|---|---|---|---|---|
| unbroken | Hush's output as written | none (control) | none | yes |
| unknown command | a command the firmware does not know, in the first quiet layer | firmware | firmware, caps | yes |
| travel too fast | the sliced F put back on the travel moves of the first quiet layer | caps | caps | yes |
| acceleration too high | ACCEL=10000 on every acceleration line of the first quiet layer | caps | caps | yes |
| Z acceleration too high | SET_MAX_Z_ACCEL A=500 at the start of the first quiet layer | caps | caps | yes |
| normal layer slowed | SET_VELOCITY_LIMIT VELOCITY=40 over normal layer 32 | normal layers | normal layers | yes |
| move in the start block | a travel move marked as Hush's before the first layer | hush lines | hush lines, normal layers | yes |
| coordinate changed | X of one extrusion in the first quiet layer moved by 0.001 mm, without a mark | unhush | normal layers, unhush | yes |
| simulator 3 % slow | every layer of the simulator's timeline 3 % longer | timing | timing | yes |
| wrong .md5 | the .md5 member of the plate replaced by zeros | container | container | yes |
| whole print as quiet hours | the whole-print output checked against the quiet-hours plan | plan | plan, normal layers | yes |
| unbroken, every option | Hush's output with every option, as written | none (control) | none | yes |
| a speed to avoid | with every option: one travel asked for inside a speed to avoid, under the travel limit | caps | caps | yes |
<!-- /matrix:prove-checks -->

### Files sliced by this project and third-party files

`corpus/` is not committed, so this table is not checked in CI.

<!-- matrix:corpus -->
Written by `bash verify/matrix.sh --corpus`; do not edit by hand. Rows: `verify/evidence/matrix-corpus.json`.

Engine: the working tree at `v0.2.0-157-g0ec3500-dirty`, Hush version 0.4.0, format 2. Firmware: u1-klipper `ec74215dee209a47fcde0f5db42894fd1d4f2532` in batch mode, which is the firmware's code on a PC, not a printer: no sound, no heat, no hardware.

| | |
|---|---|
| Files | 57 |
| Runs (file or plate × 3 levels × 4 plans) | 696 |
| Accepted by the firmware, no error, no unknown command | 696 |
| Largest simulator error, whole print | -0.420 s (-0.022 %) of 1872.7 s, quad-4t-notower.gcode night quiet hours |
| Largest simulator error in per cent, whole print | -0.068 % (-0.315 s of 462.2 s), pair-1t-pla-byobject.gcode silent A/B test |
| Largest simulator error, one layer of 5 s or more | -2.963 % (-0.2548 s), layer 79 of pair-1t-pla-byobject.gcode evening whole print |
| Planned moves in quiet layers checked against the caps | 13,972,139 |
| Moves in the same layers of the input that break the caps | 11,956,530 |
| Moves there that ask for a speed to avoid (plan "every option") | 370,891 |
| Cap violations in Hush's output, speeds to avoid included | 0 |
| Normal layers timed against the input | 31,119, 0 different |
| `unhush` gives back the input byte for byte | 696 of 696 |
| `.gcode.3mf`: `.md5` matches, other members untouched | 336 of 336 |
| Failed runs | 0 |

Time cost of a whole quiet print: firmware planner time from the first layer to `PRINT_END`, heating not counted.

| File | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| bed-for-late-interface-orca-2.4.1.gcode | 24 min 21 s | 28 min 03 s (+15.1 %) | 34 min 13 s (+40.5 %) | 44 min 12 s (+81.5 %) |
| box-1t-pla-normalhop.gcode | 18 min 24 s | 20 min 37 s (+12.1 %) | 24 min 57 s (+35.6 %) | 33 min 06 s (+79.9 %) |
| box-1t-pla-normalhop.gcode.3mf | 18 min 24 s | 20 min 37 s (+12.1 %) | 24 min 57 s (+35.6 %) | 33 min 06 s (+79.9 %) |
| box-1t-pla.gcode | 18 min 11 s | 20 min 16 s (+11.5 %) | 24 min 32 s (+34.9 %) | 32 min 39 s (+79.5 %) |
| box-1t-pla.gcode.3mf | 18 min 11 s | 20 min 16 s (+11.5 %) | 24 min 32 s (+34.9 %) | 32 min 39 s (+79.5 %) |
| boxes-1t-pla.gcode | 31 min 32 s | 36 min 45 s (+16.5 %) | 46 min 59 s (+49.0 %) | 1 h 05 min (+107.9 %) |
| boxes-1t-pla.gcode.3mf | 31 min 32 s | 36 min 45 s (+16.5 %) | 46 min 59 s (+49.0 %) | 1 h 05 min (+107.9 %) |
| cup-1t-pla-vase.gcode | 10 min 59 s | 11 min 03 s (+0.7 %) | 11 min 14 s (+2.2 %) | 11 min 39 s (+6.0 %) |
| cup-1t-pla-vase.gcode.3mf | 10 min 59 s | 11 min 03 s (+0.7 %) | 11 min 14 s (+2.2 %) | 11 min 39 s (+6.0 %) |
| duo-2t-pla-petg.gcode | 33 min 36 s | 36 min 54 s (+9.8 %) | 43 min 14 s (+28.7 %) | 55 min 42 s (+65.8 %) |
| duo-2t-pla-petg.gcode.3mf | 33 min 36 s | 36 min 54 s (+9.8 %) | 43 min 14 s (+28.7 %) | 55 min 42 s (+65.8 %) |
| duo-2t-pla.gcode | 31 min 26 s | 34 min 57 s (+11.2 %) | 42 min 05 s (+33.8 %) | 54 min 49 s (+74.4 %) |
| duo-2t-pla.gcode.3mf | 31 min 26 s | 34 min 57 s (+11.2 %) | 42 min 05 s (+33.8 %) | 54 min 49 s (+74.4 %) |
| helado-pipewrx-orca-2.4.1.gcode | 36 min 49 s | 38 min 54 s (+5.6 %) | 50 min 15 s (+36.5 %) | 1 h 14 min (+101.1 %) |
| long-4t-pla.gcode | 4 h 53 min | 5 h 27 min (+11.7 %) | 6 h 39 min (+36.3 %) | 8 h 47 min (+79.6 %) |
| long-4t-pla.gcode.3mf | 4 h 53 min | 5 h 27 min (+11.7 %) | 6 h 39 min (+36.3 %) | 8 h 47 min (+79.6 %) |
| mini-1t-abs.gcode | 12 min 41 s | 13 min 14 s (+4.3 %) | 14 min 10 s (+11.6 %) | 16 min 05 s (+26.7 %) |
| mini-1t-abs.gcode.3mf | 12 min 41 s | 13 min 14 s (+4.3 %) | 14 min 10 s (+11.6 %) | 16 min 05 s (+26.7 %) |
| mini-1t-asa.gcode | 12 min 39 s | 13 min 11 s (+4.3 %) | 14 min 06 s (+11.6 %) | 15 min 59 s (+26.4 %) |
| mini-1t-asa.gcode.3mf | 12 min 39 s | 13 min 11 s (+4.3 %) | 14 min 06 s (+11.6 %) | 15 min 59 s (+26.4 %) |
| mini-1t-pla-012.gcode | 14 min 08 s | 14 min 49 s (+4.9 %) | 16 min 40 s (+18.0 %) | 20 min 19 s (+43.7 %) |
| mini-1t-pla-012.gcode.3mf | 14 min 08 s | 14 min 49 s (+4.9 %) | 16 min 40 s (+18.0 %) | 20 min 19 s (+43.7 %) |
| mini-1t-pla-028.gcode | 6 min 27 s | 7 min 02 s (+9.2 %) | 8 min 06 s (+25.7 %) | 10 min 17 s (+59.4 %) |
| mini-1t-pla-028.gcode.3mf | 6 min 27 s | 7 min 02 s (+9.2 %) | 8 min 06 s (+25.7 %) | 10 min 17 s (+59.4 %) |
| mini-1t-pla-06nozzle.gcode | 5 min 19 s | 5 min 40 s (+6.6 %) | 6 min 16 s (+18.0 %) | 7 min 30 s (+41.2 %) |
| mini-1t-pla-06nozzle.gcode.3mf | 5 min 19 s | 5 min 40 s (+6.6 %) | 6 min 16 s (+18.0 %) | 7 min 30 s (+41.2 %) |
| mini-1t-pla-arc.gcode | 8 min 08 s | 8 min 55 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-pla-arc.gcode.3mf | 8 min 08 s | 8 min 55 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-pla-fuzzy.gcode | 9 min 11 s | 10 min 01 s (+9.1 %) | 12 min 16 s (+33.6 %) | 15 min 57 s (+73.6 %) |
| mini-1t-pla-fuzzy.gcode.3mf | 9 min 11 s | 10 min 01 s (+9.1 %) | 12 min 16 s (+33.6 %) | 15 min 57 s (+73.6 %) |
| mini-1t-pla-hq.gcode | 9 min 16 s | 9 min 39 s (+4.1 %) | 10 min 48 s (+16.5 %) | 13 min 14 s (+42.7 %) |
| mini-1t-pla-hq.gcode.3mf | 9 min 16 s | 9 min 39 s (+4.1 %) | 10 min 48 s (+16.5 %) | 13 min 14 s (+42.7 %) |
| mini-1t-pla-ironing.gcode | 10 min 15 s | 11 min 05 s (+8.0 %) | 12 min 34 s (+22.5 %) | 15 min 24 s (+50.2 %) |
| mini-1t-pla-ironing.gcode.3mf | 10 min 15 s | 11 min 05 s (+8.0 %) | 12 min 34 s (+22.5 %) | 15 min 24 s (+50.2 %) |
| mini-1t-pla-timelapse.gcode | 8 min 09 s | 8 min 56 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-pla-timelapse.gcode.3mf | 8 min 09 s | 8 min 56 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-pla.gcode | 8 min 09 s | 8 min 56 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-pla.gcode.3mf | 8 min 09 s | 8 min 56 s (+9.6 %) | 10 min 19 s (+26.8 %) | 13 min 00 s (+59.7 %) |
| mini-1t-tpu.gcode | 14 min 31 s | 15 min 04 s (+3.7 %) | 15 min 58 s (+10.0 %) | 17 min 52 s (+23.1 %) |
| mini-1t-tpu.gcode.3mf | 14 min 31 s | 15 min 04 s (+3.7 %) | 15 min 58 s (+10.0 %) | 17 min 52 s (+23.1 %) |
| pair-1t-pla-byobject.gcode | 6 min 39 s | 7 min 01 s (+5.5 %) | 7 min 37 s (+14.5 %) | 8 min 52 s (+33.3 %) |
| pair-1t-pla-byobject.gcode.3mf | 6 min 39 s | 7 min 01 s (+5.5 %) | 7 min 37 s (+14.5 %) | 8 min 52 s (+33.3 %) |
| pair-2t-pla-2plates.gcode.3mf plate_1.gcode | 8 min 09 s | 8 min 56 s (+9.6 %) | 10 min 20 s (+26.8 %) | 13 min 01 s (+59.8 %) |
| pair-2t-pla-2plates.gcode.3mf plate_2.gcode | 16 min 16 s | 17 min 52 s (+9.8 %) | 20 min 48 s (+27.8 %) | 25 min 45 s (+58.3 %) |
| plate-1t-pla.gcode | 33 min 22 s | 38 min 19 s (+14.8 %) | 47 min 33 s (+42.5 %) | 1 h 04 min (+92.0 %) |
| plate-1t-pla.gcode.3mf | 33 min 22 s | 38 min 19 s (+14.8 %) | 47 min 33 s (+42.5 %) | 1 h 04 min (+92.0 %) |
| quad-4t-notower.gcode | 29 min 35 s | 34 min 04 s (+15.1 %) | 42 min 52 s (+44.9 %) | 56 min 02 s (+89.3 %) |
| quad-4t-notower.gcode.3mf | 29 min 35 s | 34 min 04 s (+15.1 %) | 42 min 52 s (+44.9 %) | 56 min 02 s (+89.3 %) |
| quad-4t-pla.gcode | 56 min 55 s | 1 h 02 min (+10.5 %) | 1 h 13 min (+29.9 %) | 1 h 32 min (+62.3 %) |
| quad-4t-pla.gcode.3mf | 56 min 55 s | 1 h 02 min (+10.5 %) | 1 h 13 min (+29.9 %) | 1 h 32 min (+62.3 %) |
| ring-orcaslicer-2.4.2.gcode | 1 h 34 min | 1 h 36 min (+2.9 %) | 1 h 59 min (+26.3 %) | 3 h 01 min (+92.6 %) |
| sign-orca-2.4.1.gcode | 1 h 58 min | 2 h 02 min (+3.1 %) | 2 h 29 min (+26.0 %) | 3 h 45 min (+90.1 %) |
| tee-2t-pla-tree.gcode | 11 min 01 s | 12 min 08 s (+10.1 %) | 14 min 06 s (+28.0 %) | 17 min 39 s (+60.2 %) |
| tee-2t-pla-tree.gcode.3mf | 11 min 01 s | 12 min 08 s (+10.1 %) | 14 min 06 s (+28.0 %) | 17 min 39 s (+60.2 %) |
| tower-1t-pla.gcode | 41 min 56 s | 44 min 42 s (+6.6 %) | 48 min 30 s (+15.7 %) | 55 min 42 s (+32.8 %) |
| tower-1t-pla.gcode.3mf | 41 min 56 s | 44 min 42 s (+6.6 %) | 48 min 30 s (+15.7 %) | 55 min 42 s (+32.8 %) |
| tower-right-edge-orca-2.4.1.3mf | 1 h 58 min | 2 h 02 min (+3.2 %) | 2 h 29 min (+26.2 %) | 3 h 46 min (+90.4 %) |
| tower-right-edge-orca-2.5.0-alpha.gcode | 1 h 59 min | 2 h 02 min (+3.3 %) | 2 h 30 min (+26.2 %) | 3 h 46 min (+90.4 %) |

| File | Runs | Accepted | Largest simulator error, whole print | Moves checked | Violations | Result |
|---|---:|---:|---:|---:|---:|---|
| bed-for-late-interface-orca-2.4.1.gcode | 12 | 12 | -0.001 % (-0.011 s) | 656,658 | 0 | pass |
| box-1t-pla-normalhop.gcode | 12 | 12 | -0.008 % (-0.087 s) | 154,316 | 0 | pass |
| box-1t-pla-normalhop.gcode.3mf | 12 | 12 | -0.008 % (-0.087 s) | 154,316 | 0 | pass |
| box-1t-pla.gcode | 12 | 12 | -0.008 % (-0.088 s) | 158,828 | 0 | pass |
| box-1t-pla.gcode.3mf | 12 | 12 | -0.008 % (-0.088 s) | 158,828 | 0 | pass |
| boxes-1t-pla.gcode | 12 | 12 | -0.005 % (-0.091 s) | 313,404 | 0 | pass |
| boxes-1t-pla.gcode.3mf | 12 | 12 | -0.005 % (-0.091 s) | 313,404 | 0 | pass |
| cup-1t-pla-vase.gcode | 12 | 12 | -0.004 % (-0.025 s) | 62,988 | 0 | pass |
| cup-1t-pla-vase.gcode.3mf | 12 | 12 | -0.004 % (-0.025 s) | 62,988 | 0 | pass |
| duo-2t-pla-petg.gcode | 12 | 12 | -0.002 % (-0.038 s) | 387,307 | 0 | pass |
| duo-2t-pla-petg.gcode.3mf | 12 | 12 | -0.002 % (-0.038 s) | 387,307 | 0 | pass |
| duo-2t-pla.gcode | 12 | 12 | -0.002 % (-0.035 s) | 343,710 | 0 | pass |
| duo-2t-pla.gcode.3mf | 12 | 12 | -0.002 % (-0.035 s) | 343,710 | 0 | pass |
| helado-pipewrx-orca-2.4.1.gcode | 12 | 12 | -0.002 % (-0.056 s) | 687,661 | 0 | pass |
| long-4t-pla.gcode | 12 | 12 | -0.001 % (-0.223 s) | 2,287,514 | 0 | pass |
| long-4t-pla.gcode.3mf | 12 | 12 | -0.001 % (-0.223 s) | 2,287,514 | 0 | pass |
| mini-1t-abs.gcode | 12 | 12 | -0.007 % (-0.054 s) | 51,574 | 0 | pass |
| mini-1t-abs.gcode.3mf | 12 | 12 | -0.007 % (-0.054 s) | 51,574 | 0 | pass |
| mini-1t-asa.gcode | 12 | 12 | -0.007 % (-0.054 s) | 51,634 | 0 | pass |
| mini-1t-asa.gcode.3mf | 12 | 12 | -0.007 % (-0.054 s) | 51,634 | 0 | pass |
| mini-1t-pla-012.gcode | 12 | 12 | -0.006 % (-0.055 s) | 114,983 | 0 | pass |
| mini-1t-pla-012.gcode.3mf | 12 | 12 | -0.006 % (-0.055 s) | 114,983 | 0 | pass |
| mini-1t-pla-028.gcode | 12 | 12 | -0.014 % (-0.056 s) | 42,154 | 0 | pass |
| mini-1t-pla-028.gcode.3mf | 12 | 12 | -0.014 % (-0.056 s) | 42,154 | 0 | pass |
| mini-1t-pla-06nozzle.gcode | 12 | 12 | -0.024 % (-0.078 s) | 25,624 | 0 | pass |
| mini-1t-pla-06nozzle.gcode.3mf | 12 | 12 | -0.024 % (-0.078 s) | 25,624 | 0 | pass |
| mini-1t-pla-arc.gcode | 12 | 12 | -0.011 % (-0.056 s) | 51,107 | 0 | pass |
| mini-1t-pla-arc.gcode.3mf | 12 | 12 | -0.011 % (-0.056 s) | 51,107 | 0 | pass |
| mini-1t-pla-fuzzy.gcode | 12 | 12 | -0.010 % (-0.056 s) | 117,982 | 0 | pass |
| mini-1t-pla-fuzzy.gcode.3mf | 12 | 12 | -0.010 % (-0.056 s) | 117,982 | 0 | pass |
| mini-1t-pla-hq.gcode | 12 | 12 | -0.010 % (-0.056 s) | 52,118 | 0 | pass |
| mini-1t-pla-hq.gcode.3mf | 12 | 12 | -0.010 % (-0.056 s) | 52,118 | 0 | pass |
| mini-1t-pla-ironing.gcode | 12 | 12 | -0.009 % (-0.056 s) | 60,543 | 0 | pass |
| mini-1t-pla-ironing.gcode.3mf | 12 | 12 | -0.009 % (-0.056 s) | 60,543 | 0 | pass |
| mini-1t-pla-timelapse.gcode | 12 | 12 | -0.011 % (-0.055 s) | 51,025 | 0 | pass |
| mini-1t-pla-timelapse.gcode.3mf | 12 | 12 | -0.011 % (-0.055 s) | 51,025 | 0 | pass |
| mini-1t-pla.gcode | 12 | 12 | -0.011 % (-0.055 s) | 51,025 | 0 | pass |
| mini-1t-pla.gcode.3mf | 12 | 12 | -0.011 % (-0.055 s) | 51,025 | 0 | pass |
| mini-1t-tpu.gcode | 12 | 12 | -0.006 % (-0.054 s) | 51,752 | 0 | pass |
| mini-1t-tpu.gcode.3mf | 12 | 12 | -0.006 % (-0.054 s) | 51,752 | 0 | pass |
| pair-1t-pla-byobject.gcode | 12 | 12 | -0.068 % (-0.315 s) | 43,018 | 0 | pass |
| pair-1t-pla-byobject.gcode.3mf | 12 | 12 | -0.068 % (-0.315 s) | 43,018 | 0 | pass |
| pair-2t-pla-2plates.gcode.3mf | 24 | 24 | -0.011 % (-0.056 s) | 214,814 | 0 | pass |
| plate-1t-pla.gcode | 12 | 12 | -0.003 % (-0.053 s) | 177,934 | 0 | pass |
| plate-1t-pla.gcode.3mf | 12 | 12 | -0.003 % (-0.053 s) | 177,934 | 0 | pass |
| quad-4t-notower.gcode | 12 | 12 | -0.023 % (-0.420 s) | 340,910 | 0 | pass |
| quad-4t-notower.gcode.3mf | 12 | 12 | -0.023 % (-0.420 s) | 340,910 | 0 | pass |
| quad-4t-pla.gcode | 12 | 12 | -0.008 % (-0.310 s) | 488,692 | 0 | pass |
| quad-4t-pla.gcode.3mf | 12 | 12 | -0.008 % (-0.310 s) | 488,692 | 0 | pass |
| ring-orcaslicer-2.4.2.gcode | 12 | 12 | -0.001 % (-0.055 s) | 114,741 | 0 | pass |
| sign-orca-2.4.1.gcode | 12 | 12 | -0.001 % (-0.066 s) | 189,257 | 0 | pass |
| tee-2t-pla-tree.gcode | 12 | 12 | -0.007 % (-0.070 s) | 203,685 | 0 | pass |
| tee-2t-pla-tree.gcode.3mf | 12 | 12 | -0.007 % (-0.070 s) | 203,685 | 0 | pass |
| tower-1t-pla.gcode | 12 | 12 | -0.004 % (-0.099 s) | 180,502 | 0 | pass |
| tower-1t-pla.gcode.3mf | 12 | 12 | -0.004 % (-0.099 s) | 180,502 | 0 | pass |
| tower-right-edge-orca-2.4.1.3mf | 12 | 12 | -0.001 % (-0.066 s) | 189,185 | 0 | pass |
| tower-right-edge-orca-2.5.0-alpha.gcode | 12 | 12 | -0.001 % (-0.039 s) | 191,165 | 0 | pass |
<!-- /matrix:corpus -->
