# Hush architecture

Hush makes a Snapmaker U1 print quietly: for a whole print, or only during quiet hours. This document says how it works, where every number comes from, and how the parts fit together.

## The problem

Owners report four noise sources on the U1:

| Source | What owners hear | Cause in the stack |
|---|---|---|
| Fast XY motion | Motor and belt whine | Stock profiles travel at 500 mm/s and accelerate at 10,000 mm/s² |
| Z-hop | A "thump" on every hop | The bed reverses direction at `max_z_accel 500`. Snapmaker's wiki recommends 200. |
| Tool change | A clunk at the dock | Dock moves run at `fast_move_speed 400` |
| Fans | Constant rush | Part fan at 100 %, auxiliary (cavity) fan, top-cover exhaust |

The touchscreen has no quiet mode, and Snapmaker Orca ships no quiet process preset: its 18 U1 presets all travel at 500 mm/s and 10,000 mm/s² (the slower ones lower only print acceleration and wall speeds). A speed override on the printer does not hold either, because the sliced file sets acceleration again at every change of feature (2,024 times in our four-colour sample).

## What the firmware lets a G-code file control

All of these are commands in Snapmaker's own Klipper fork (`Snapmaker/u1-klipper`, release 2.2.0, commit `ec74215`). They work on stock firmware with nothing installed.

| Lever | Command | Source |
|---|---|---|
| Print and travel speed | `F` on each move | Standard G-code |
| XY acceleration | `SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…` (what the slicer emits) | `klippy/toolhead.py` `cmd_SET_VELOCITY_LIMIT` |
| Corner speed | `SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=…` | same |
| Dock travel speed during a tool change | `SET_VELOCITY_LIMIT VELOCITY=…` around the `T<n>` line. Every move is built with `min(speed, toolhead.max_velocity)`, so the cap also limits the firmware's own dock moves. | `klippy/toolhead.py` `Move.__init__`; `klippy/kinematics/extruder.py` `_cmd_SWITCH_EXTRUDER` |
| Z acceleration and Z speed | `SET_MAX_Z_ACCEL A=…`, `SET_MAX_Z_VELOCITY V=…` | `klippy/toolhead.py` (Snapmaker additions) |
| Part fan, auxiliary fan | `M106 S…`, `M106 P2 S…` | `klippy/extras/fan.py` |
| Fan of the top cover | `SET_PURIFIER_MODE MODE=1 … FAN_SPEED=…` | `klippy/extras/purifier.py` |

What a file cannot control on stock firmware: the acceleration used inside the tool-change and end-of-print park routines (`switch_accel 5000`, config only), the purge and wipe the firmware runs the first time each toolhead is used (`SM_PRINT_PREEXTRUDE_FILAMENT`), the pre-extrude fan burst, and the hotend, mainboard and power-supply fans. Hush caps the speed of the dock and park moves and reports every move it could not cap, grouped by reason (`HushReport.aboveCaps`). The first of these is config only, so it can be changed from the printer's side: `firmware/hush_dock.cfg` (Advanced Mode or Extended Firmware) sets `switch_accel: 2500`, and the optional `firmware/extras/hush_dock.py` lets the macro pack set it per level and restore it. Both are checked in batch mode (`firmware/test/dock_tests.py`), not on a printer.

## How Hush works

```
 sliced .gcode / .gcode.3mf
          │
          ▼
   @u1-hush/sim        index the file, plan every move the way the firmware does,
          │            return time per layer and how hard the machine is driven
          ▼
   @u1-hush/core       choose a mode for each layer (quiet hours, finish-by),
          │            rewrite the file, simulate the result, report the cost
          ▼
 quiet .gcode / .gcode.3mf  +  report (time cost, what changed, when it switches)
```

There are four ways to run it, and they share the levels and the rules:

- **The web page.** The file never leaves the browser.
- **The command line**, `hush`: single files, folders, a watched folder, a slicer's post-processing script or its print host, and `hush ui`, which serves the web page on the owner's own computer, where it may talk to the printer.
- **Night hours on the printer.** Klipper macros (`firmware/hush.cfg`) hold ceilings over whatever a print asks for, by the printer's clock. No file is processed. See [below](#night-hours-on-the-printer).
- **Presets for the slicer**, made from the levels by a script. They reach the speeds and accelerations of the head, not the bed, the dock or the clock.

Owners measure the result with the phone noise meter in the web page.

### Packages

| Path | Package | Job |
|---|---|---|
| `packages/sim` | `@u1-hush/sim` | G-code index, firmware-matched motion planner, tool-change model, time and exposure numbers, jolts |
| `packages/core` | `@u1-hush/core` | Levels and own limits, rewriting and undoing, quiet hours by day and level, finish-by search, `.gcode.3mf` repack, what two files differ in, advice and presets for the slicer |
| `packages/printer` | `@u1-hush/printer` | Talks to the printer's Moonraker: puts `hush.cfg` there with the owner's hours and takes it off again, reads what the printer does now, switches quiet mode |
| `packages/acoustics` | `@u1-hush/acoustics` | Phone noise meter: capture, A-weighting, A/B analysis, quick test, night log, kinds of sound, plan and result codes |
| `packages/cli` | `u1-hush` | The `hush` command. It holds no rule about quiet of its own: it reads options and files, and asks the packages above |
| `apps/web` | | The site: the tool, the test print, the meter, following a print, the printer's page, two files side by side, and the pages that explain, prove and compare |
| `firmware/` | | `hush.cfg`, the macros for the printer; `hush_aux_fan.cfg`; `hush_dock.cfg` and `extras/hush_dock.py` for softer tool changes |
| `presets/` | | Quiet twins of the slicer's U1 presets, written by `tools/slice/quiet-presets.ts` |
| `verify/` | | Runs Snapmaker's real firmware code in Klipper batch mode to check Hush's output and its time predictions |
| `tools/slice/` | | Slices the test models headless with Snapmaker Orca 2.4.3 in Docker, and measures slicer settings, presets and the other ways to print quietly |
| `docs/media/` | | Scripts that make every picture and the video from the real site and the firmware, so none is drawn |
| `fixtures/corpus/` | | Committed sample prints the tests and CI run on |

They depend on each other in one direction: `sim` on nothing, `core` on `sim`, `printer` on `core`, and the command line and the site on all of them. `acoustics` stands alone; what it shares with the engine is the plan of a print as text. `packages/sim/src/types.ts` is the contract between the simulator and everything else.

## The simulator

The simulator predicts time with the planner maths the firmware uses, not with a slicer-style estimate. It ports Klipper's look-ahead queue (`klippy/toolhead.py`): junction speed from square-corner velocity, the smoothed "accel to decel" pass, per-move trapezoids, the CoreXY Z limits and the extruder's corner limit. Tool changes are timed by replaying the firmware's own dock sequence with the dock positions from `lava/printer.cfg`.

Waits that depend on physics (heating, sensor settling) are modelled with named constants in `MachineModel.waits`. They are estimates and the report says so.

The simulator also reports exposure numbers: seconds spent in each speed band and each acceleration band, the count of Z reversals and the Z acceleration they ran at, tool changes, and fan duty. These are computed facts about the planned motion. Hush does not claim a decibel figure from them.

## Quiet policies

A policy is a set of caps. The built-in levels:

| Cap | Stock | Evening | Night | Silent | Source of the number |
|---|---|---|---|---|---|
| Travel speed, mm/s | 500 | 300 | 200 | 120 | Owners report that halving travel speed alone cuts noise markedly (forum t/42545) |
| Print speed, mm/s | profile | 200 | 140 | 80 | |
| XY acceleration, mm/s² | 10,000 | 5,000 | 2,500 | 1,200 | Owners report lower acceleration removes the whine (r/snapmaker) |
| Square-corner velocity, mm/s | 8 | 8 | 6 | 5 | Klipper default is 5 |
| Z acceleration, mm/s² | 500 | 250 | 200 | 150 | Snapmaker wiki: "set the Z-axis acceleration to 200". Evening is 250, not 300: with XY acceleration halved, 300 let corners on moves that include Z run 1.10× faster than stock in the firmware's planner; 250 removes that. |
| Z speed, mm/s | 30 | 20 | 15 | 10 | Never below 10, the speed the firmware homes Z at by stall detection (`[stepper_z] homing_speed`). A cancelled print leaves this limit set for the next print's homing. |
| Dock travel speed, mm/s | 400 | 300 | 200 | 170 | Never below 170. The cap is a top speed for every move, and the firmware's own nozzle wipe (`INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD`, F10000 = 166.7 mm/s) can run under it: in `PRINT_END` when the owner has chosen to unload filament at the end, and when a print paused on a tool change resumes. 170 is also the macro pack's floor. |
| Auxiliary fan | profile | profile | ≤ 50 % | off if the filament allows | "Allows" is read from the file's `; filament_type` list: any PLA, PHA, TPU, TPE, PVA, BVOH, EVA or PE, or no list at all, keeps it at ≤ 50 % with a warning |
| Top cover fan, lowest speed | 60 % | profile | 30 % | off | See rewrite rule 5 |

`validatePolicy` refuses a custom policy below either floor.

These are starting values. They become measured values as owners submit readings from the noise meter.

**Protect surface finish**: outer-wall speed and acceleration are left exactly as sliced, because a speed change part-way up a print can show as a change in sheen. It is on by default only when the plan leaves some layers as sliced (quiet hours). A whole quiet print changes nothing part-way up, so there is nothing to protect; an A/B test changes part-way on purpose, and protected walls would blur what it measures.

The part-cooling fan is not reduced by default. Less cooling changes print quality, so it is an explicit option.

## Rewrite rules

The rewriter changes as little as it can and never changes geometry or extrusion.

1. **Speed** is capped by rewriting `F` on move lines. This is stateless: a cancelled print leaves nothing behind in the firmware. At a mode boundary the modal feed rate is re-stated so lines that inherit `F` behave as sliced.
2. **Acceleration** is capped by rewriting the slicer's own `SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…` lines, keeping their ratio. `SM_PRINT_PREEXTRUDE_FILAMENT` does not change the acceleration in force: measured in the firmware, its own `M204 S10000` sits inside a save/restore pair, and it runs only the first time each toolhead is used ([EVIDENCE.md](../verify/EVIDENCE.md)).
3. **Dock speed**: `SET_VELOCITY_LIMIT VELOCITY=<cap>` is placed before the `T<n>` line and `VELOCITY=<stock>` straight after the tool change. Inside `T<n>` (`_cmd_SWITCH_EXTRUDER`, `klippy/kinematics/extruder.py`) the only moves faster than the cap are the long traverses at `fast_move_speed: 400`; the insertion into the dock (`slow_move_speed: 60`) and the grab (`grab_speed: 10`) are below every cap. The pin checks after the moves wait for the moves to finish (`toolhead.wait_moves()`, then up to 10 retries 0.2 s apart), so slower moves change no timing the tool change relies on.
4. **Z limits and corner speed** are set at the start of a quiet stretch and restored at its end. When the last layer is quiet, the end block runs under the same limits (`PRINT_END` parks the toolhead and lifts the bed) and stock values are restored on the lines after it, which the firmware still runs.
5. **The top cover's fan.** Every Snapmaker profile writes `SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.6 DELAY_OFF=0` (45/51 for some filaments) before a print that needs a cool chamber, and neither the slicer nor the touchscreen offers another speed. The firmware takes `FAN_SPEED` as the lowest speed: `_handle_cool_chamber_mode` raises the fan by itself as the chamber passes `DESIRE_TEMP` and runs it flat out at `ALARM_TEMP`. Hush repeats that line with a lower `FAN_SPEED` where a quiet stretch starts, because the firmware forgets every setting of a mode when it is set again, and repeats the sliced line where the stretch ends. Both temperatures stay as sliced. A cover that heats the chamber (`MODE=3`, ABS and ASA) runs its other fan, which also filters the air, and is left alone; so is a line that switches the firmware's own control off (`DYNAMIC_FAN_CONTROL=0`). The command moves nothing and changes no timing. On a printer without the cover the firmware ignores it.
6. **Remaining time.** `M73 P… R…` progress lines and the `; estimated printing time` header are rewritten to the predicted times of the quiet file. Klipper itself reads only `P`; whether the touchscreen reads `R` is not known.
7. Extrude-only moves (retract, prime), temperatures, flow, pressure advance, and the comment fields the firmware parses are never touched.
8. Every changed or added line carries a `; hush` comment with its sliced values, so `unhush` restores the original byte for byte. The header gains a `; hush:` block describing the plan.
9. For `.gcode.3mf`, the G-code member is replaced and its `.md5` member is rewritten as 32 upper-case hex characters with no newline, which is what the firmware checks. The plate's `prediction` in `Metadata/slice_info.config` is set to the predicted time. Every other member (thumbnails, `plate_N.json`, filament mapping, project settings) keeps its exact bytes.

### Boundary conditions

What the firmware does when a quiet print is interrupted, from `u1-klipper` at `ec74215` (files under `klippy/extras/` and `lava/` unless named). None of this was run on a printer.

- **Pause and resume.** `PAUSE` saves the acceleration and the feed rate and `RESUME` puts them back (`SAVE_GCODE_STATE`/`RESTORE_GCODE_STATE` in `gcode_move.py`, called from `pause_resume.py`); fan speeds are saved and restored too. Corner speed and Z limits are not touched. A resumed print carries on quiet.
- **A pause or an error during a tool change.** The firmware runs a pause that is waiting between two lines of the file (`virtual_sdcard.py` `work_handler`, `gcode_mutex.test()`). A pause pressed while `T<n>` runs therefore happens before the line that lifts the dock cap, and so does a failed tool change, which pauses the print and runs `T<n>` again on resume (the file position is not advanced past a line that raised an error). The pause and resume routines (`INNER_PAUSE`, `INNER_RESUME` in `fluidd.cfg`) then run under the dock cap. It is never below 170 mm/s, above the fastest of their own moves (the nozzle wipe at 166.7 mm/s), so they run at their designed speeds and only their travel is slower. After resume the file continues and lifts the cap.
- **Cancelled prints.** Klipper keeps `SET_VELOCITY_LIMIT VELOCITY`, corner speed and the Z limits until they are set again or the firmware restarts. `CANCEL_PRINT` and `PRINT_START` set none of them, and of these limits Snapmaker Orca's start G-code sets only the acceleration (`M204 S10000`). Speed (`F`) is stateless and the next file sets its own acceleration. A cancel inside a quiet stretch leaves the level's corner speed and Z limits: the next print homes Z under them (the 10 mm/s floor keeps that homing move at its designed speed, and the move sets its own Z acceleration, `homing_xyz_override.py` `_z_hop_move`), and its bed-mesh probing puts the Z limits back to 500 mm/s² and 30 mm/s (`SHAKE_Z`, the mesh's `first_raise_tool_gcode` in `printer.cfg`). A cancel pressed during a tool change or during `PRINT_END` also leaves the dock cap, 170 to 300 mm/s, as the top speed of every move until the printer restarts: the next print runs slower than sliced but otherwise as designed. To clear all of it, restart the printer (or `FIRMWARE_RESTART`), or type `SET_VELOCITY_LIMIT VELOCITY=500 SQUARE_CORNER_VELOCITY=8`, `SET_MAX_Z_ACCEL A=500` and `SET_MAX_Z_VELOCITY V=30`. The macro pack's `HUSH_OFF` does not do this: it restores only limits the macro pack itself set.
- **Power-loss recovery.** Klipper restarts, so every limit is back to stock. Recovery (`virtual_sdcard.py` `restore_print`, `GCodeStateTracker`) replays the file from its last saved point and puts back the acceleration (`M204`, `SET_VELOCITY_LIMIT ACCEL`), the corner speed, the feed rate and the fan speeds it recorded, so those resume quiet. It does not track `SET_MAX_Z_ACCEL`, `SET_MAX_Z_VELOCITY` or `VELOCITY`. A print recovered inside a quiet stretch therefore has stock Z limits until that stretch ends, because Hush sets them once per stretch. Hush does not restate them on every layer: each of those commands prints a line on the console (`klippy/toolhead.py`). A recovered print can never resume under a dock cap; one that resumes at a `T<n>` line runs that tool change at stock speed.
- **Filament runout and auto-replenish.** The firmware pauses. When auto-replenish takes over it switches to another toolhead itself (`INNER_RESUME REPLENISH=1` runs `T<n> A0`); that switch is not in the file and runs at stock dock speed. The rest is a pause and resume, as above.
- **Limits edited in the printer's configuration.** Hush restores the stock values of `lava/printer.cfg` (500 mm/s, corner 8, Z 30 mm/s and 500 mm/s²) unless the file itself sets others; a G-code file cannot read the printer's configuration. On a printer whose `[printer]` section was edited (possible with the Extended Firmware), the lines that end a quiet stretch put the stock values back.
- **Firmware routines inside quiet layers.** The first use of a toolhead runs `SM_PRINT_PREEXTRUDE_FILAMENT` after the dock cap is lifted (`checkInvariants` fails a file where it is not). It sets its own `M204 S10000` and feed rates; only the level's corner speed applies to it, and its cut-off strokes reverse direction, where the corner speed makes no difference (`Move.calc_junction` in `klippy/toolhead.py`). `PRINT_END` lifts the bed at the level's Z speed, which only makes it slower.
- **The start block** (homing, calibration, purge) is never changed. When it falls inside quiet hours the report says so.
- **Mode changes happen at layer boundaries.** A layer that would cross into quiet hours is printed quiet.
- **Clock drift.** Quiet hours are placed using predicted time from a stated start time. A margin (default 10 minutes) is applied on both sides of the window.
- **Files Hush has already processed** are detected by the header block and re-planned from the original values recorded in the `; hush` comments.
- **Not a U1 file.** Hush refuses files whose `printer_model` is not a Snapmaker U1 unless forced.

## Quiet hours and finish-by

For each level, the whole file is rewritten at that level and simulated, which gives the time of every layer at every level. The scheduler then walks the layers in order with a clock: a layer gets the quiet level if any part of it falls inside a quiet window (with the margin). Windows can name levels of their own; where two overlap, the quieter one holds. The final file is simulated once more and that prediction is what the report shows.

### A time to keep to

With a finish-by time or a time budget, a print that would be late gets looser limits, by no more than it needs (`packages/core/src/tune.ts`, `DeadlineSearch` in `choice.ts`).

- **One number says how loose.** 0 is Silent, 1 Night, 2 Evening, 3 the printer's own limits, with everything in between. A policy loosened to a position has each cap raised to what that position allows and never lowered. Fan ceilings stay, because fans cost no time.
- **The search simulates, it does not guess.** The layer times known already give an estimate for any position. The file for that position is made and simulated, and the estimate is bent to run through the result. Each further try lies between a position known to be late and one known to be in time, at most five in all; most prints need one or two.
- **It aims early for a clock time.** The target is the margin (10 minutes) before the finish-by time, because neither the start nor the prediction is exact. A budget has no margin.
- **When even the sliced print is late,** the limits go no looser than Evening's, and the report says by how much it misses. When the time allows less than 20 seconds of slowing, nothing is changed and the report says that.

### One simulation per level, however many plans

The time of a layer at a level does not depend on the hours, so it is worked out once per file and level and kept (`HushSession`, `packages/core/src/hush.ts`). A new start time, new hours or a new finish-by time only walks the layers again, which is arithmetic (`previewPlan`). The final file is still made and simulated from end to end, and its report replaces the preview.

## The web page

The page never asks the owner to run anything. Opening a file starts one worker, the desk (`apps/web/src/engine/desk.ts`), which does what is on the screen first: the print as sliced, the chosen level, the finished file, the replay of the shown layer, then the other levels. Up to three helper workers plan levels side by side, as many as the computer has cores and memory for; a helper that fails costs time, not the answer. While something is dragged the page draws previews and the desk makes no file. When the hand lets go, the file for that plan is made. The page that compares two files has a worker for each, and takes its figures and its sentence from the same code as `hush compare` (`packages/core/src/compare.ts`).

A video of the replay (`apps/web/src/player/movie.ts`) is the replay's own drawing on a canvas of 1280 by 720, recorded by the browser's `MediaRecorder` while it plays, with the motors' tones as its audio track. Both sides show the same moves (`stretch.ts`). Chrome takes seconds to find its encoder, keeps the sound in that time and drops the pictures, so a first recording runs until its first picture is encoded and is thrown away.

The start page is rendered into the HTML when the site is built, so it is on the screen before the script has loaded, and the other pages are fetched once it is idle. A service worker keeps the site for use without a connection. The page that `hush ui` serves is the same build without the service worker.

**Languages.** The start page, the page that quiets a file, the one that follows a print, the test prints, the header and the footer are in English, German and Chinese; the other pages are in English and say so to a screen reader. `apps/web/src/i18n` holds every word, and the type of the other languages is taken from the English one, so a missing text does not compile. `pages.ts` says which pages are translated and which parts of the texts they need; a part is fetched with its page and only for a reader of that language, and a page changes its language only when all of its texts are there. The engine speaks English and gives every message a code. The page words it by that code, and shows the English sentence, marked as such, where there is none of its own. Files, reports for the forum and the command line stay English. The language is the one in the address (`#/?lang=de`), else the one chosen in the header, else the browser's. The English page is in the HTML; `build/boot.js` hides it before the first paint for a reader who gets another language.

**Numbers on the site are read, not typed.** The figures of the proof page come from `verify/evidence/` and this file when the site is built (`apps/web/build/evidence.ts`), those of the comparison from `tools/slice/compare-ways.ts`, and a test plans one of its prints again. The proof page also runs the simulator in the browser on a sample or the reader's own file, and counts every move over a limit without asking the engine that wrote the file (`apps/web/src/proof/audit.ts`).

## Night hours on the printer

A print file does not know the clock. `firmware/hush.cfg` does: its macros wrap two stock commands, `SET_VELOCITY_LIMIT` and `M204`, note what the print asks for, and pass on the lower of that and the level's ceiling. [firmware/README.md](../firmware/README.md) has the reasons, the limits and the tests.

`packages/printer` puts it there. What it does on a printer, in this order (`src/night.ts`):

1. Refuses if the configuration is locked (Advanced Mode is off) or a print is running.
2. Writes `hush.cfg` with the owner's hours in it, and keeps the main configuration as `printer.cfg.before-hush` before it adds one include line. The Extended Firmware gets the file in its own folder and no include line.
3. Restarts Klipper and waits for it to go and to come back. If it does not come up, or comes up without the macros, every file is put back and Klipper is restarted again.
4. Compares the printer's clock with the computer's and tells the macros the difference. The printer's clock is left alone.

New hours need no restart: the file is written, and the running macros are told the same.

It is tested against Snapmaker's Klipper and Moonraker, live in Docker, with no machine behind them (`packages/printer/test/live`).

## A/B test mode

To measure the difference with one ordinary print, Hush can alternate normal and quiet blocks. The first two layers print as sliced; then blocks alternate, starting with normal, and switch only at layer boundaries.

**Block lengths** come from a fixed seeded sequence between 90 and 240 seconds. On a print too short for 20 such blocks the whole range shrinks, down to 50 seconds; where one layer takes longer than the shortest block, blocks are one, two or three layers. The meter compares neighbouring blocks and needs at least four pairs, so the number of blocks is what makes a result firm: the three sample prints give 11, 18 and 19 at Night. Alternate layers often run their infill in the other direction, so a test holds every sample's quiet and normal blocks to an even mix of odd and even layers. The report warns when a print yields fewer than 8 blocks, which happens when it has few, long layers.

**Three levels in one print** (`abLevels`): the quiet blocks take turns at Evening, Night and Silent, in an order that gives none of them the early or the late layers. Each level needs blocks of its own, so the blocks are shorter and the warning comes below 24. How the meter decides which level is enough, and how often it is right, is in [`packages/acoustics`](../packages/acoustics/README.md#which-level-is-enough).

**Timing.** The meter must know when each block printed. The owner taps once when the first layer starts. Heating before it takes minutes more or less than predicted; from the first layer on, the prediction is within a second an hour of the firmware's own planner. A second tap in the later half corrects the pace, which matters when tool changes wait for a hotend. With the times known, nothing is searched for in the sound, so the interval means what it says and "no difference" is a result like any other. Without a tap the meter still tries to find the pattern of block lengths in the sound, and nearly always has to say it cannot tell: `packages/core/scripts/ab-study.ts` compares the two on simulated recordings, and the table is in [`packages/acoustics`](../packages/acoustics/README.md#one-tap).

The meter link carries the plan as text (`#/meter?plan=hp2~…`, codec in `@u1-hush/acoustics`): when the first layer starts, and the times and first layer number of every block. The start routine, the two lead-in layers and the end block are in none of them, because they heat, probe and park instead of printing. The link of any other print is for the meter's night log: it adds at most 40 points of layer number and time and the tool changes between them, so that a loud moment in the night can be put next to what was printing. The meter reports quiet minus normal in dB with a 95 % interval. Phones are uncalibrated, so levels are relative; a difference of two levels on the same phone in the same spot is a real dB difference. Audio is processed on the phone and never stored or sent.

## Verification

`verify/` builds Snapmaker's `u1-klipper` at the firmware 2.2.0 commit in Docker and runs it in batch mode with the shipped `lava/printer.cfg` and `lava/fluidd.cfg`. This technique was pioneered for the U1 by the u1-dryrun project. It gives four checks that do not need a printer:

1. **Acceptance.** Every file Hush writes is run through the real firmware code. Any error fails the check.
2. **Timing.** Per-layer times from the firmware's own planner are compared with the simulator's prediction for the same file.
3. **Caps.** Every move the firmware plans in a quiet layer is checked against the level's caps, using only the firmware's trace and the file's layer markers.
4. **Round trip and containers.** `unhush` gives back the input byte for byte; `.gcode.3mf` checksums match.

`bash verify/matrix.sh` runs all four over every committed sample × 3 levels × 4 plans (whole print, quiet hours, A/B test, every option at once) and writes the tables in [EVIDENCE.md](../verify/EVIDENCE.md). CI runs it on every push.

### Files nobody sliced

Real files only show what slicers do today. `packages/core/test/fuzz.ts` makes files up: random moves, arcs, wipes, limits, fans, tool changes, comments, number formats and line endings, in the shape of a U1 file, with random levels, own limits, hours, finish times and budgets. Each one must come out within the rules of `checkInvariants`, with no move or corner faster than sliced and none above a limit without a reason, and must be restored byte for byte. 300 run with the tests. For more:

```
cd packages/core
HUSH_FUZZ=20000 npx vitest run test/fuzz.test.ts
```

It found two faults, both fixed with a test of their own: a file that never states an acceleration kept the printer's own at night, and a chamber light the file switched on after its first layer stayed off after the quiet hours.

What this cannot show is sound. That is measured on real printers with the noise meter, and the results are published with the project.

## Conventions for contributors

- TypeScript, strict, ES modules, no runtime dependencies in `sim` (and only `fflate` in `core`).
- Inputs and outputs are `Uint8Array`. Files can exceed 100 MB: scan bytes, do not split the file into an array of line strings.
- Tests with `vitest`. A test must fail if the behaviour it covers is removed.
- Comments explain why, not what.
- Every constant that comes from the firmware or a profile names its source file.

What a change has to keep, and how to check it: [CONTRIBUTING.md](../CONTRIBUTING.md).
