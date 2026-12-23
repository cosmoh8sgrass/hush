# Hush on the printer: night hours, and quieting a running print

`hush.cfg` is a set of Klipper macros for the Snapmaker U1. It does two things:

- **Night hours.** Give it the hours once. Every print that runs in them is quiet from its first
  layer on, and as sliced outside them, with no file to process and nothing to type.
- **By hand.** Type `HUSH` in the Fluidd console during a print, and the printer holds lower speed
  and acceleration limits until you type `HUSH_OFF` or the print ends.

The limits stay in place through tool changes and through the slicer's own acceleration lines,
which a limit typed by hand does not.

This is the on-printer part of [Hush](../README.md). The main Hush tool rewrites sliced G-code
and needs nothing installed on the printer.

> **Status: checked in simulation only. It has not been run on a physical U1.**
> Everything below was checked by running Snapmaker's published firmware source
> ([u1-klipper](https://github.com/Snapmaker/u1-klipper), firmware 2.2.0, 2.1.0, 2.0.0 and 1.6.0) in Klipper's batch mode
> on a computer. No motor has moved under these macros. Read
> [What was not verified](#what-was-not-verified) before you load it, and do the
> [ten-minute test](#ten-minute-owner-test) with a hand near the stop button.

## What it does

- `HUSH` holds a ceiling over XY top speed, XY acceleration, corner speed, bed speed and bed
  acceleration, from the first layer on.
- It only lowers limits. If the print asks for less than a ceiling, the print's value is used.
  (One side effect on planned corner speeds is described under [Corner speed](#corner-speed).)
- It lasts across tool changes, pause and resume, and the slicer's `SET_VELOCITY_LIMIT` lines.
- `HUSH_OFF` gives back what the print last asked for. (Two cases where the print stays slower
  for a moment are items 9 and 10 under [Limitations](#limitations).)
- When the print finishes, is cancelled or stops on an error, quiet mode ends by itself and the
  limits are restored.
- While it is off it changes nothing: in simulation a print with the file installed and quiet
  mode off is move for move the same print.

## What it does not do

- It does not change the tool path, temperatures, flow, heaters or the hotend fans.
- It does not edit or replace any stock macro. It wraps two stock commands,
  `SET_VELOCITY_LIMIT` and `M204`, and passes every line on to the stock code.
- It does not slow the start sequence (homing, bed levelling, nozzle cleaning, first purge).
- It does not slow the purge, filament cut-off and nozzle wipe behind the bed.
- It cannot lower the acceleration of the tool change itself. An optional separate file can:
  see [Softer tool changes](#softer-tool-changes-optional).
- It cannot slow print moves and travel moves separately. The G-code rewriter can.
- It leaves the unload at the end of a print alone. If the printer is set to unload the filament
  then (`end_unload_filament`), it takes each tool the print used, heats it, blows for 5 s with the
  part fan at full speed and wipes at 10,000 mm/s². That choice can only be changed between prints,
  so `hush status` and the page of `hush ui` tell you during the print that it is coming.

## Commands

| Command | What it does |
|---|---|
| `HUSH` | Quiet mode at the default level (`night`). |
| `HUSH LEVEL=evening` | Also `night` or `silent`. Typing it again with another level changes level. |
| `HUSH NOW=1` | Do not wait for the first layer. Only for files with no layer counter. Only accepted while a print is running. |
| `HUSH UNTIL=07:00` | Quiet mode until seven, by the printer's clock, for every print until then. Takes `LEVEL=` too. While quiet mode is already on it only sets the end. |
| `HUSH ACCEL=3000 VELOCITY=250` | Limits of your own, for the ones you name. The rest come from the default level, or from `LEVEL=`. See [Your own limits](#your-own-limits). |
| `HUSH FOR=60` | Quiet for the next 60 minutes, up to a day, from print to print. |
| `HUSH_OFF` | Quiet mode off. Limits go back to what the print last asked for. |
| `HUSH_OFF UNTIL=22:00` | Loud until ten. Then the night hours decide again. Without night hours the level you had, or else the default level, comes on. |
| `HUSH_TOGGLE` | One button: off if quiet mode is on or waiting, on if it is off. Takes the same as `HUSH`. |
| `HUSH_STATUS` | What is in force, what the print asked for, and why quiet mode is waiting if it is. On firmware 2.2.0 also whether Snapmaker's Motor Vibration Compensation is calibrated. |
| `HUSH_NIGHT START=22:00 END=07:00` | Night hours, until Klipper restarts. Add `LEVEL=` for another level than `night`. To keep them, put them in the file: see [Night hours](#night-hours). |
| `HUSH_NIGHT HOURS="19:00-22:00=evening,22:00-07:00=silent"` | The same with several spans, and with days of the week if you like. |
| `HUSH_NIGHT` | Says which night hours are set. `HUSH_NIGHT OFF=1` ends them. |
| `HUSH_CLOCK` | The time night hours go by. `HUSH_CLOCK NOW=21:45` corrects it, `HUSH_CLOCK NOW=21:45 DAY=fri` the day as well. |
| `HUSH_IN MINUTES=30` | Quiet mode in 30 minutes. `MINUTES=0` means now. 0 to 10080. |
| `HUSH_IN MINUTES=30 FOR=480 LEVEL=silent` | The same, then off again 480 minutes after it came on. |
| `HUSH_CANCEL_TIMERS` | Remove pending timers. Quiet mode itself stays as it is. |

Good to know:

- `HUSH` typed with no print running waits, and comes on at the first layer of the next print.
- `HUSH` typed during the start sequence, a pause or a firmware routine also waits.
  `HUSH_STATUS` says which.
- **Do not type `HUSH NOW=1` before the first layer has begun.** It skips the wait for the
  layer counter, so the ceilings would apply to whatever is left of the start sequence.
- `HUSH_IN` counts minutes from the moment you type it. For a time of day use `UNTIL=`, once, or
  night hours, for every day.
- Fluidd and Mainsail show a button for each macro whose name does not start with an underscore, so
  `HUSH_TOGGLE` is there as soon as the file is loaded. For a button on your phone or in Home
  Assistant see [SMART-HOME.md](../docs/SMART-HOME.md).
- A pending timer outlives the print. If the print ends first, the timer still fires and arms
  quiet mode for the next print. `HUSH_CANCEL_TIMERS` removes it, and a time given with `UNTIL=`.
  So does a restart.
- Quiet mode switched on by hand, and timers, are kept in memory only. After a Klipper restart the
  printer is on stock limits. Night hours in the file start again by themselves.
- After a power-loss recovery the limits are stock too, except for one. The firmware notes the
  corner speed during a print and sets it again, so a quiet one (5 to 8 mm/s) stays until the next
  restart. Nothing breaks: prints take a little longer. `hush reset` or a restart ends it.
- To keep quiet mode armed for every print, set `variable_keep: True` in `hush.cfg`.

## Night hours

One line near the top of `hush.cfg` holds them. `hush night` and the web page fill it in for you:

```
variable_night_hours: '22:00-07:00=night'
```

| Write | To get |
|---|---|
| `''` | No night hours. This is how the file ships. |
| `'22:00-07:00=night'` | The same every day. Without `=level` it is the default level. |
| `'19:00-22:00=evening,22:00-07:00=silent'` | One level after the other. |
| `'22:00-07:00=night fri-sat 23:00-09:00=night'` | Other hours for the nights that start on Friday and Saturday, so it stays quiet until 09:00 on Saturday and Sunday. |
| `'22:00-07:00=night sat+sun off'` | None that start on a Saturday or a Sunday. |

- Hours belong to the day they start on. Hours without a day are for the days that have none of
  their own.
- Where two spans overlap, the level with the lower acceleration holds.
- When one span hands over to the next during a print, the limits go straight from one level to the
  other, between two lines of the file. If the print is paused or a firmware routine runs at that
  moment, the change waits until it is done.
- A `hush.cfg` from before this had `variable_night_start`, `variable_night_end` and
  `variable_night_level`. They still work where you set them yourself, and `hush night` turns them
  into the new line when it updates the file.

- When the hours begin during a print, quiet mode comes on at once, or at the first layer if the
  print is still in its start sequence. When they end, the print goes back to what it asked for.
- `HUSH_OFF` during the night means "not tonight", to the end of the last span. The next night is
  quiet again. Hours that go round the clock have no end, so there it means until you type `HUSH`.
- `HUSH` typed by hand wins over the schedule until you type `HUSH_OFF` or the print ends.
- With no hours set, no timer runs at all.

**The clock.** Klipper gives macros no clock. Snapmaker's Klipper does not sandbox its macro
templates, though, so a macro can reach the clock of the computer inside the printer, which is
what `hush.cfg` does every 20 seconds while hours are set. If the printer has never been online,
its clock starts in 1970; Hush sees that and waits instead of guessing. If you give it the time but
not the day, the hours of every day count. If a later firmware closes
this door, `HUSH_CLOCK` says there is no clock and nothing else changes.

If the printer is on another time zone, type `HUSH_CLOCK NOW=21:45` with your own time. It says
the day it now goes by, and which number to put in `variable_clock_offset`. If the day is wrong,
add it: `HUSH_CLOCK NOW=21:45 DAY=fri`. `hush night` compares the clocks and does this for
you. An offset does not follow daylight saving time if the printer's zone does not.

## Levels

The values are the G-code rewriter's levels, [`packages/core/src/levels.ts`](../packages/core/src/levels.ts), after the two floors below.

| | evening | night | silent | stock config |
|---|---|---|---|---|
| XY top speed, mm/s | 300 | 200 | 170 | 500 |
| XY acceleration, mm/s² | 5000 | 2500 | 1200 | 20000 (sliced files ask for up to 10000) |
| Corner speed, mm/s | 8 | 6 | 5 | 8 |
| Bed speed, mm/s | 20 | 15 | 10 | 30 |
| Bed acceleration, mm/s² | 250 | 200 | 150 | 500 |
| Auxiliary fan, only with `hush_aux_fan.cfg` | not changed | 50 % at most | 50 % at most | |
| Top cover fan, lowest speed while it cools | not changed | 30 % | off | 0 (every Snapmaker profile asks for 60 %) |

Two floors apply, set at the top of `hush.cfg`:

- **XY top speed is never set below 170 mm/s.** The policy table says 120 for silent. The
  firmware's own nozzle wipe runs at 166.7 mm/s and its cut-off strokes at 83.3 mm/s, and a
  top-speed limit cannot tell them from a travel move. So live silent tops out at 170.
- **Bed speed is never set below 10 mm/s.** The firmware homes the bed at 10 mm/s by motor
  stall detection.

### The chamber light

Off unless you want it. With `variable_light_off: True` in the settings, the light in the chamber
goes off with the first layer that runs quiet.

**The camera then sees nothing.** A timelapse stays dark, the app shows a black picture, and the
printer's own check for failed prints cannot see one. That check runs in closed software, so we do
not know what it makes of a dark picture. Leave the light on if you rely on it at night.

- The light comes back as bright as it was when the night hours or a timer end, or with `HUSH_OFF`.
- It does not come back with the end of a print, because that may be at three in the morning.
- Switch it on yourself and it stays on for the rest of that print. One that was off already, or
  that you have touched since, is left as it is.

### Your own limits

`HUSH ACCEL=3000 VELOCITY=250` tries numbers out during a print. Type it again with others until it
sounds right to you. The names are those of the table above: `VELOCITY`, `ACCEL`, `CORNER`,
`Z_VELOCITY`, `Z_ACCEL`, `AUX_FAN` and `COVER_FAN`. What you leave out comes from the default level.

To keep them, put them in the settings at the top of `hush.cfg`. Hush types the line out for you:

```
variable_own: {'base': 'night', 'velocity': 250, 'accel': 3000}
```

From then on `HUSH LEVEL=own` uses them, and so do `HUSH_IN` and night hours, as in
`'22:00-07:00=own'`. `base` is the level that gives the rest.

They keep to the rules of the other levels. The two floors apply. Nothing goes above what the print
asks for, so a high number does nothing. If the bed acceleration is high for the XY acceleration,
the corner speed is lowered until no corner is faster than stock allows. A value under 500 mm/s²
(100 for the bed) is raised to that, because it is more likely a slip than a wish: a print at
`ACCEL=30` would take days.

## Install

**In one step**, from a computer on the same network, with
[the `hush` command](../packages/cli/README.md):

```
hush night 22:00-07:00 --printer 192.168.1.42
```

`hush ui` has a button for the same thing. Either one finds the right folder (stock or Extended
Firmware), uploads the file, adds the include line, keeps a copy of `printer.cfg` as
`printer.cfg.before-hush`, restarts Klipper, and checks that the macros are there. If Klipper
does not accept the change, every file is put back and Klipper is restarted again. It refuses
to restart a printer that is printing. `hush night remove --printer …` takes it all off again.
On stock firmware, Advanced Mode must be on first (step 1 below).

**By hand:** install while no print is running. Both ways end with a Klipper restart.

### Extended Firmware

The [Extended Firmware](https://github.com/paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware)
includes every `.cfg` file in `config/extended/klipper/` by itself and keeps that folder across
firmware updates (its `docs/klipper_includes.md`).

1. In Fluidd open **Configuration**, go to `extended/klipper/`, and upload `hush.cfg`.
2. Press **Firmware Restart**.

### Stock firmware

1. On the touchscreen switch on **Advanced Mode** (Settings > Maintenance). Without it the
   configuration folder is read-only in Fluidd.
2. In Fluidd open **Configuration** and upload `hush.cfg` next to `printer.cfg`.
3. Open `printer.cfg`. Directly below its first line, `[include fluidd.cfg]`, add:

   ```
   [include hush.cfg]
   ```

4. Save and restart.

A firmware update rewrites `printer.cfg`, so the include line is gone afterwards and the
console no longer knows `HUSH`. Add the line again.

Some U1 boards use `printer_v2.cfg` instead. The line belongs in whichever file your printer
loads. Only `printer.cfg` is in Snapmaker's public source, so only that one was tested.

These steps were written from the firmware and Extended Firmware sources. Nobody has walked
through them on a printer for this project. Where each one comes from:

| Step | Source | Confirmed |
|---|---|---|
| Extended: every `.cfg` in `config/extended/klipper/` is included, and the folder survives updates | Extended Firmware `docs/klipper_includes.md` | From its documentation only |
| Extended: the folder can be written from Fluidd | Extended Firmware `docs/klipper_includes.md`. Moonraker makes the `config` folder writable only when a flag file is present ([u1-moonraker](https://github.com/Snapmaker/u1-moonraker) `moonraker/server.py`, `FLUIDD_FLAG`), and the Extended Firmware ties that flag to **Advanced Mode** (its `docs/firmware_config.md`). | **Not confirmed** whether Advanced Mode must be on first. If the folder is read-only in Fluidd, switch it on as in stock step 1. |
| Stock 1: Advanced Mode makes the configuration folder writable | The flag check is in Moonraker's source (above). That the stock touchscreen's Advanced Mode sets the flag comes from the Extended Firmware's documentation and community install guides; the touchscreen software is not public. | **Partly**: the flag in source, the switch not |
| Stock 2: `hush.cfg` next to `printer.cfg` | Moonraker's `config` folder is `<data folder>/config`, and Moonraker warns when Klipper's config file is not inside it (u1-moonraker `components/file_manager/file_manager.py`) | Yes, from source |
| Stock 3: `[include fluidd.cfg]` is the first line of `printer.cfg` | [u1-klipper](https://github.com/Snapmaker/u1-klipper) `lava/printer.cfg` at `ec74215`, line 1. The tests include `hush.cfg` exactly this way. | Yes, from source and in simulation |
| Restart reloads the configuration | `FIRMWARE_RESTART`: "Restart firmware, host, and reload config" (u1-klipper `klippy/gcode.py`) | Yes, from source |
| A firmware update rewrites `printer.cfg` | Extended Firmware `docs/data_persistence.md`, and other projects' install notes | From documentation only |
| `printer_v2.cfg` on some boards | Extended Firmware documentation. Snapmaker's public `lava/` folder has only `printer.cfg`. | **Not confirmed** |

### The top cover's fan

If the printer has the top cover, its fan starts at 60 % in every print that needs a cool chamber,
and neither the slicer nor the touchscreen offers another speed. While quiet mode is on, Hush sets
that lowest speed to 30 % (night) or to nothing (silent) and leaves the two temperatures of the
slicer's line alone. The firmware's own control (`klippy/extras/purifier.py`) still raises the fan
as the chamber passes the first temperature and runs it flat out at the second.

Hush waits while the chamber is warmer than the first temperature, never touches a cover that
heats the chamber for ABS or ASA, and gives the slicer's speed back when quiet mode ends. To leave
the fan alone at a level, set that level's `cover_fan` to 100 at the top of `hush.cfg`.

### Optional: auxiliary fan ceiling

`hush_aux_fan.cfg` is a second, separate file. With it, `M106 P2` (the auxiliary fan) is held at
or under the level's `aux_fan` percentage while quiet mode is on. Install it the same way, next
to `hush.cfg` (stock: one more line, `[include hush_aux_fan.cfg]`).

It is separate because it wraps two more stock commands, `M106` and `M107`, which every fan
change of every print then passes through, and because less cooling can hurt overhangs and
bridges. Only `P2` is ever changed. The part cooling fans pass through untouched. The hotend
fans cannot be reached from `M106` at all, and Hush has no command that touches them.

On the Extended Firmware every file in the folder is loaded, so copy this file there only if
you want it.

### Check that it loaded

1. Klipper starts with no error. An error that names `hush.cfg` means it did not load: remove
   it and please report the message.
2. `HUSH_STATUS` answers, for a freshly started printer:
   `Hush: off. 500 mm/s top speed, 20000 mm/s2 acceleration and 8 mm/s corner speed are in force.`
   On firmware 2.2.0 a line about Motor Vibration Compensation follows. If it says "not
   calibrated", run it once on the touchscreen (Settings, Device Calibration): it is Snapmaker's
   own correction of the X and Y motors' steps, and it works together with Hush.
3. `SET_VELOCITY_LIMIT` with nothing after it still prints the stock report: `max_velocity`,
   `max_accel`, `minimum_cruise_ratio`, `square_corner_velocity`.

Fluidd's macro list will show `HUSH`, `HUSH_OFF`, `HUSH_STATUS`, `HUSH_IN` and
`HUSH_CANCEL_TIMERS`, and also `SET_VELOCITY_LIMIT` and `M204`, because wrapping a command makes
it a macro. That is expected. (How Fluidd shows them was not checked.)

### Uninstall

`hush night remove --printer <address>`, or by hand. Stock: delete the `[include hush.cfg]` line
(and the fan line). Extended Firmware: delete the file from `extended/klipper/`. Then restart
Klipper. Hush writes nothing to disk and edits no
other file, so there is nothing else to undo.

## Without installing anything

Three stock commands, typed in the console during a print, give part of the effect:

```
SET_VELOCITY_LIMIT VELOCITY=200
SET_MAX_Z_ACCEL A=200
SET_MAX_Z_VELOCITY V=15
```

They do not end with the print. The top speed stays until you undo it or Klipper restarts. The
two bed limits also go back to stock at the next bed levelling, which resets them. To undo by
hand:

```
SET_VELOCITY_LIMIT VELOCITY=500
SET_MAX_Z_ACCEL A=500
SET_MAX_Z_VELOCITY V=30
```

Keep `VELOCITY` at 170 or more and `V` at 10 or more, for the reasons under [Levels](#levels).

What you cannot hold this way is **acceleration**. Snapmaker Orca writes
`SET_VELOCITY_LIMIT ACCEL=...` before nearly every feature: 367 to 4,165 times per file in the
five sample files used here, once every 0.6 s on average in the busiest one. An `ACCEL` you
type is overwritten by the next such line. Holding a ceiling over those lines is the reason
`hush.cfg` exists.

## How it works

- **Two wrapped commands.** `SET_VELOCITY_LIMIT` and `M204` are renamed with Klipper's
  `rename_existing` and replaced by short macros. Off, the macro hands the line to the stock
  command unchanged. On, it does three things with no move in between: put back what the print
  last asked for, run the stock command on the original line, then read the result and lower
  whatever is above a ceiling. The wrapper never parses or rebuilds the line, so unknown
  parameters, `ACCEL_TO_DECEL`, `MINIMUM_CRUISE_RATIO` and bad input are handled by the
  firmware's own code.
- **A check every 2 seconds**, only while quiet mode is armed or on. It decides when quiet mode
  may start (print running, first layer reached, no firmware routine busy), notices that the
  print is over, and re-applies a ceiling after a firmware routine that writes acceleration
  directly (`RESTORE_GCODE_STATE`, the tool change, resume).
- **Stepping aside.** While the firmware reports one of its own routines running (its main
  state or action code), or the head is behind the bed (Y above 285, where purge, cut-off and
  wipe happen), `M204` passes through untouched and the corner speed is handed back.
- **Bed limits** are lowered once with Snapmaker's `SET_MAX_Z_VELOCITY` and `SET_MAX_Z_ACCEL`,
  and put back to the values in the loaded config.
- **No errors.** On this firmware an error in a line of the file cancels the print. Hush's own
  macros are written never to raise one: on anything unexpected they do nothing and say so in
  the console. No test saw one raise.

## Safety: what each firmware routine gets

"Sliced moves" are the moves the G-code file asks for. Everything else below is a routine the
firmware runs by itself. The last column says what the simulation covered.

| Routine | With quiet mode on | Judgement | Simulated |
|---|---|---|---|
| Start sequence: homing, bed levelling (with its bed shake), nozzle cleaning, first purge | Untouched. Quiet mode does not start before the slicer's layer counter reaches 1. | Not slowed. | Partly. A reduced start block ran identical to stock. Real homing and probing cannot run without hardware. |
| Purge, 5 s cool, filament cut-off, nozzle wipe and discard after a tool change (`SM_PRINT_PREEXTRUDE_FILAMENT`) | The strokes behind the bed are planned exactly as stock, at the routine's own `M204 S10000` and stock corner speed. Only the travel there and back is held to the top-speed ceiling. | Not slowed where it matters. This was the design goal: a weak cut-off stroke can leave filament attached. | Yes. Every such stroke was compared with stock. |
| Tool change (dock, undock) | Travel to the dock is held to the top-speed ceiling (400 mm/s in stock). The dock strokes at 60 and 10 mm/s keep their speed. Acceleration stays at the firmware's 5000 mm/s². Corners inside the dock path follow the level's corner speed: at night level a dock stroke lost at most 0.20 mm/s of peak speed. | Slower travel only. Acceptable. Not as quiet as the rest of the print, because Hush cannot lower the 5000. | Yes. |
| Pause | Travel to the park position at the ceiling instead of 500 mm/s. Acceleration 10000 as stock. | Slower travel only. Acceptable. | Yes. |
| Resume: purge, cut-off, wipe, return | Strokes behind the bed exactly as stock. Return travel held to the ceiling. A check during the pause changes nothing, and quiet mode carries on after the resume. | Not slowed where it matters. | Yes. |
| Filament runout, auto feed, replenish, auto unload, manual load | The firmware announces these. Hush then starts nothing, corrects nothing and passes `M204` through. The top-speed ceiling stays, at 170 mm/s or more. | Not slowed, by design. | Only the announcement, set by hand. The routines need sensors that batch mode does not have. |
| End of print and cancel (`PRINT_END`, `CANCEL_PRINT`) | Their parking moves run under the ceilings. Within about 2 s the limits are restored and quiet mode is off. | Slower parking only. Acceptable. | Yes, for a finished, a cancelled and an error-stopped print. |
| Nozzle check of defect detection (`INNER_DETECT_NOZZLE_STAGE_1`, a travel to X195 Y16 and back) | Held under the ceilings like a sliced travel move. | Slower travel only. Should be acceptable. | **No.** Defect detection does not run in batch mode. |
| Timelapse | Any head move it makes is held under the ceilings. | Slower only. | **No.** |
| Homing during a print | Not expected to happen. XY homing (40 mm/s, `M204 S1000`) is under every ceiling. Bed homing speed is kept by the 10 mm/s floor, but bed acceleration would be the level's 150 to 250 instead of 500. The effect of that on stall detection is unknown. | **Unknown.** If you ever home during a paused print, type `HUSH_OFF` first. | **No.** |
| Power-loss recovery | Klipper restarts, so quiet mode is off and limits are stock, except for the corner speed, which the firmware sets as it noted it. | Slower corners until the next restart or `hush reset`. | **No.** The command it sends was run, the recovery was not. |
| Hotend fans, heaters, extrusion, pressure advance, input shaping, speed factor | Never touched. The two files contain no move, heater, pin or fan command, except the wrapped `M106`/`M107` in the fan file. Retractions accelerate at the lower of the level's acceleration and the extruder's own 5000 mm/s², as they do under any lower print acceleration. | Not affected. | Yes, by a check of the files and of every fan command issued. |

Conclusions:

1. The routines that grip, cut or wipe (cut-off, wipe, purge, dock strokes) keep their designed
   speed and acceleration. In simulation every one of those strokes behind the bed was planned
   exactly as stock.
2. What is slowed inside firmware routines is plain travel: to the dock, to the purge position,
   to the park position, and the parking at the end. That costs time, not function.
3. The tool change stays at 5000 mm/s² and pause and resume travel at 10000 mm/s². That is not
   a risk, it is a gap: those moments are louder than the rest of a quiet print.
4. Three things were not simulated and are judged from reading the source only: defect
   detection, timelapse, and homing during a print.

## Corner speed

One finding goes against "Hush only ever lowers". No limit is ever higher than stock, and no
move ever has a higher acceleration than stock. But at a corner between an XY move and a move
that also moves the bed, or a wipe that pulls filament back, the planned corner speed can be
slightly **higher** than stock.

Why: Klipper works out the corner speed from the corner speed setting and from the ratio of the
move's own acceleration to the XY acceleration limit. A bed move's own acceleration comes from
the bed limit, and that of a wipe with retraction from the extruder limit (5000 mm/s²). Lower
the XY limit by more than that limit and the ratio goes up. For a bed move the factor is

```
sqrt( (bed accel with Hush / stock bed accel)
    * (stock XY accel / XY accel with Hush)
    * (corner speed with Hush / stock corner speed)^2 )
```

| Case, for a file that asks for 10000 mm/s² (a bed move unless it says wipe) | Factor | Seen in simulation |
|---|---|---|
| night, its own corner speed in force | 0.95 | never faster |
| silent, its own corner speed in force | 0.99 | never faster |
| evening, always | 1.00 | never faster (ring file and fixture) |
| night, in the few seconds after a firmware routine | 1.26 | bed file: 48 moves, at most 34.56 against 27.53 mm/s |
| silent, in the few seconds after a firmware routine | 1.58 | helado file: 4 moves, at most 2.83 against 1.79 mm/s |
| evening, a wipe that pulls filament back | 1.41 | not seen in the files here; 8.00 against 5.66 mm/s by the formula |
| night, a wipe that pulls filament back | 1.06 | bed file: 2 moves, 6.00 against 5.66 mm/s |
| `HUSH_OFF` typed during a pause, until the file's next limit line | 2.00 | fixture: 2 moves, 3.58 against 1.79 mm/s |

"After a firmware routine": Hush hands the corner speed back to the routine so that its
strokes are exactly stock, and gets it back at the next check (2 s at most) or at the file's
next `SET_VELOCITY_LIMIT` line, whichever comes first.

The largest difference seen is 7.03 mm/s, at a corner with a bed move, and the acceleration
in those moves is never above stock. They are reported because they are faster than stock, not
because they are thought to be a risk. Nobody has checked what they do on a real bed.

A file that asks for more than 10000 mm/s² gets larger factors. The same arithmetic applies to
any tool that lowers XY acceleration more than bed acceleration, including the G-code rewriter.
Evening's bed acceleration is 250 for this reason: half of stock, the same share its XY ceiling
takes of 10000, which makes its factor 1.00 for a file that asks for 10000.

## Softer tool changes (optional)

> **Status: checked in simulation only. Not run on a physical U1.** Separate from `hush.cfg`.

Owners say the tool change is the loudest moment of a print, and `hush.cfg` cannot soften it.
The firmware runs every tool change at each toolhead's `switch_accel` (5000 mm/s² in
`lava/printer.cfg`) and sets it in its own code just before the dock moves, so a lower limit set
before `T1` is simply replaced (u1-klipper `klippy/kinematics/extruder.py`, read at line 554, set
at 1578 and 1675). No G-code command writes `switch_accel`: in the whole firmware source it
appears only there and in the four `[extruder]` sections of `printer.cfg`.

It is a config option, so a config file can change it. Two optional files do:

| | `hush_dock.cfg` | `extras/hush_dock.py` (live) |
|---|---|---|
| What it does | Sets `switch_accel` to 2500 for all four toolheads | Adds `HUSH_DOCK ACCEL=<mm/s²>` and `HUSH_DOCK RESET=1` |
| When it applies | Every tool change, day and night, until you remove it | Only while you have set it |
| What it needs | A config folder you can write: Advanced Mode (stock), or the Extended Firmware | Root access (SSH), to copy a Python file into Klipper |
| After a firmware update | Stock: the include line in `printer.cfg` is gone. Extended: still there. | The Python file is gone, and Klipper refuses to start until `hush_dock_live.cfg` is deleted |

Both only lower the acceleration. The dock speeds stay stock: 400 mm/s travel, 60 mm/s into the
dock, 10 mm/s grab. Only the speeding up and slowing down around them gets gentler. The firmware
still puts the print's own acceleration back after every tool change. The same `switch_accel`
also drives the tool park at the end of a print and the tool pick on resume.

**Whether it is quieter is not known.** The dock and the tool meet at 60 and 10 mm/s, and those
speeds do not change. What changes is the 400 mm/s travel to and from the dock, which now starts
and stops with half the force (at 2500).

### What it costs

Time of each tool change, from the firmware's own plan of every move (test V2 below):

| Tool change acceleration, mm/s² | 5000 (stock) | 2500 | 1200 | 1000 |
|---|---|---|---|---|
| Tool change T0 to T1 | 3.45 s | 4.02 s (+0.56) | 5.11 s (+1.65) | 5.45 s (+2.00) |
| Tool change T1 to T0 | 3.31 s | 3.88 s (+0.57) | 4.92 s (+1.61) | 5.24 s (+1.94) |
| Tool park at the end of the print | 1.50 s | 1.74 s (+0.24) | 2.17 s (+0.67) | 2.32 s (+0.82) |

At 2500 a print with 120 tool changes takes about 70 s longer. With quiet mode on, the dock
travel is already held to the level's top speed, so the gentler ramps cost less on top: a tool
change at night (200 mm/s) went from 4.71 s to 4.96 s, one at silent (170 mm/s, 1200 mm/s²) from
4.87 s to 5.53 s.

Only moves are counted. The sensor checks are not moves, and neither is the firmware's 2.5 s wait
for the grip sensor fan; the stock moves already take longer than that, so the wait does not grow.

### Why it should be safe

From the source, not from a printer:

- **Lower is the gentle direction.** Snapmaker's code calls 5000 "lower acceleration to switch
  toolhead" (`extruder.py` line 1547), against 10000 for print travel. The Extended Firmware's
  Max Speed tweak goes the other way, to 12000 and 25000, and its file notes that tool
  confirmation retries were seen at about twice its 12000.
- **No check is timed by the moves.** The firmware confirms a park and a pick by reading the dock
  sensors after the moves have finished (`wait_moves()`, then up to 10 reads 0.2 s apart;
  `extruder.py` lines 1613 to 1642 and 1714 to 1769). The sensor module only records pin states
  (`klippy/extras/park_detector.py`). The one timed wait is the 2.5 s minimum above.
- **The strokes that enter the dock and grab the tool keep their speed.** In simulation all 12
  reach the same 60 and 10 mm/s as stock, and every move outside the tool changes and every limit
  was identical to a print without the file.
- **Floor: 1000 mm/s².** The firmware never moves the carriage slower than that itself (X and Y
  homing, `M204 S1000`). `HUSH_DOCK` will not go below it. In `hush_dock.cfg` it is up to you.

Not touched, on purpose: the purge, cut-off and wipe after a tool change set their own
`M204 S10000`. The cut-off is six 9.5 mm strokes at 83 mm/s (`INNER_CUTOFF_BASE_DISCARD` in
`lava/fluidd.cfg`), and a weaker stroke can leave filament attached. See the
[safety table](#safety-what-each-firmware-routine-gets).

### Install `hush_dock.cfg`

Install while no print is running.

**Extended Firmware:** with Advanced Mode on, upload `hush_dock.cfg` to `extended/klipper/` in
Fluidd and press **Firmware Restart**. It loads after the Extended Firmware's own
`10_max_speed.cfg`, so with Max Speed on, tool changes run at 2500 and keep Max Speed's speeds.

**Stock firmware**, with Advanced Mode on:

1. Upload `hush_dock.cfg` next to `printer.cfg`.
2. In `printer.cfg`, add this line **at the end**, just above the line
   `#*# <---------------------- SAVE_CONFIG ---------------------->`:

   ```
   [include hush_dock.cfg]
   ```

   **Not at the top** next to `[include hush.cfg]`. There `printer.cfg`'s own `switch_accel: 5000`
   is read after it and wins, and the file does nothing.
3. Save and restart. A firmware update removes the line; add it again.

To check: `klippy.log` lists the loaded config at every start. Each `[extruder]` section in it
should show `switch_accel = 2500`. To change the value, edit the four lines in `hush_dock.cfg`
(1200 is the silent level's acceleration; keep all four the same, because a tool change uses the
value of the tool being picked up for the park of the old one too).

To undo: delete the include line (stock) and the file, and restart.

### Install the live module (root needed)

1. Over SSH, copy `extras/hush_dock.py` to `/home/lava/klipper/klippy/extras/`. That is where
   the Extended Firmware puts its own Klipper modules.
2. Upload `extras/hush_dock_live.cfg` where `hush.cfg` is (Extended: `extended/klipper/`; stock:
   next to `printer.cfg`, with `[include hush_dock_live.cfg]` anywhere in it).
3. Restart. `HUSH_DOCK` should answer `Hush dock: tool changes at 5000 mm/s2 (configured: 5000).`

| Command | What it does |
|---|---|
| `HUSH_DOCK ACCEL=2500` | From the next tool change on, 2500 mm/s² or the configured value if that is lower. Below 1000 it uses 1000. |
| `HUSH_DOCK RESET=1` | Back to the configured value. |
| `HUSH_DOCK` | Says what is in force. |

The value lasts until `RESET=1` or a Klipper restart, also after the print ends. With the module
loaded, quiet mode (`HUSH`) sets it to the level's XY acceleration (night 2500, silent 1200;
evening's 5000 is stock), and every way out of quiet mode puts it back. A bad value is refused
with a message and nothing changes; the command never raises an error, so it is safe to type
during a print.

Before a firmware update, delete `hush_dock_live.cfg`: the update removes the Python file, and
Klipper does not start with the section and without the module. Whether the Python file survives
an ordinary restart of the printer was not checked. Snapmaker resets system changes on a restart
unless `/oem/.debug` exists, and the Extended Firmware documents that flag for `/etc` only (its
`docs/data_persistence.md`).

### Not verified

- Anything on a printer: the sound, the grab, the park, the timing.
- The value of `switch_accel` in `printer_v2.cfg` (the second mainboard). It is not in
  Snapmaker's public source.
- That the printer's Python runs the module. The firmware's own code needs Python 3.6 or later,
  and so does the module.

## Limitations

What a pure-macro pack cannot do on this firmware:

1. **Tool-change acceleration (5000) and pause and resume travel acceleration (10000)** are set
   inside firmware code. No macro can lower them. The tool change's can be lowered by a config
   file: see [Softer tool changes](#softer-tool-changes-optional).
2. **One XY top speed.** The firmware has one limit for print moves and travel moves, and the
   firmware's own wipe needs 166.7 mm/s. So live mode cannot slow print moves on their own, and
   silent tops out at 170 mm/s.
3. **No signal when a firmware routine ends.** Hush finds out at its next check or at the next
   limit line. Until then the print's own corner speed is in force (see above).
4. **Bed limits cannot be read by a macro.** Hush reports them from its own record. If the file
   itself sets `SET_MAX_Z_ACCEL` or `SET_MAX_Z_VELOCITY` during quiet mode, the file's value
   wins and Hush does not notice. A file that Hush made quiet is such a file. When quiet mode comes
   on in the middle of one, the bed gets the level of the printer, and when it ends, the printer's
   own limits, even if the file was quieter. The bed is then louder than the file meant, and never
   above stock. So use one of the two: quiet files, or night hours on the printer.
5. **The first layer is known only from the slicer's layer counter.** A file without one needs
   `HUSH NOW=1`, typed after the start sequence.
6. **The end of a print is noticed by looking every 2 s**, so the end or cancel routine runs
   under the ceilings.
7. **What you type is not saved.** Quiet mode, timers, `HUSH_NIGHT` and limits typed by hand are
   forgotten on a restart. Night hours and limits written in `hush.cfg` are kept.
8. **Changes apply to moves planned after the command.** Moves already queued, a second or two
   of printing, keep their old limits. `HUSH` and `HUSH_OFF` are not instant.
9. **`M204` is followed downwards only**, because firmware routines leave `M204 S10000` behind.
   A file that sets its acceleration with `M204` and not `SET_VELOCITY_LIMIT` may stay below
   stock after `HUSH_OFF` until its next `SET_VELOCITY_LIMIT` line. Never above.
10. **`HUSH_OFF` during a pause.** Resume restores the acceleration that the pause saved, which
    is the lowered one. The print stays at it until the file's next limit line. Never above
    stock. With `hush_aux_fan.cfg` the same goes for the auxiliary fan, also when the night hours end
    during the pause: it stays at the level's ceiling until the file's next line for that fan, and a
    file may have only one. `M106 P2 S178` puts back the 70 % of Snapmaker's PLA profile.
11. **A rejected line shows the renamed command** in its error, for example
    `Error on '_HUSH_BASE_SET_VELOCITY_LIMIT ACCEL=abc': unable to parse abc`. After a rejected
    line typed in the console, the print's own limits are in force until the next check.
12. **Every wrapped line costs host time.** In the test container, in the last run, a
    `SET_VELOCITY_LIMIT` line took 24 microseconds in stock firmware, 62 with the file
    installed and off, and 355 with night on. The run before gave 23, 62 and 341. The sample
    files have such a line every 0.6 to 4.2 s on average. The printer's processor is slower by
    an unknown factor. This was not measured on a printer.
13. **Another config that defines `[gcode_macro SET_VELOCITY_LIMIT]` or `[gcode_macro M204]`**
    (or `M106`, `M107` with the fan file) clashes with Hush. Do not install both.
14. **Macro bodies cannot hold comments** on this config reader, so the reasons are written
    above each section of `hush.cfg`.
15. **Corners with bed moves can be planned faster than stock.** See
    [Corner speed](#corner-speed).

## What was verified in simulation

How: Snapmaker's `klippy.py` at commit `ec74215` (firmware 2.2.0) is started in batch mode on
its shipped `lava/printer.cfg` and `lava/fluidd.cfg`, with `hush.cfg` included by one line
exactly as in the stock install above. A small test module records every move the motion
planner plans and the limits in force. Each scenario is run with and without Hush and the two
are compared. Each scenario runs under Jinja2 2.11.3, which the firmware's requirements file
pins, and under Jinja2 3.1.4.

The same tests pass on firmware 2.1.0 (`7ac453b`), 2.0.0 (`93cb12f`) and 1.6.0 (`10f2f69`), without
S7: these versions have no Motor Vibration Compensation to test beside. Figures on this page are from 2.2.0.

Last full run, before night hours were added: **59 tests passed, 0 failed**, 94 firmware runs for
the tests on a short two-tool fixture file and 30 runs of five real sliced files. **The full suite
has not been run since.** After each later change the tests it could touch were run on both Jinja2
versions, and passed: L1 to L4, S1 to S7, H1 to H11, T1, T3 to T6, G1, G2, N1, N6, R1, K1, C1, U1
and U3. T2 and P2 were run on 3.1.4 only.

The installer has tests of its own, against Snapmaker's Klipper and Moonraker running live
([`packages/printer/test/live`](../packages/printer/test/live)): the include line, the backup,
putting everything back when Klipper refuses, a quiet print with nothing typed, new hours during a
print, a restart, the settings of an older `hush.cfg`, a printer on another time zone and day, and a
removal that leaves `printer.cfg` byte for byte as it was. The same setup tests what `hush on`,
`hush off`, `hush status` and the page of `hush ui` read and send while a print runs.

| Tests | What was checked | Result |
|---|---|---|
| L1 to L4 | The firmware starts with the files included. No stock setting, macro or command is changed. | 189 stock sections compared option by option, none differs. 615 stock commands compared, only `SET_VELOCITY_LIMIT` and `M204` (and `M106`, `M107` with the fan file) changed hands, with their stock code intact under the new name. |
| O1 to O3 | Installed and off, the print is the same print. | 205 planned moves, all limits and the console output identical. 11,284 commands to the motor controllers in 252 streams identical, 10,760 of them step commands. |
| N1 to N5 | `HUSH` in the middle of a print, each level, through two tool changes. | Night: 62 sliced moves, all at or under 2500 mm/s² and 200 mm/s. 44 of them are above that in stock. 50 purge, cut-off and wipe strokes identical to stock. 28 tool-change moves keep 5000 mm/s². |
| R1 to R7 | `HUSH_OFF`, cancel, error stop. | After `HUSH_OFF` every later move is identical to stock. After a cancelled and an error-stopped print the limits are back at what stock leaves (500 mm/s, 10000 mm/s², corner 8, bed 30 mm/s and 500 mm/s²) and quiet mode is off. |
| S1 to S7 | Waiting and status. | Armed before the print: the start runs at stock limits and quiet mode comes on at layer 1. A second print started straight after the first is not caught in quiet mode. `HUSH_STATUS` gives the reason for waiting, and on a freshly started printer prints the line under "Check that it loaded". S7 loads the firmware's own Motor Vibration Compensation and reads its state before a calibration, after one, and switched off. |
| K1, C1 | `variable_keep`, changing level while on. | As described above. |
| W1 to W3, E1 | 18 odd console lines and 5 rejected ones through the wrappers. | The limit in force is always the lower of stock's and the ceiling. The stock command gets the text exactly as typed. Rejected lines give the stock message and the print carries on. |
| A1, B1 | A firmware routine that announces itself. A broken level table. | Hush steps aside. A level with a missing or bad value is refused, nothing is half applied. |
| N6 | Limits of an owner's own, typed and from the settings. | At or under them everywhere, with the floors kept, and no corner faster than stock allows. Unusable numbers change nothing. |
| T1 to T4 | Timers. | T1 and T3 let the real timers fire, with delays of 1.2 s and 2.4 s. T2 refuses 9 bad inputs. **T4 calls the timers' bodies by hand: it shows what a timer does when it fires, not that it fires.** No test waited for a timer of minutes. |
| T5, T6 | `UNTIL=` and `HUSH_TOGGLE`. | Each `UNTIL=` sets the timer to the minutes that are left, lasts from print to print, and hands over to the night hours without a gap. Like T4 these call the timers' bodies by hand. |
| H1 to H11 | Night hours. | With 22:00 to 07:00 in the file and nothing typed, a print is stock to the bit until 22:00, under the ceilings until 07:00, and stock again. Two prints in one night each start at stock limits and go quiet at layer 1. A level typed by hand is left alone, and `HUSH_OFF` lasts for the night. A clock that is not set, wrong or out of reach starts nothing. H8 hands a print from evening to silent at 21:45 with every move on one side or the other of it. H9 goes through a week with overlapping spans, days of their own and a day off, 98 looks at the clock, each compared with a model that is not Hush's code. H6 uses the computer's real clock and Klipper's real 20 s timer; the others set the clock. |
| G1, G2 | The chamber light. | Off at the first quiet layer, dark through a change of level and past the end of the print, back at its old brightness in the morning. A light that a person touched, that was off already, or that the printer is set to switch off after a print is left alone. Without the setting Hush sends no light command. |
| P1 to P3 | Pause and resume. | Both routines complete. 75 strokes behind the bed identical to stock. `HUSH` typed during a pause waits for the resume. |
| U1 to U3 | The top cover, with Snapmaker's own code for it running and a cover said to be plugged in. | At night its fan goes from 60 % to 30 %, both temperatures unchanged. With the chamber at 45 °C the firmware runs it at 39 % by itself (stock: 66 %), at 49 °C at 100 % in both. `HUSH_OFF` gives the 60 % back. A chamber that is already warm, a cover that heats for ABS and a printer without a cover are left alone. |
| X1 to X4 | The fan file. | Auxiliary fan held at 50 % where stock has 70 %. Part cooling fan equal at every check. `M107 P2` from the print is respected. The only fan command Hush issued itself was `M106.9 P2 S127.5`. |
| F1 to F5 | Five real Snapmaker Orca files, each off, on, and on then off. | See the next table. |

| Real file | Lines | Planned moves | Level | Sliced moves under Hush, all within the ceilings | Of those, above the ceilings in stock | Identical to stock after `HUSH_OFF` |
|---|---|---|---|---|---|---|
| bed-for-late-interface | 121,057 | 110,370 | night | 105,081 | 102,635 | 53,413 |
| helado-pipewrx | 131,366 | 117,700 | silent | 111,644 | 110,425 | 47,061 |
| ring | 24,317 | 19,423 | evening | 17,432 | 14,326 | 11,298 |
| sign | 39,532 | 32,699 | night | 28,714 | 24,958 | 17,419 |
| tower-right-edge | 39,644 | 33,018 | silent | 29,013 | 28,813 | 17,507 |

For each real file, installed and off, every planned move and every step command was identical
to stock: between 887,607 and 1,196,031 step commands per file.

Two things about the comparison itself:

- The raw command stream to the controllers is not the same byte for byte even between two runs
  of unchanged stock firmware. The order in which streams are interleaved depends on real time,
  and two kinds of command are timed by the wall clock: driver reads (`spi_send`) and the hotend
  fan pins. The tests compare each stream on its own, leave those two kinds out, name them, and
  run a stock-against-stock control for every real file.
- A check is only worth what it would catch. For every claim of "never faster" the test also
  counts how many moves are above the ceilings in stock, so a pass cannot come from a file that
  was slow anyway.

## What was not verified

- **Anything on a physical U1.** No motion, no noise, no print quality, no heat.
- **The real start sequence.** The start block of each file is reduced for batch mode. Homing,
  probing, the bed shake and nozzle cleaning did not run.
- **Hardware-bound parts of the firmware**, which are switched off in the test config: homing,
  phase stepping (except in S7, where no motor moves), power-loss check, timelapse, filament detection and RFID, accelerometers and
  resonance testing, the cloud link. Commands that belong to them are skipped.
- **Filament runout, auto feed, defect detection.** They need sensors.
- **Power-loss recovery.**
- **The Extended Firmware.** The tests include the file by a line in `printer.cfg`. Whether
  another file in the Extended Firmware already wraps the same commands was not checked.
- **`printer_v2.cfg`** and firmware versions other than 2.2.0, 2.1.0, 2.0.0 and 1.6.0.
- **Which Jinja2 a printer runs.** Both candidates pass.
- **Timers of real length.** The longest timer a test waited for was 2.4 s, and no test sat through
  a real night.
- **The clock of a U1.** Night hours read the clock of the computer Klipper runs on. That works in
  Snapmaker's Klipper on a PC; how a U1 sets its clock and time zone has not been seen.
- **Fluidd**: macro buttons, parameter fields, the upload steps.
- **Reading the bed limits by hand.** The source says `SET_MAX_Z_ACCEL` and `SET_MAX_Z_VELOCITY`
  with nothing after them print the value in force. No test exercised that.
- **Host load on the printer's processor.**

## Ten-minute owner test

Use a small two-colour print of ten minutes or so. Stay at the printer. If anything looks
wrong, type `HUSH_OFF`, or stop the print.

1. **Loaded.** After the restart there is no error. `HUSH_STATUS` answers `Hush: off. ...`.
2. **Idle.** Type `HUSH`. Expect `Hush: night is WAITING. No limit is changed yet.` Type
   `HUSH_OFF`. Expect `Hush: off. It was still waiting, so no limit had been changed.`
3. **Off is off.** Start the print without Hush. Homing, bed levelling, nozzle cleaning, the
   first purge and the first layer must look and sound as they always do.
4. **On.** On layer 2 or later type `HUSH`. Expect `Hush: night is ON. Ceilings: 200 mm/s top
   speed, 2500 mm/s2 acceleration, 6 mm/s corner speed, bed 15 mm/s and 200 mm/s2.` Two lines
   from the firmware about the bed limits (`printer max z ...`) come with it. The printer
   should get quieter within a few seconds. Type `SET_VELOCITY_LIMIT`: it should report
   `max_velocity` 200 and `max_accel` 2500 or less.
5. **Tool change. This is the step that matters.** Watch one tool change closely. The tool
   must dock and the next one undock cleanly. Behind the bed the purge must be cut off and
   dropped, and the nozzle wiped, as on any other print. A purge strand dragged back onto the
   print means the cut-off failed: type `HUSH_OFF` and please report it.
6. **Still on.** After the tool change type `HUSH_STATUS`. It should still say `night is ON`,
   with 2500 or less in force.
7. **Pause and resume.** Press pause on the touchscreen, wait for the head to park, press
   resume. The print must carry on in the right place. A few seconds later `HUSH_STATUS` must
   show the night values in force again: 200, 2500 or less, and 6.
8. **Off.** Type `HUSH_OFF`. The printer should be back to normal noise within a few seconds.
9. **Cancel.** Type `HUSH` again, wait for `ON`, then cancel the print on the touchscreen.
   Within a few seconds the console should say `Hush: the print is over. Limits are restored
   and quiet mode is off.` `SET_VELOCITY_LIMIT` should report `max_velocity` 500.
10. **Next print.** Start any print. Its start sequence must be normal.

If a step goes differently, the firmware version, stock or Extended, the console text and
`klippy.log` are what a report needs.

## Running the tests

Docker is all that is needed. The image holds Snapmaker's firmware source and nothing from this
repository: `firmware/` is mounted when the tests run.

```
docker build -t u1-hush-fwtest firmware/test
docker run --rm -v "$PWD/firmware:/fw:ro" u1-hush-fwtest
```

That runs the 64 fixture tests and reports the real-file tests as skipped. Those need a folder
of U1 G-code sliced with Snapmaker Orca, which this repository does not ship:

```
docker run --rm -v "$PWD/firmware:/fw:ro" -v "$PWD/corpus/dryrun:/corpus:ro" u1-hush-fwtest
```

Options go after the image name: `--only N1,R1` runs named tests (`F` for the real files),
`--jinja old` or `--jinja new` picks one Jinja2, `--jobs 4` sets how many firmware runs go in
parallel, `--no-bench` leaves out the timing. The exit status is 0 when every test passed, 1
when one failed, 2 when the harness itself broke. The full run took four to five minutes on
the computer it was written on.

From Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front of `docker run`, or write the
folders as `D:/...`.

The optional tool change files have their own tests, D1 to D4 and the timing V2, in the same
image (about 15 s):

```
docker run --rm --entrypoint python3 -v "$PWD/firmware:/fw:ro" u1-hush-fwtest /fw/test/dock_tests.py
```

They check, from the firmware's plan of every move, that each tool change runs at the lower
acceleration and that nothing else changes. With `--undo` the same checks run with none of the
files installed, and every test must fail. `--jinja old` runs them under Jinja2 2.11.3.

`hush.cfg` must offer the same levels as the G-code rewriter (`packages/core/src/levels.ts`).
One more test, outside the image because it reads the rewriter's TypeScript with bun, fails
when they drift:

```
python3 firmware/test/levels_match.py
```

It compares each level in `hush.cfg`, the values `run_tests.py` expects in force, and the level
table above with `levels.ts`. Two rules connect them: the top speed is the level's travel speed
(one limit for all moves, see Limitations), and the auxiliary fan is at most halved, never
switched off, because a console command does not know the filament. The CI workflow runs it on
every push.

## Files

| File | What it is |
|---|---|
| `hush.cfg` | The macros. The only file a printer needs. |
| `hush_aux_fan.cfg` | Optional auxiliary fan ceiling. |
| `hush_dock.cfg` | Optional. Lowers the tool change acceleration for good. Must load after `printer.cfg`'s `[extruder]` sections. |
| `extras/hush_dock.py` | Optional, needs root. The `HUSH_DOCK` command, to lower it for a while. |
| `extras/hush_dock_live.cfg` | Loads `hush_dock.py`. Only with that file in place. |
| `test/dock_tests.py` | The tests of the three files above. |
| `test/Dockerfile` | Builds the test image from Snapmaker's firmware source at a pinned commit. |
| `test/run_tests.py` | The tests. Each one states what it proves. |
| `test/levels_match.py` | Fails when `hush.cfg` and the rewriter's `levels.ts` disagree. |
| `test/hush_harness.py` | The Klipper module that records planned moves and limits during a test run. |
| `test/fixtures/two_tools.gcode` | A short two-tool print used by the fixture tests. |

## Licence and credits

GPL-3.0-or-later, like the rest of Hush.

The way the shipped config is made to load without hardware, the image build and the reduced
start block are adapted from [u1-dryrun](https://github.com/DesignMaster-Solutions/u1-dryrun)
(GPL-3.0). The files that use it name it and say what was changed.

The firmware under test is Snapmaker's [u1-klipper](https://github.com/Snapmaker/u1-klipper),
a fork of [Klipper](https://www.klipper3d.org/) (GPL-3.0).
