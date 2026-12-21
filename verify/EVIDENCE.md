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

The same code is in every published release from 1.2.0 to 2.1.0 (`gcode_move.py` and the macro were read at each release commit). Only 2.2.0 was run.
