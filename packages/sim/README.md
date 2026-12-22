# @u1-hush/sim

Reads a Snapmaker U1 G-code file and predicts how the U1 firmware will move: every move's
trapezoid from a port of the firmware's own look-ahead planner, tool changes replayed from the
firmware's dock routine, and modelled waits for what the file cannot say (heating, the start
block). Zero runtime dependencies. Works on a `Uint8Array` and never builds a string per line.

Firmware read: Snapmaker's Klipper fork `u1-klipper` at commit `ec74215` (firmware 2.2.0),
with the shipped `lava/printer.cfg` and `lava/fluidd.cfg`. Where the fork differs from mainline
Klipper, the fork is followed.

```ts
import { U1_MACHINE, indexGcode, simulate } from '@u1-hush/sim';

const index = indexGcode(bytes);          // structure only, about 1 ms per MB
const sim = simulate(bytes, { machine: U1_MACHINE, index });
sim.layers[12].stats.time;                // seconds
sim.toolChanges[0].duration;              // dock moves + pre-extrude
```

## How it agrees with the firmware

`verify/` runs the real firmware in Klipper's batch mode. `U1_MACHINE_BATCH` is the simulator
with every real-time wait removed, which is what batch mode computes. Totals are from the first
`;LAYER_CHANGE` to the end of the last layer.

| File | Layers | Tool changes | Firmware s | Simulator s | Difference s | Layers that differ |
|---|---|---|---|---|---|---|
| bed-for-late-interface-orca-2.4.1 | 60 | 2 | 1461.3798 | 1461.3693 | -0.0105 | 2 |
| helado-pipewrx-orca-2.4.1 | 60 | 18 | 2209.4824 | 2209.4684 | -0.0140 | 2 |
| ring-orcaslicer-2.4.2 | 15 | 0 | 5652.6621 | 5652.6061 | -0.0560 | 1 |
| sign-orca-2.4.1 | 15 | 15 | 7107.6293 | 7107.6278 | -0.0015 | 1 |
| tower-right-edge-orca-2.5.0-alpha | 15 | 15 | 7140.2089 | 7140.2075 | -0.0014 | 1 |

All 50 tool changes match the firmware to the 0.1 ms the timelines are rounded to, both the
dock moves (`T<n>` alone, 2.96 s to 3.87 s) and the whole change with pre-extrude (for example
14.4567 s). Every layer not counted in the last column matches to 0.1 ms. `verify/compare.py`
passes on all five (its limits are 2 % on the total and 5 % per layer).

The seven layers that differ are one cause, and it is a property of the batch run, not of a
print. The first time a stepper steps, `klippy/extras/tmc.py` `_do_enable` runs as a reactor
callback and calls `toolhead.wait_moves()` ("Pausing toolhead to calculate ... phase offset" in
`klippy.log`). In batch mode that callback only gets to run when the G-code reader yields, which
is at the next 4096-byte read of the input file (`klippy/gcode.py` `_process_data`). So the
firmware stops the head once at an arbitrary line of layer 0, and once more in the layer where a
second extruder first prints. Putting an `M400` at exactly that read boundary of the harness
input reproduces each difference:

| File, layer | Firmware - simulator | Cost of a stop at the read boundary |
|---|---|---|
| bed, layer 0 | 0.0015 s | 0.00147 s |
| helado, layer 0 | 0.0050 s | 0.00500 s |
| ring, layer 0 | 0.0561 s | 0.05606 s |
| bed, layer 47 (first use of extruder1) | 0.0090 s | 0.00900 s |
| helado, layer 20 (first use of extruder1) | 0.0090 s | 0.00900 s |

On a printer the X, Y and Z drivers are enabled by homing and the extruders by the start
block's feeding or by the pre-extrude (with an empty queue), so the stop costs nothing inside a
layer. The simulator does not model it.

To reproduce: `bun scripts/sim-timeline.ts <file.gcode> --out sim.json`, then
`python3 verify/compare.py verify/out/<name>/timeline.json sim.json`.

## The model

1. **Index** (`src/index-gcode.ts`). One pass over the bytes: header and CONFIG metadata,
   contiguous layer byte ranges opened by `;LAYER_CHANGE`, start block, end block, one span per
   tool change. LF and CRLF.
2. **Start block** (everything before the first `;LAYER_CHANGE`). **Not simulated.** It is
   read only for the state it leaves behind (G90/G91, M82/M83, feed rate, limits, selected tool,
   heater targets, which tools were pre-extruded) and timed as the constant `waits.startBlock`.
   Homing, heating, feeding, flow calibration, nozzle cleaning and the bed mesh depend on
   temperatures and sensors that no file contains.
3. **Layers and end block.** Each line updates the G-code state or queues a move in the
   planner. Moves leave the look-ahead queue in the same batches as in the firmware and are
   accounted to the layer whose line issued them.

### Ported from the firmware

| Part | Firmware source | Here |
|---|---|---|
| Move setup, speed and accel limits | `klippy/toolhead.py` `Move.__init__`, `Move.limit_speed` | `planner.ts` `Toolhead.move`, `Move.limitSpeed` |
| Junction speed: junction deviation, centripetal limit, the fork's Z junction limit | `Move.calc_junction` | `Toolhead.calcJunction` |
| Trapezoid of a move | `Move.set_junction` | `Move.setJunction` |
| Look-ahead with `accel_to_decel` smoothing, lazy and full flush | `LookAheadQueue.flush`, `add_move` (flush after 0.25 s of queued motion, 2 s after a full stop) | `Toolhead.flush` |
| Junction deviation and `accel_to_decel` from the limits | `ToolHead._calc_junction_deviation` | `Toolhead.calcJunctionDeviation` |
| Z limits on a CoreXY | `klippy/kinematics/corexy.py` `CoreXYKinematics.check_move` | `Toolhead.move` |
| Extruder limits, extrude-only moves, extrusion-rate junction limit | `klippy/kinematics/extruder.py` `PrinterExtruder.check_move`, `calc_junction` | `Toolhead.move`, `calcJunction` |
| G-code state | `klippy/extras/gcode_move.py` `cmd_G1`, `cmd_G92`, `cmd_M220` (with the fork's `B` and `R`), `cmd_M221`, `cmd_SAVE_GCODE_STATE`, `cmd_RESTORE_GCODE_STATE`, `_handle_activate_extruder` | `simulate.ts` |
| Arcs | `klippy/extras/gcode_arcs.py` `ArcSupport._cmd_inner`, `planArc` (`resolution: 0.5`) | `cmdArc` |
| Limit commands | `ToolHead.cmd_M204`, `cmd_SET_VELOCITY_LIMIT`, `cmd_SET_MAX_Z_ACCEL`, `cmd_SET_MAX_Z_VELOCITY`, `cmd_SET_Z_JUNCTION_DV`; `PrinterExtruder.cmd_SET_MAX_E_ACCEL`, `cmd_SET_MAX_E_VELOCITY` | `cmdM204`, `setVelocityLimit`, `extended` |
| When a restart is held back | `ToolHead._calc_print_time`, `_advance_move_time`, `_advance_flush_time`, `flush_step_generation`, `get_last_move_time`, `register_lookahead_callback`, `note_step_generation_scan_time` | `calcPrintTime`, `advanceMoveTime`, `advanceFlushTime`, `flushStepGeneration`, `lastMoveTime`, `lookaheadCallback`, `updateKinFlushDelay` |
| Tool change | `PrinterExtruder._cmd_SWITCH_EXTRUDER`, `cmd_MOVE_TO_XY_IDLE_POSITION` | `selectTool`, `parkMoves`, `pickMoves`, `moveToXyIdle` |
| Pre-extrude | `klippy/extras/print_stats.py` `cmd_SM_PRINT_PREEXTRUDE_FILAMENT`; `lava/fluidd.cfg` `INNER_PREEXTRUDE_FILAMENT`, `MOVE_TO_DISCARD_FILAMENT_POSITION`, `INNER_CUTOFF_BASE_DISCARD`, `INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD`, `INNER_DISCARD_FILAMENT_BASE_DISCARD` | `preExtrude` |
| End of print | `lava/fluidd.cfg` `PRINT_END` with `_CLIENT_VARIABLE` of `lava/printer.cfg`; `klippy/extras/stepper_enable.py` `motor_off` | `printEnd`, `motorOff` |

Every limit in `U1_MACHINE` (`src/machine.ts`) carries a comment naming the config section and
key it was read from: 500 mm/s, 20000 mm/s², square corner velocity 8, `minimum_cruise_ratio`
0.5 (the default; the config sets none), Z 30 mm/s and 500 mm/s², extrude-only 100 mm/s and
5000 mm/s², the four dock positions and the dock speeds.

**`z_junction_dv`.** The fork adds a limit on the Z velocity step at a junction
(`[printer] z_junction_dv`, `z_junction_dv_enable`, command `SET_Z_JUNCTION_DV`). It is ported,
and it is **off**: the shipped config has `z_junction_dv: 0` and `z_junction_dv_enable: False`.
A file that sends `SET_Z_JUNCTION_DV ENABLE=1` turns it on in the simulator too.

### Restarts

Most of what a command costs beyond its own motion is decided by a few lines of `ToolHead`:

- A full flush of the look-ahead queue (`_flush_lookahead`) plans the head to a stop. That is
  all `get_last_move_time` and a dwell cost in batch mode.
- `flush_step_generation` also pushes `min_restart_time` to the end of the last move plus
  `kin_flush_delay`, and `_calc_print_time` starts the next move one more `kin_flush_delay`
  after that. So a command that calls it costs a stop **plus 2 × `kin_flush_delay`**.
- `kin_flush_delay` is the largest step-generation window: half the pressure advance smooth
  time (0.020 s) while any extruder has pressure advance, else the input shaper's window
  (0.009 s for MZV at 47.5 Hz). `klippy/extras/flow_calibrator.py` gives all four extruders
  `DEFAULT_K = 0.02` at `klippy:ready`, so on a U1 it is always 0.020 s and the hold is 0.040 s.
  For the same reason a slicer's `SET_PRESSURE_ADVANCE ADVANCE=<k>` never changes the window
  and never stops the head.
- On a printer, `wait_moves` also waits for the queue to drain physically. The next move is
  then scheduled `BUFFER_TIME_START` (0.25 s) ahead of the clock. That is `waits.drainLatency`;
  it contains the 0.040 s above rather than adding to it.

### What each command does to the motion queue

"Stops" means the look-ahead queue is flushed, so the head decelerates to zero at that line.

| Command | Firmware handler | Stops the head | Time added |
|---|---|---|---|
| `G0` `G1` | `gcode_move.py` `GCodeMove.cmd_G1` | no | the move |
| `G2` `G3` | `gcode_arcs.py` `ArcSupport._cmd_inner` | no | its segments, each a `G1` |
| `G4 P<ms>` | `toolhead.py` `ToolHead.cmd_G4` → `dwell` → `get_last_move_time` | yes | P (`S` is not read) |
| `M400` | `ToolHead.cmd_M400` → `wait_moves` | yes | `drainLatency` |
| `G90` `G91` `M82` `M83` `G92` `M220` `M221` `G17`-`G19` | `GCodeMove.cmd_*`, `ArcSupport.cmd_G17` | no | 0 |
| `M204` | `ToolHead.cmd_M204` | no | 0; later moves only |
| `SET_VELOCITY_LIMIT` | `ToolHead.cmd_SET_VELOCITY_LIMIT` | no | 0; later moves only |
| `SET_MAX_Z_ACCEL A=` `SET_MAX_Z_VELOCITY V=` `SET_Z_JUNCTION_DV` | `ToolHead.cmd_SET_MAX_Z_ACCEL` etc. | no | 0 |
| `SET_MAX_E_ACCEL A=` `SET_MAX_E_VELOCITY V=` | `extruder.py` `PrinterExtruder.cmd_SET_MAX_E_ACCEL` etc. | no | 0 |
| `M106` `M107` | `fan.py` `PrinterFan.cmd_M106` → `Fan.set_speed_from_command` (uses the system clock, not the toolhead) | no | 0 |
| `M104` `M140` | `extruder.py` `cmd_M104`, `heater_bed.py` `cmd_M140` → `heaters.py` `PrinterHeaters.set_temperature` → `register_lookahead_callback` | no (the callback rides on the last queued move) | 0 |
| `M109` | `cmd_M109` → `set_temperature(wait=True)` → `_wait_for_temperature` | only while the heater is busy | the heating wait + `drainLatency`; nothing in batch mode |
| `M190`, `G28` inside the print | `cmd_M190`, homing | yes | **not timed**; warning |
| `SET_PRESSURE_ADVANCE` | `extruder.py` `ExtruderStepper.cmd_SET_PRESSURE_ADVANCE` → `_set_pressure_advance` | only when the smooth-time window changes (`ADVANCE=0`, or a new `SMOOTH_TIME`): `flush_step_generation` | 0, or 0.040 s |
| `T<n>` | `extruder.py` `PrinterExtruder._cmd_SWITCH_EXTRUDER` | yes | see below |
| `T<n>` for the active tool | same; returns after `wait_moves` | yes | `drainLatency` |
| `SM_PRINT_PREEXTRUDE_FILAMENT` | `print_stats.py` `PrintStats.cmd_SM_PRINT_PREEXTRUDE_FILAMENT` | yes the first time for a tool; no (returns at once) after that | see below |
| `MOVE_TO_XY_IDLE_POSITION_EXTRUDER[n]`, `MOVE_TO_DISCARD_FILAMENT_POSITION` | `extruder.py` `PrinterExtruder.cmd_MOVE_TO_XY_IDLE_POSITION`, registered once per toolhead; the second is a `fluidd.cfg` macro that calls it with fixed offsets. `wait_moves` before and after | yes | its moves (`SPEED`, `ACCEL`, `Z_OFFSET` honoured) + `drainLatency` |
| `SAVE_GCODE_STATE` | `GCodeMove.cmd_SAVE_GCODE_STATE` | no | 0 |
| `RESTORE_GCODE_STATE` | `GCodeMove.cmd_RESTORE_GCODE_STATE`; without `MOVE` the fork ends it with `toolhead.set_accel` → `wait_moves` | without `MOVE`: yes. With `MOVE=1`: no | `drainLatency`, or the return moves (`MOVE_SPEED`, `MOVE_ACCEL`, `XY_FIRST`, `EXTRUDE`) |
| `M84` `M18` | `stepper_enable.py` `PrinterStepperEnable.cmd_M18` → `motor_off` | yes | 2 × 0.1 s (`DISABLE_STALL_TIME`) |
| `PRINT_END` | `fluidd.cfg` `[gcode_macro PRINT_END]` | yes | retract 2 mm at 35 mm/s, Z to 200 (or +5, or to the top) at F2000, park the toolhead, `G0 X5 Y5 F3000`, `M84` |
| `M73` | `display_status.py` `DisplayStatus.cmd_M73` | no | 0 |
| `EXCLUDE_OBJECT_START` `_END` `_DEFINE` | `exclude_object.py` `ExcludeObject.cmd_*` (no object excluded) | no | 0 |
| `SET_PRINT_STATS_INFO` | `print_stats.py` `PrintStats.cmd_SET_PRINT_STATS_INFO` | no | 0 |
| `TIMELAPSE_TAKE_FRAME` | `timelapse.py` `cmd_TIMELAPSE_TAKE_FRAME` (sends a camera request) | no | 0 |
| `DEFECT_DETECTION_DETECT` | `defect_detection.py` `cmd_DEFECT_DETECTION_DETECT` → `request_detect` (sends a request) | no | 0 |
| anything else | | no | 0, and one `SimWarning` per command name (`unknown-command`, or `unmodelled-command` for firmware routines known to take time, such as `BED_MESH_CALIBRATE`) |

The last two camera commands are skipped by the batch harness, so their rows rest on reading
the source only.

### Tool change

`T<n>` replays `_cmd_SWITCH_EXTRUDER` in its order: `wait_moves`; part fan to 0;
`set_accel(switch_accel)`; park the current toolhead (to the dock approach X, Y to
`y_idle_position`, Y to 5 mm short of the dock at `fast_move_speed`, the last 5 mm at
`slow_move_speed`, X into the dock at `slow_move_speed`, Y back out); `wait_moves`; pick the
next one (same approach, then 10 mm sideways and 1.5 mm back at `grab_speed`, Y back out);
`wait_moves`; restore the acceleration; `flush_step_generation`; switch extruder; restore the
fan. The head is left at the dock's idle position, and the file's next move starts from there.

`SM_PRINT_PREEXTRUDE_FILAMENT INDEX=<n>` runs once per tool and print: move to the discard
position, heat and wait, extrude 20 mm at F360, retract 0.5 mm, fan on, dwell 5 s, cut-off
wipes, nozzle clean, discard wipes, back to the idle position. It is counted into the tool
change that precedes it (`ToolChangeResult.duration = dockTime + preExtrudeTime`).

The firmware's dock sensors are assumed to read correctly, so its retry loops (`dwell(0.2)`)
never run.

## Waits: what is assumed

Nothing in a file says how long heating takes. These are the defaults of `U1_MACHINE.waits`;
every one can be overridden through `MachineModel.waits`.

| Field | Default | Basis |
|---|---|---|
| `startBlock` | 420 s | **Estimate.** Homing, bed and nozzle heating, feeding, flow calibration, cleaning, bed mesh. Not derived from the file. |
| `hotendHeatRate` | 4 °C/s | **Estimate** for a 0.4 mm hotend at full power. A heater within 2 °C of its target (`PID_SETTLE_DELTA`) does not wait. |
| `hotendCoolRate` | 1.5 °C/s | **Estimate.** Linear cooling of a hotend whose target was lowered (standby during a multi-tool print), down to its new target. |
| `ambientTemp` | 25 °C | Temperature of a hotend that was never heated. |
| `drainLatency` | 0.3 s | From the firmware: `BUFFER_TIME_START` 0.25 s, plus half of the 0.1 s poll interval of `wait_moves`. Not measured on a printer. |
| `toolChangeOverhead` | 0 s | Motion and drain latency already cover a healthy tool change. |
| `discardCounter` | unset | The discard wipe's Y travel is `5.5 + (random_pos % 6) × 0.5` mm, where `random_pos` counts discards since the firmware booted. Unknown for a real print, so the mean is used; the spread is under 0.03 s. |

A hotend that the start block gave a target is taken to be at that target when the first layer
starts. `U1_MACHINE_BATCH` sets the start block to 0, heating to instant, latency to 0 and
`discardCounter` to 1 (a batch run boots the firmware for each file).

With `U1_MACHINE` on the corpus (start block excluded on both sides, since the slicer does not
count it either):

| File | Slicer estimate s | Simulator, layers + end s | Ratio | Simulator total with start block s |
|---|---|---|---|---|
| bed-for-late-interface-orca-2.4.1 | 1550 | 1496.9 | 0.966 | 1916.9 |
| helado-pipewrx-orca-2.4.1 | 2362 | 2261.9 | 0.958 | 2681.9 |
| ring-orcaslicer-2.4.2 | 5677 | 5666.0 | 0.998 | 6086.0 |
| sign-orca-2.4.1 | 7153 | 7153.6 | 1.000 | 7573.6 |
| tower-right-edge-orca-2.5.0-alpha | 7173 | 7185.4 | 1.002 | 7605.4 |

## What `MotionStats` means

- `time = motionTime + toolChangeTime + waitTime`. `motionTime = printTime + travelTime`.
- A move is *print* when it extrudes while moving; everything else the file asks for is
  *travel*, retractions and wipes included. `secondsByFeature` splits `motionTime` by the
  slicer's `;TYPE:` label (`Overhang wall` is counted as `bridge`).
- `toolChangeTime`: the firmware's own moves, dwells and waits inside `T<n>`, the pre-extrude
  and the park in `PRINT_END`. `waitTime`: dwells, heating waits and restart holds elsewhere.
- `distance` and `travelDistance` cover the file's moves, not the dock moves.
- `peakVelocity`, `peakAccel`, `secondsAtVelocity`, `secondsAtAccel` and `accelPhases` are about
  the XY gantry and include the dock moves, because they are real gantry motion. A ramp is
  spread over the velocity bins it crosses. Bin *i* covers (edge *i-1*, edge *i*]; the edges are
  in `EXPOSURE_BINS`.
- `zReversals` counts changes of Z direction across the whole print; `zPeakAccel` and
  `zPeakVelocity` are the Z components actually planned.
- `partFanDuty` and `auxFanDuty` are time-weighted (`M106 S`, `M106 P2 S`, `M107`). The part
  fan is off during a tool change, as in the firmware.
- `mergeStats` adds totals, keeps peaks and weights fan duty by time.

`SimOptions.onMove` receives every planned move (`PlannedMove`: line, layer, feature, start
time, distance, start/cruise/end speed, acceleration, phase times) for move-by-move checks. The same
object is filled in again for the next move, so copy what you want to keep.

`traceLayers(source, first, last)` gives the moves of a range of layers, one trace per layer, from one
simulation of the file; `traceLayer(source, layer)` is the same for a single layer.

## Timeline script

```
bun scripts/sim-timeline.ts <file.gcode> [--out <file.json>] [--printer]
```

Writes `{ source: "hush-sim", file, clock, total, layers: [{ index, z, start, duration }],
toolChanges: [{ layer, line, from, to, start, duration, dockMotion }], warnings }`. Times are in
seconds from the first `;LAYER_CHANGE`; `total` runs to the end of the last layer; `line` is the
1-based line of `T<n>`; `dockMotion` is the `T<n>` command alone and `duration` includes the
pre-extrude. The default clock is `batch` (`U1_MACHINE_BATCH`), which is what `verify/`
compares; `--printer` uses `U1_MACHINE`.

## Known deviations and what is not verified

Approximate by design:

- The start block is one constant. Heating and cooling are linear estimates.
- `drainLatency` comes from firmware constants, not from a measurement on a printer.
- Bed mesh compensation and per-tool G-code offsets are not applied; moves follow the file's
  coordinates. Neither is active in the batch run, so the firmware comparison does not cover
  them.
- Logical tools are taken to be the physical toolheads with the same number. The firmware can
  remap them at print start.
- The fork switches a fan at once (by the system clock) while motion is buffered for up to 2 s.
  The stats attribute a fan change to the moves queued after it.
- The first move of layer 0 starts from rest; the start block's last move is not in the queue.
- A real printer can run its queue dry (slow storage, pauses); that is not modelled. Nor are
  pauses, filament run-out, sensor retries or excluded objects.
- The batch-only TMC phase-offset stop described above is deliberately not modelled.
- The end block starts at the last `;TYPE:Custom` of the last layer (the slicer's marker for
  end G-code), else at `PRINT_END`, else at the end of the executable block.

Ported from the source but not checked against a firmware run (no corpus file uses them):
`M220 B`/`R`, `SET_Z_JUNCTION_DV`, `SET_MAX_E_*`, arcs outside the XY plane, `M221`,
`SET_PRESSURE_ADVANCE` with a window change, `RESTORE_GCODE_STATE`, the parameters of
`MOVE_TO_XY_IDLE_POSITION_*`, CRLF files (tested to give
the same times as the LF form). `PRINT_END` was compared with the firmware's trace on one file
(12.7528 s on both sides).

Not timed, with a warning when met inside the print: `M190`, `G28`, `BED_MESH_CALIBRATE` and
the other start-block routines, `PAUSE`/`RESUME`, `M600`.

Nothing here has been compared with a physical printer.

## Tests

```
pnpm exec vitest run          # from packages/sim
pnpm exec tsc -p tsconfig.json
```

- `test/planner.test.ts`: the planner against values worked out by hand from the formulas.
- `test/gcode.test.ts`: G-code state, arcs, what stops the head, the dock replay, pre-extrude,
  the end block.
- `test/index-gcode.test.ts`: synthetic files, LF and CRLF, with and without a prime tower.
- `test/stats.test.ts`: `mergeStats` and the accounting identities.
- `test/corpus.test.ts`: the files in `corpus/dryrun` (kept outside git). It fails, with a note
  on where to get them, when the folder is missing. It also holds the firmware totals of the
  table above and requires the batch model to stay within 0.1 s of them.

Speed, measured by hand with bun 1.3.4: the largest corpus file (131,366 lines, 3.7 MB) is
indexed in 3 ms and indexed plus simulated in 37 ms, about 3.5 million lines per second. Files
with many arcs run at 2.3 to 2.5 million lines per second.
