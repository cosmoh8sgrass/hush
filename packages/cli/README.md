# hush: the command line tool

`hush` rewrites a sliced Snapmaker U1 print (`.gcode` or `.gcode.3mf`) so the layers you choose run with lower speed, acceleration, Z acceleration, dock speed and auxiliary fan. It predicts the time this costs with a port of the firmware's motion planner and tells you before you print. It runs the same engine as the web app at https://u1-hush.cosmocodm2518.workers.dev.

Nobody has measured a Hush print on a real U1 yet, so nothing here claims a noise figure. The report says what changes in the motion.

## Install

**One line.** On Windows, in PowerShell:

```
irm https://u1-hush.cosmocodm2518.workers.dev/install.ps1 | iex
```

On Linux and macOS:

```
curl -fsSL https://u1-hush.cosmocodm2518.workers.dev/install.sh | sh
```

It downloads the program for your computer from the newest release, checks it against the release's `SHA256SUMS`, and puts it where only you use it: `%LOCALAPPDATA%\Programs\Hush` or `~/.local/bin`. It adds that folder to your own PATH when it is not there yet. It needs no administrator rights, and when anything is wrong it leaves everything as it was. The same line updates Hush. It ends by saying how to take it all out again. Set `HUSH_VERSION=0.2.0` first for a certain release, or `HUSH_FOLDER` for another folder.

The two scripts are [install.ps1](../../apps/web/public/install.ps1) and [install.sh](../../apps/web/public/install.sh). They were run on Windows 11 and on Debian with bash, zsh and fish. Nobody has run them on a Mac yet.

**A release file.** Each GitHub release has one program per computer and a Node file. Nothing else needs to be installed.

| File | For |
|---|---|
| `hush-windows-x64.exe` | Windows on Intel or AMD |
| `hush-darwin-arm64` | Mac with Apple silicon |
| `hush-darwin-x64` | Mac with Intel |
| `hush-linux-x64` | Linux on Intel or AMD |
| `hush-linux-arm64` | Linux on 64-bit ARM, for example a Raspberry Pi with a 64-bit system |
| `hush.mjs` | any computer with Node 20 or newer: `node hush.mjs …` |

Check the download against `SHA256SUMS` from the same release: `sha256sum -c SHA256SUMS --ignore-missing` (on a Mac: `shasum -a 256 -c SHA256SUMS --ignore-missing`). On Linux and macOS, make it runnable with `chmod +x hush-*`. The programs are not signed by a developer account, so Windows SmartScreen may ask before the first run, and macOS may refuse a downloaded file until you run `xattr -d com.apple.quarantine hush-darwin-arm64`.

On Windows you can also use it without a command line: drop a print file on the program, or let [`hush explorer install`](#hush-explorer-install-a-right-click-on-windows) add it to the right-click menu. The quiet copy appears next to the file, and the window stays open until you press Enter.

The programs are about 60 to 115 MB because each carries the Bun runtime. `hush.mjs` is 3 MB.

**From the source.** With [Bun](https://bun.sh) and pnpm: `pnpm install` in the repository, then `bun packages/cli/src/main.ts <arguments>`.

## Commands

The examples below are real runs of `hush-windows-x64.exe` on the sample prints in `fixtures/corpus/`. `--start 22:30` is given so the times are readable; without it the start is now.

### `hush <file>`: quiet a print

Writes `<name>_hush.gcode` (or `<name>_hush.gcode.3mf`) next to the input. The input stays as it is unless you add `--in-place`. When nothing needs changing (quiet hours the print never reaches), no file is written.

```
$ hush quad-4t-pla.gcode.3mf --start 22:30
Wrote quad-4t-pla_hush.gcode.3mf
Night for the whole print
  Time       1 h 26 min with Hush, 1 h 16 min as sliced: 11 min longer (+14 %)
  Finish     23:56 if it starts at 22:30; as sliced 23:45
  Switches   none, every layer is quiet
  Limits     travel 200 mm/s, printing 140 mm/s, acceleration 2,500 mm/s², Z acceleration 200 mm/s², dock moves 200 mm/s, auxiliary fan 50 %, top cover fan 30 % until the chamber is warm
  Peaks      speed 200 mm/s (was 500), acceleration 2,500 mm/s² (was 10,000), Z acceleration 200 mm/s² (was 500): quiet layers, moves Hush controls
  Jolts      60 (was 16,093): hard starts and stops in the quiet layers
  Walls      outer walls are slowed too
  Still above these limits in quiet layers:
    - The printer swaps toolheads at a fixed acceleration of its own that a print file cannot change; Hush slows these moves but cannot soften their starts and stops. 1,687 moves, 9 min in all, up to 200 mm/s and 5,000 mm/s².
    - The first time each toolhead is used, the printer runs its own purge and nozzle wipe at its own speed and acceleration, which a print file cannot change. 81 moves, 8 s in all, up to 200 mm/s and 10,000 mm/s².
  Note: Fans are limited in the quiet layers and this print uses PLA, which relies on cooling. Check overhangs and small layers on the first print; a level without a fan cap avoids this.
  Fewer jolts next time: 42 % of them are in "Sparse infill". In the slicer's process settings:
    - Strength, Infill: Internal solid infill pattern, Concentric. Lines that follow the outline turn less often than lines that go back and forth.
    - Strength, Advanced: Infill combination, On. Sparse infill is printed on every second layer, twice as thick. The walls stay as they are.
Times are predicted with a model of the firmware's motion planner. Heating and the start routine are estimates.
To get the sliced file back: hush undo quad-4t-pla_hush.gcode.3mf
```

A jolt is a start or stop that changes the head's speed by more than 100 mm/s at more than 5,000 mm/s². "Fewer jolts next time" reads the settings the file was sliced with and names only those that are not set that way yet. [`hush slicer preset`](#hush-slicer-hush-in-snapmaker-orca) makes a preset of them.

### Several files, a folder, a wildcard

```
$ hush *.gcode *.gcode.3mf --start 22:30
File                         As sliced   With Hush           Added  Finish
box-1t-pla.gcode                25 min      32 min   6 min (+25 %)  23:01
broken.gcode                                               refused
duo-2t-pla-petg.gcode           42 min      51 min   9 min (+23 %)  23:21
quad-4t-pla.gcode.3mf       1 h 16 min  1 h 26 min  11 min (+14 %)  23:56

Refused:
  broken.gcode: This does not look like a sliced print: it has no printer settings and no layers. Export the plate from your slicer as G-code and try again.

4 files: 3 written next to the sliced files, 1 refused. Finish is for each print starting at 22:30.
```

- Give names, folders and wildcards in any mix: `hush prints/ extra.gcode`. Hush expands `*` and `?` itself, because PowerShell and cmd do not. A folder means the files right in it, not in folders below it.
- One refused file does not stop the others. The exit code is 1 when any was refused.
- Quiet copies (`_hush`) found by a folder or wildcard are left out, so running the same line again does not make copies of copies.
- `-o <folder>` puts the quiet files there. `--in-place`, `--send` and the options below work for every file; `--plate`, `--ab` and `--ab-levels` go with one.
- `hush undo` takes folders and wildcards too: `hush undo prints/ --in-place` puts every file in it back that Hush changed.
- `--json` gives `files` (one entry each, with `error` for a refused one), `refused` and `skipped`.

### Pipes

```
$ hush - < in.gcode > out.gcode
$ hush - --level silent < in.gcode.3mf > out.gcode.3mf
$ hush undo - < out.gcode > in-again.gcode
```

`-` reads the print from the standard input and writes the quiet one to the standard output. Every message, the report and `--json` go to the standard error, so nothing gets into the print. A print with nothing to change is passed on as it came. `hush file.gcode -o -` writes a file to the standard output the same way. In PowerShell, run it through cmd (`cmd /c "hush - < in.gcode > out.gcode"`): PowerShell has no `<`, and its `>` rewrites what passes through.

### `hush watch <folder>`: quiet what the slicer exports

```
$ hush watch prints
Watching D:\prints. Every sliced file that lands there gets a quiet copy next to it. Press Ctrl+C to stop.
2 already there are left alone. Start with --all to quiet those without a quiet copy too.
22:31  box-1t-pla.gcode: 32 min, 6 min longer (+25 %). Wrote box-1t-pla_hush.gcode.
```

Start it once and export from Snapmaker Orca to that folder as usual. It takes the options of `hush <file>` that say how to quiet, and your settings.

- A file is taken when its size and time have stood still for two seconds. If it changes again while Hush works on it, the result is thrown away and the new version is taken. The quiet copy appears in one step, never half written.
- An export under the same name is taken again. Hush's own copies (`_hush`) and files it already quieted are left alone.
- A refused file is named with the reason, and the next one is waited for. When the folder goes away (a network drive), Hush waits for it to come back.
- `--in-place`, `-o <folder>`, `--send <address>` and `--to-printer` work as they do for one file. `--all` also takes the files that are already there and have no quiet copy yet. `--json` prints one line of JSON per file.

### `hush relay`: a print host for OrcaSlicer

```
$ hush relay --printer 192.168.1.50
Hush relay for the printer at http://192.168.1.50:7125. Files sent to it are made quiet and passed on.
In OrcaSlicer, open the printer's connection settings: Host Type "Octo/Klipper", Hostname http://127.0.0.1:4875, no API key.
Its Device tab then shows the printer and the quiet mode switch.
Snapmaker Orca does not send U1 prints to such an address: use "hush watch" there.
Press Ctrl+C to stop.
22:31  box.gcode: 32 min, 6 min longer (+25 %). On the printer as box_hush.gcode.
```

For [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer), which prints to a U1 through a print host. Snapmaker Orca opens its own window for the U1 and never uses one (read in its source, version 2.4.3), so with that slicer use `hush watch` or the post-processing script.

- It answers what OrcaSlicer 2.4.2 asks of the host types "Octo/Klipper" and "Moonraker", and nothing else. A `.gcode.3mf` goes to the printer as the G-code of the plate the slicer names.
- A print starts only when the slicer asked for it. The request is passed on after the upload, the printer decides, and its reason for a no is shown in the slicer. `--no-start` never passes it on. A print started over the network does not get the U1's automatic filament-to-toolhead mapping, with or without Hush.
- A file Hush cannot use is not passed on, and the slicer shows why.
- Only programs on this computer can reach it. `--lan` opens it to your network. Files from web pages are turned away in both cases, and only the relay's own page can switch the printer. `--port` picks another port than 4875.
- OrcaSlicer opens the address of its print host as its Device tab, so that tab becomes the relay's page: what the printer does, whether quiet mode is on, waiting or off and why, buttons to switch it for the running print, and the files that were passed on. Any browser shows it too, at http://127.0.0.1:4875. The buttons need Hush's macros on the printer (`hush night`). To keep Fluidd in the Device tab, put the printer's own address in "Device UI" in the same connection settings.
- "Sync filaments" in OrcaSlicer keeps working: the relay passes the slicer's question about the loaded filaments on to the printer. It only passes on questions, never commands.

Tested with the requests read from OrcaSlicer's source, against Snapmaker's Moonraker and firmware in Docker. It has not been used with the OrcaSlicer program itself or a real U1.

### Options

| Option | What it does |
|---|---|
| `--level evening\|night\|silent` | How far to slow down. Default `night`. |
| `--travel`, `--print-speed <mm/s>`, `--accel <mm/s²>`, `--aux-fan`, `--part-fan`, `--cover-fan <%>` | Your own number in place of the level's. `sliced` leaves that one as sliced. |
| `--avoid 120-180` | Speeds your printer is loud at. A move that would run in between runs at the slower end instead, so nothing gets faster. Several: `120-180,280-320`. The speed check of the meter finds them. In files only: a printer and a slicer have no setting for it. |
| `--quiet-hours 22:00-07:00` | Only layers that fall in these hours (on this computer's clock) are changed; the rest print as sliced. Several windows, each with a level if you like: `"19:00-22:00=evening,22:00-07:00=silent"`. PowerShell needs the quotes. |
| `--start <time>` | When the print will start: `22:30` (the next 22:30) or `2026-12-22T22:30`. Default now. Quiet hours are placed from this time. |
| `--wait-until <time>` | Press start now, and the printer begins at this time by itself: [see below](#press-start-tonight-it-begins-in-the-morning). |
| `--finish-by <time>` | Latest finish. When the level would be late, its limits are loosened just enough to finish 10 minutes before this time. |
| `--add-at-most 45m` | The same for the time a print may gain: `45m`, `1h30m`. Not together with `--finish-by`. |
| `--protect-surface`, `--no-protect-surface` | Keep outer walls at their sliced speed and acceleration, or slow them too. Default: protected only when some layers stay as sliced, because a change part-way up is what can show on the surface. |
| `--keep-aux-fan` | Leave the auxiliary fan (`M106 P2`) as sliced. |
| `--keep-cover-fan` | Leave the fan of the top cover as sliced. Without this, its lowest speed goes from 60 % to 30 % at Night and to off at Silent; the printer still turns it up when the chamber gets warm. |
| `--light-off` | Chamber light off in the quiet layers, and on again after them if the file had switched it on. The camera then sees nothing: no timelapse, and the printer cannot notice a failed print. |
| `--ab` | A/B test print: blocks alternate between as sliced and quiet. Cannot be combined with `--quiet-hours` or `--finish-by`. Prints a link (and, in a terminal, a QR code) that opens the phone noise meter with this print's plan. |
| `--ab-levels` | The same with Evening, Night and Silent in turn, so the meter can say which one is enough. Best from 40 minutes on. |
| `--plate N` | Work on plate N of a `.gcode.3mf` only. Default: every plate. |
| `-o <path>` | Write here instead: a file, or a folder to put it in. |
| `--in-place` | Replace the input file. This is the mode for a slicer post-processing script. |
| `--force` | Process a file that was not sliced for a Snapmaker U1, or one that breaks off before its end. |
| `--send <address>` | Upload the result to the printer afterwards (see `hush send`). `--to-printer` does the same with the printer in your settings. |
| `--no-settings` | Leave your settings (`hush config`) out of this run. |
| `--report plan.html` | Write the plan as a web page: times, limits, switches, and a chart of how long the head moves at each speed, before and after. One file with everything in it, for a screen (light or dark) or for paper. With several files it has a table and a part for each. |
| `--json` | Print the whole report as JSON on stdout. |
| `--quiet` | Print nothing unless something is wrong. |

Quiet hours, with the one switch listed:

```
$ hush duo-2t-pla-petg.gcode --level silent --quiet-hours 23:00-06:00 --start 22:30
Wrote duo-2t-pla-petg_hush.gcode
Silent during quiet hours 23:00-06:00
  Time       52 min with Hush, 42 min as sliced: 11 min longer (+25 %)
  Finish     23:22 if it starts at 22:30; as sliced 23:11
  Switches   22:49, layer 29 at 5.85 mm: as sliced to Silent
  Quiet for  33 min, 102 of 130 layers
  ...
```

The switch is at 22:49, not 23:00: Hush adds 10 minutes on both sides of a window, because neither the real start nor the prediction is exact.

A finish-by time that Silent alone would miss:

```
$ hush box-1t-pla.gcode --level silent --start 22:30 --finish-by 23:10 -o box-deadline.gcode
Wrote box-deadline.gcode
Silent, loosened for the whole print
  Time       30 min with Hush, 25 min as sliced: 4 min longer (+17 %)
  Finish     22:59 if it starts at 22:30; as sliced 22:55
  ...
  Note: Silent would finish 1 minute after the finish-by time, so the limits are loosened just enough: up to 239 mm/s travel, 163 mm/s printing and 3,390 mm/s² acceleration. The print finishes at 22:59 on Monday, 10 minutes before it.
```

A softer evening before a silent night:

```
$ hush box-1t-pla.gcode --start 20:30 --quiet-hours "20:00-21:00=evening,21:00-07:00=silent"
Wrote box-1t-pla_hush.gcode
Quiet hours 20:00-21:00 at Evening, 21:00-07:00 at Silent
  Time       30 min with Hush, 25 min as sliced: 5 min longer (+20 %)
  Finish     21:00 if it starts at 20:30; as sliced 20:55
  Switches   20:49, layer 52 at 10.45 mm: Evening to Silent
  ...
```

#### Press start tonight, it begins in the morning

```
$ hush duo-2t-pla-petg.gcode --quiet-hours 22:00-07:00 --start 22:30 --wait-until 07:15
Wrote duo-2t-pla-petg_hush.gcode
Night during quiet hours 22:00-07:00
  Waits      8 h 45 min after you press start, cold and still. Press it at 22:30 and the print begins at 07:15
  Changed    nothing; every layer prints as sliced
  Time       42 min, finishing at 07:56
  ...
It begins with nobody there: clear the plate, check the filament and close the door before you go. Every minute you press start later, it begins a minute later.
```

The printer's start routine (heating, homing, calibration: 7 minutes on this print) is the one part of a print Hush cannot make quiet. This moves it out of the night. You start the print on the touchscreen as always, so the filament mapping is kept, and the printer stands still with its heaters off until the time comes. `hush plan` finds that time.

- What holds it is a row of five-second pauses in front of the first command, so a cancel on the printer is taken within five seconds. The time left is sent to the printer's display.
- Up to 24 hours. The wait counts from the moment you press start, not from a clock.
- `hush undo` takes it out again like everything else.
- Run in Snapmaker's own Klipper and Moonraker in Docker, cancel included. What the touchscreen shows meanwhile has not been seen on a real U1.

An A/B test print for the noise meter:

```
$ hush box-1t-pla.gcode --ab --start 22:30 -o box-ab.gcode
Wrote box-ab.gcode
A/B test: 11 blocks, 5 of them at Night, the rest as sliced
  ...
Measure it with a phone: open this link, or scan the code, start the meter, then start the print, and tap once when the first layer starts.
https://u1-hush.cosmocodm2518.workers.dev/#/meter?plan=hp2~cv2~38o~normal%2Cnight~43i_xw.n0.3-q4.q1.d-z0.n0.j-v4.q1.r-v4.n0.t-vy.q1.10-r8.n0.1g-ua.q1.1y-eg.n0.2h-xm.q1.2s-gy.n0.3e
```

The QR code is drawn only when the output is a terminal. Opening the link is the only time anything goes to the web site, and it is the phone that opens it.

### `hush compare <file> [<file>]`: two prints side by side

```
$ hush compare quad-4t-pla.gcode
                           quad-4t-pla.gcode  quad-4t-pla_hush.gcode            Difference
Time                              1 h 16 min              1 h 26 min       +11 min (+14 %)
  printing                            35 min                  44 min        +9 min (+25 %)
  travelling                          15 min                  21 min        +6 min (+43 %)
  tool changes                         8 min                  11 min        +2 min (+26 %)
  waiting                             17 min                  11 min        -7 min (-37 %)
Filament                                21 g                    21 g                  same
Layers                                    40                      40                  same
Tool changes                             120                     120                  same
Top speed, printing                 225 mm/s                140 mm/s      -85 mm/s (-38 %)
Top speed, travelling               500 mm/s                200 mm/s     -300 mm/s (-60 %)
  printer's own moves               400 mm/s                200 mm/s     -200 mm/s (-50 %)
Highest acceleration            10,000 mm/s²             2,500 mm/s²  -7,500 mm/s² (-75 %)
  printer's own moves           10,000 mm/s²            10,000 mm/s²                  same
Highest Z acceleration             500 mm/s²               200 mm/s²    -300 mm/s² (-60 %)
Hops of the bed                          969                     969                  same
Jolts                                 16,093                      60     -16,033 (-99.6 %)
  sparse infill                        6,820                       0       -6,820 (-100 %)
  internal solid infill                4,347                       0       -4,347 (-100 %)
  travel                               3,855                       0       -3,855 (-100 %)
  tool changes                            66                      60           -6 (-9.1 %)
Time above 100 mm/s                   16 min                  20 min        +4 min (+28 %)
Time above 200 mm/s                    6 min                    none       -6 min (-100 %)
Time above 300 mm/s                    4 min                    none       -4 min (-100 %)
...

quad-4t-pla_hush.gcode is the calmer print: 99.6 % fewer jolts and no time above 200 mm/s instead of 6 min, for 11 min more.
```

Any two files, sliced or quiet. With one file, Hush finds the other: a quiet file is set against the sliced print inside it, and a sliced file against its `_hush` copy in the same folder.

Under the table one sentence says which print is the calmer one and what it costs. It goes by the jolts, the time above 200 mm/s, the hops of the bed and the tool changes, and calls a print calmer only when it has clearly less of one of them (a tenth or more) and nothing clearly more. When the two differ too little to choose by, there is no sentence. [Compare two files](https://u1-hush.cosmocodm2518.workers.dev/#/two-files) on the web page does the same without a terminal, and names the slicer settings the two files do not share.

`--speeds "150,250"` picks other speeds, `--plate N` a plate, `--json` prints the exact numbers, and the sentence as `calmer`. The numbers are predictions of the motion and not a measurement of noise.

### `hush plan <file>`: when to start a print

```
$ hush plan duo-2t-pla-petg.gcode --quiet-hours 22:00-07:00 --start 2026-12-23T23:30
duo-2t-pla-petg.gcode: Night during quiet hours 22:00-07:00. 42 min as sliced.

Start      Finish      Takes   Added  Quiet          Tool changes in it
Wed 23:30  Thu 00:21  51 min  +9 min  44 min (86 %)  10                  start routine in quiet hours
Thu 00:00  Thu 00:51  51 min  +9 min  44 min (86 %)  10                  start routine in quiet hours
...
Thu 07:00  Thu 07:42  42 min   +34 s  4 min (8.9 %)  none                start routine in quiet hours
Thu 08:00  Thu 08:41  42 min          none           none
...
Thu 23:00  Thu 23:51  51 min  +9 min  44 min (86 %)  10                  start routine in quiet hours

Best start: Thu 07:15, done Thu 07:56. No other start with the start routine outside the quiet hours is done sooner.
Started Wed 23:30 it would be done Thu 00:21, with the printer's start routine (heating, homing, calibration: 7 min) in the quiet hours. Hush cannot make that part quiet.
Make the file for the best start: hush <file> with the same options and --wait-until 2026-12-24T07:15
You then press start whenever you go to bed, and the printer begins by itself. To press start at that time yourself, use --start in its place.
Times are predicted with a model of the firmware's motion planner. Heating and the start routine are estimates.
```

One row for every hour of the next day, from now or from `--start`: when the print is done, how long it takes, how much longer than as sliced, and how much of it is quiet. The best start is the one that is done first with the printer's start routine outside the quiet hours. Heating, homing and calibration are the printer's own moves and Hush cannot make them quiet; the layers are never the problem, because each one that touches the quiet hours gets its level.

A print with several colours has one more column: how many of its tool changes fall into the quiet hours. Hush slows the way to the dock, but the clunk there it can only soften. When another start leaves at least half of them out of the night, the plan names it and says when that print would be done.

With `--finish-by 07:30` it also gives the latest start that makes that time without loosening the limits, and leaves later starts that miss it out of the table. It takes the options that say how to quiet, and your settings; quiet hours from `hush config` are used when none are typed. The print is simulated once at each level, and every start is then worked out from the layer times, so a row can differ by a few seconds from the report of the finished file. It writes nothing. `--json` has all rows with exact seconds, `best` and `latest`.

A print that pauses for its owner (`M600`: a colour change, a magnet to lay in) would stand still all night if the pause came in the quiet hours. The table says when it would come, the best start keeps it out of them where one can, and `hush <file>` names the layer and the time in its report.

**Several prints: which one first?**

```
$ hush plan long-4t-pla.gcode box-1t-pla.gcode quad-4t-pla.gcode duo-2t-pla-petg.gcode --quiet-hours 22:00-07:00 --start 16:00
4 prints. Night during quiet hours 22:00-07:00. 15 min to change the plate, and nobody does it in the quiet hours.

   Print                  Start      Finish          Takes    Added  Quiet
1  quad-4t-pla.gcode      Wed 16:00  Wed 17:15  1 h 16 min           none
2  duo-2t-pla-petg.gcode  Wed 17:31  Wed 18:12      42 min           none
3  box-1t-pla.gcode       Wed 18:28  Wed 18:53      25 min           none
4  long-4t-pla.gcode      Wed 19:09  Thu 01:29  6 h 20 min  +40 min  3 h 41 min (58 %)

Everything is done Thu 01:29. In the order you gave it would be Thu 10:08, 8 h 40 min later.
```

A print that ends in the quiet hours stands on the plate until morning, so the long one belongs into the night. Up to 12 prints, every plate of a `.gcode.3mf` counting as one. `--between 20m` is the time you take to change the plate. Every order is weighed, not a guess at a good one. `--make` writes the quiet files, each for its own start. `--calendar prints.ics` writes the prints for your calendar, on the computer and on the phone: it calls you at every plate change, says what to take off and what to start, and never calls in your quiet hours. What is done in the night is told in the morning.

### `hush check <file> [<sliced file>]`: is it still my print?

```
$ hush check box-1t-pla_hush.gcode box-1t-pla.gcode
box-1t-pla_hush.gcode, held line by line against box-1t-pla.gcode: still the same print.
  ok  The same path: all 26,801 moves go to the same places in the same order.
  ok  The same plastic: each of them lays down as much as sliced.
  ok  The same temperatures, flow, tools and pauses.
  ok  Never faster: no speed, acceleration or fan is above what you sliced.
  ok  After the print the printer has its own limits back.
  ok  Undo gives your sliced file back, byte for byte. 7,428 of its 38,367 lines were changed and 2,768 added.
Checked by a part of Hush that shares no code with the part that makes quiet files.
```

For whoever wants to know before a changed file goes near the printer. The checker reads both files from scratch and replays what the firmware would have in force at every move. A file that was edited after Hush made it, by hand or by another script, is named with the line and what is wrong, and the exit code is 1. Without the sliced file it is held against the one it gives back, and the SHA-256 of that one is printed. `--json` for programs. The page does the same check for every file it makes, under "Still your print".

### `hush info <file>`: what a file is

```
$ hush info quad-4t-pla_hush.gcode.3mf
quad-4t-pla_hush.gcode.3mf: .gcode.3mf package with 1 plate, 538 KB
plate_1.gcode
  Sliced     by Snapmaker Orca 2.4.3 for Snapmaker U1
  Print      40 layers, 120 tool changes, PLA + PLA + PLA + PLA
  Time       Hush predicts 1 h 26 min; the slicer's estimate for the sliced file was 1 h
  Hush       processed by Hush 0.4.0; the sliced original is predicted at 1 h 16 min, so this adds 11 min
             version=0.4.0 format=2
             ...
```

Hush writes its own prediction into the file's time estimate, which is what Moonraker reads for the printer's file list (for this print: 5,184 s instead of the slicer's 3,623 s, read by Snapmaker's Moonraker in Docker). `info` gives the slicer's estimate for comparison.

### `hush undo <file>`: get the sliced file back

```
$ hush undo quad-4t-pla_hush.gcode.3mf
Restored the sliced file: quad-4t-pla.gcode.3mf (527 KB).
Every part of the package has its sliced content again. The ZIP wrapper is packed anew, so the .gcode.3mf itself is not byte-identical to the slicer's.

$ hush undo box-1t-pla_hush.gcode -o box-restored.gcode
Restored the sliced file: box-restored.gcode (970 KB).
It is byte for byte the file the slicer wrote.

$ hush undo box-1t-pla_hush.gcode
box-1t-pla.gcode is already the sliced file, identical to what undo gives. Nothing was written.
It is byte for byte the file the slicer wrote.
```

For a `.gcode` the result is byte for byte the slicer's file. For a `.gcode.3mf` every member (the G-code, its `.md5`, the slice info with the time estimate, the thumbnails) is byte for byte the slicer's, but the ZIP around them is packed again. Without `-o`, undo drops the `_hush` suffix and refuses to write over a different file of that name. `--in-place` and `-o` work as for the main command.

### `hush send <file> --printer <address>`: put a file on the printer

This run went to Snapmaker's Moonraker for the U1 in Docker on this computer (`test/moonraker-rig/`), so the address is `127.0.0.1:17125`. For a printer it is its IP address, for example `--printer 192.168.1.50`.

```
$ hush send quad-4t-pla_hush.gcode.3mf --printer 127.0.0.1:17125
Uploaded quad-4t-pla_hush_plate_1.gcode (2.7 MB) to http://127.0.0.1:17125. It is in the printer's file list as quad-4t-pla_hush_plate_1.gcode.
That is the G-code of plate_1.gcode from the package: the printer's file list shows plain G-code only.
Start it on the printer's touchscreen. Hush does not start prints: a print started over the network does not get the U1's automatic filament-to-toolhead mapping.

$ hush box-1t-pla.gcode --level evening --start 22:30 -o box-evening.gcode --send 127.0.0.1:17125
Wrote box-evening.gcode
...
Uploaded box-evening.gcode (1.1 MB) to http://127.0.0.1:17125. It is in the printer's file list as box-evening.gcode.
Start it on the printer's touchscreen. Hush does not start prints: a print started over the network does not get the U1's automatic filament-to-toolhead mapping.

$ hush send box-evening.gcode --printer 127.0.0.1:1
hush: No printer answered at http://127.0.0.1:1. Check the address, and that this computer and the printer are on the same network.
```

- `send` uploads to the printer's Moonraker (`POST /server/files/upload` into the `gcodes` folder) and never starts a print. Start it on the touchscreen: a print started through Moonraker gets no automatic filament-to-toolhead mapping on the U1 (Snapmaker staff confirmed this on the forum, topic 43291).
- A `.gcode.3mf` is sent as the G-code of one plate, named `<name>_plate_<n>.gcode` as the web app names it (`--plate N` when the package has several). Snapmaker's Moonraker stores an uploaded `.gcode.3mf` but leaves it out of the file list, which is why Hush does not send the package itself.
- The printer's `moonraker.conf` trusts home-network addresses (`trusted_clients`, for example 192.168.0.0/16), so no login is needed. Hush sends no API key; a printer that asks for one gets a plain one-line error.
- `--printer` takes an IP address or host name, with or without a port (default 7125, Moonraker's). An address that starts with `http://` or `https://` is used exactly as written, port included.
- `hush <file> --send <address>` processes the file and then sends it the same way.

### `hush find`: look for the printer in your network

This ran against Snapmaker's Klipper and Moonraker, live in Docker, on an address of this computer.

```
$ hush find --network 127.0.0.64/26 --save
Printer                    Address     State  In your settings
Snapmaker U1 "Bedroom U1"  127.0.0.77  ready

printer is now 127.0.0.77.
Saved in C:\Users\me\AppData\Roaming\hush\settings.json. When the router gives the printer another address, run hush find again.
```

- Without `--network` it looks at the 254 addresses around this computer's own, for every home network the computer is in. Port 7125 only, private addresses only, and only when you ask. It takes about 3 seconds.
- A U1 is told from other printers by what Snapmaker's Moonraker says of itself (`machine_type` in `/machine/system_info`, set in its `machine.py`). Other printers with Klipper are listed as such.
- `--save` keeps the address without asking. An address in your settings where nothing answers any more is replaced when exactly one U1 is found. Several U1s each get a name, the one from the touchscreen when it has one.
- `--network 192.168.20.0/24` looks somewhere else, for example in the network for gadgets.
- "Find my printer" on the page of `hush ui` does the same.

### `hush printer files`, `hush printer quiet <name>`: prints that are on the printer already

For a print you sent there before you thought of the night. These runs went to Snapmaker's own Klipper and Moonraker, live in Docker (`packages/printer/test/live-rig/`).

```
$ hush printer files --printer 127.0.0.1:17229
File                         Its own estimate  Put there  Quiet
lamps/duo-2t-pla-petg.gcode            34 min  13:10
box-1t-pla.gcode                       19 min  13:09

Make a quiet copy of one: hush printer quiet <file>

$ hush printer quiet duo --level silent --printer 127.0.0.1:17229
On the printer as lamps/duo-2t-pla-petg_hush.gcode, next to the sliced file.
Silent for the whole print
  Time       1 h 3 min with Hush, 42 min as sliced: 22 min longer (+52 %)
...
Start it on the printer's touchscreen. Hush does not start prints: a print started over the network does not get the U1's automatic filament-to-toolhead mapping.
```

- `quiet` fetches the file from the printer, does what `hush <file>` does with the same options and settings, and uploads the copy next to the sliced file, which stays as it is. A copy of a file on a USB stick goes into the printer.
- The name can be the whole path, the file's name, or a part of it that only one print has.
- "Its own estimate" is what the file says: the slicer's estimate, or Hush's in a file from Hush. The report counts both ways with Hush's model, so its "as sliced" can differ from the slicer's.
- `files` lists the newest 20, `--all` every one. Which are quiet is read from the first lines of each file, not from its name.
- It never starts a print.

### `hush night 22:00-07:00 --printer <address>`: quiet every night, on the printer itself

This puts [Hush's Klipper macros](../../firmware/README.md) on the printer with your hours in them. After that, every print that runs in those hours is quiet from its first layer on, whatever file it is, and nothing has to be processed or typed. The printer needs Advanced Mode on (Settings, Maintenance).

These runs went to Snapmaker's own Klipper and Moonraker, live in Docker (`packages/printer/test/live-rig/`), whose clock runs on UTC.

```
$ hush night 22:00-07:00 --printer 127.0.0.1:17225
Night hours: every day 22:00 to 07:00 night. Prints run quiet in those hours with nothing to type.
Right now: waiting for the first layer of a print, then quiet at level night.
The night hours end at 07:00.
The clock Hush goes by on the printer: Wed 00:13.
The printer's own clock is 4 h behind this computer's. Hush allows for that; the printer's clock was not changed.
Changed on the printer: hush.cfg, printer.cfg. The file as it was is kept there as printer.cfg.before-hush.
To print loud for one night, type HUSH_OFF in the printer's console. To undo all of this: hush night remove --printer <address>

$ hush night --printer 127.0.0.1:17225
Night hours: every day 22:00 to 07:00 night. Prints run quiet in those hours with nothing to type.
Right now: waiting for the first layer of a print, then quiet at level night.
The night hours end at 07:00.
The clock Hush goes by on the printer: Wed 00:13.

$ hush night "19:00-22:00=evening,22:00-07:00=own fri-sat 23:00-09:00=own" --travel 250 --accel 3000 --light-off --printer 127.0.0.1:17225
Night hours: Sun to Thu 19:00 to 22:00 evening, 22:00 to 07:00 own. Fri and Sat 23:00 to 09:00 own. Prints run quiet in those hours with nothing to type.
Right now: waiting for the first layer of a print, then quiet at level own.
Your own limits: 250 mm/s top speed, 3000 mm/s² acceleration, the rest as night.
The chamber light goes off while a print runs quiet. The camera then sees nothing: a timelapse stays dark, and the check for failed prints is blind.
The night hours end at 07:00.
The clock Hush goes by on the printer: Wed 00:14.
Changed on the printer: hush.cfg.
To print loud for one night, type HUSH_OFF in the printer's console. To undo all of this: hush night remove --printer <address>

$ hush night remove --printer 127.0.0.1:17225
Taken off the printer: the include line in printer.cfg, hush.cfg. Its firmware restarted without errors.
```

- The first time restarts the printer's firmware, so it refuses while a print is running. Changing the hours later needs no restart and works during a print.
- If Klipper does not accept the file, every file is put back as it was and Klipper is restarted again.
- It compares the printer's clock with this computer's and corrects Hush when they differ. The printer's own clock is not touched.
- Several spans, each with its level, and other hours on some days: `hush night "19:00-22:00=evening,22:00-07:00=silent fri-sat 23:00-09:00=night"`. Hours belong to the day they start on, `sat+sun off` means none, and where two overlap the quieter level holds. The quotes are optional.
- `--level evening|night|silent` picks the level for hours that name none. Without it they keep the level that is set.
- Your own limits: `hush night 22:00-07:00 --travel 250 --accel 3000`, also `--aux-fan` and `--cover-fan`. What you leave out comes from `--level`, or from night. `22:00-07:00=own` names them among other levels. On the printer the top speed counts for print moves and travel alike and does not go below 170 mm/s.
- `--light-off` puts the chamber light out while a print runs quiet, `--no-light-off` ends that. The camera then sees nothing: a timelapse stays dark, and the check for failed prints is blind. Without hours, `hush night --light-off --printer <address>` changes only this.
- `hush night off` ends the night hours and leaves the macros for use by hand. `hush night remove` takes everything off.
- `hush night 22:00-07:00 -o hush.cfg` writes the file here instead, to install by hand.
- On the Extended Firmware the file goes into `extended/klipper/`, which that firmware loads by itself and keeps across updates. On stock firmware a Snapmaker update rewrites `printer.cfg`; run the command again afterwards.

### `hush nights`: your nights so far

```
$ hush nights
Quiet hours: every day 22:00 to 07:00 night, as set on the printer
11 prints ran in them in the last 30 days, for 66 h 54 min of quiet hours. 4 prints ran only at other times.

Quiet file from Hush       2 prints, 14 h 36 min
Night hours were set       3 prints, 17 h 42 min, since Fri 18 Dec 12:00
Perhaps a quiet file       1 print, 5 h 6 min: named like one, but the file is gone or was replaced
Nothing says it was quiet  5 prints, 29 h 30 min

The printer does not record whether quiet mode was on. So a print you switched by hand is not told apart here, nor a night on which you switched it off.
...
Tonight: the printer goes quiet by itself in these hours, whatever you print.
As a quiet file for these hours, garden gnome.gcode would have taken 32 min instead of 25 min, and been done at 22:37. That is Hush's prediction.
```

(The prints in this example are made up.) It reads the printer's own record of its prints, Moonraker's `/server/history/list`, and changes nothing.

- The hours that count are those you name with `--quiet-hours`, else the night hours on the printer, else the ones in your settings. `--days 90` looks further back, `--all` lists every print, `--json` is for programs.
- The record knows when a print ran and which file it was, and nothing about quiet mode. So Hush says only what it can check: that it made the file, which must still be on the printer unchanged; or that the print started after the printer's night hours were last changed, read from the date of `hush.cfg` there. Everything else is called what it is: not known.
- A power cut leaves a print without an end in the record. How long it ran is then not known, so it is named and not counted.
- The record goes by the printer's clock. When that is 10 minutes or more away from this computer's, the answer says so.
- The example fetches the newest print that nothing says was quiet and works it out here. `--no-example` leaves that away.
- The page of `hush ui` shows the same as "Your nights so far".

### `hush on`, `hush off`, `hush status`: a printer that is running

Once `hush night` has put the macros on the printer, these switch quiet mode from your computer, in the middle of a print too. `hush night off` keeps the macros and sets no hours, if you only want to switch by hand. The print below ran on the same live setup as above, with no machine behind it.

```
$ hush status --printer 127.0.0.1:17228
Quiet mode: off. No night hours are set.
Printing: lamp-shade.gcode, layer 12 of 240, about 12 min left at the pace so far.
Limits in force: 500 mm/s and 10,000 mm/s².
Chamber 31 °C. Top cover fan at 60 %. Chamber light on.

$ hush on --until 07:00 --printer 127.0.0.1:17228
Quiet mode: on, level night. It lasts until 07:00, for every print.
Printing: lamp-shade.gcode, layer 15 of 240, about 12 min left at the pace so far.
Limits in force: 200 mm/s and 2,500 mm/s². The print asked for 500 mm/s and 10,000 mm/s².
Chamber 31 °C. Top cover fan at 30 %. Chamber light on.

$ hush off --until 22:00 --printer 127.0.0.1:17228
Quiet mode: off. Loud until 22:00. Then quiet mode comes back on.
Printing: lamp-shade.gcode, layer 17 of 240, about 12 min left at the pace so far.
Limits in force: 500 mm/s and 10,000 mm/s².
Chamber 31 °C. Top cover fan at 60 %. Chamber light on.
```

- `hush on silent` picks the level: evening, night, silent, or own once there are limits of your own. Without one it is night, or the level that is in force.
- Without `--until`, `hush on` lasts until the print ends, and `hush off` until you switch it on or the next night begins.
- `--for 1h` ends it after so long, for a call, a film or a nap: `hush on --for 1h30m`, or `hush off --for 30m` for half an hour at full speed.
- `--until` goes by this computer's clock, whatever the printer's own says.
- `hush status` works on a printer without the macros as well and changes nothing. The time left is the time so far, stretched over the rest of the file.
- They exit with 1 and say why when the printer did not do it.

### `hush reset`: full speed again after a cancelled quiet print

A printer keeps the last limits it was given. A quiet print that ends puts them back, and so do the macros of `hush night`. When you cancel a quiet print, nothing does, and the next one starts slower than it was sliced: safe, but not what you asked for. This was run on Snapmaker's Klipper, live in Docker, with a print that was cancelled at Silent.

```
$ hush status --printer 127.0.0.1:17230
Quiet mode: off. Hush is not on this printer yet.
The last print was cancelled.
Limits in force: 500 mm/s and 1,200 mm/s².
Still slowed down: corner speed 5 instead of 8 mm/s, bed speed 10 instead of 30 mm/s, bed acceleration 150 instead of 500 mm/s². That is what a cancelled quiet print leaves behind, or a line typed in the console. Back to the printer's own limits: hush reset
Chamber 31 °C. Top cover fan off. Chamber light off.

$ hush reset --printer 127.0.0.1:17230
The printer has its own limits again. Before: corner speed 5 instead of 8 mm/s, bed speed 10 instead of 30 mm/s, bed acceleration 150 instead of 500 mm/s².
```

- The values come from the printer's own configuration, the same a restart would give it. It refuses while the printer prints or runs a routine of its own.
- A low acceleration alone is not reported: every sliced file leaves its last one behind, and the next file sets its own.
- `hush doctor` and the page of `hush ui` say it too, and the page has a button for it.

### `hush slicer`: Hush in Snapmaker Orca

```
$ hush slicer --level silent
For the slicer: Process settings, Others, Post-processing Scripts. Add this line:
  "C:\Tools\hush-windows-x64.exe" --in-place --level silent
...
$ hush slicer install
Put 54 Hush presets into C:\Users\me\AppData\Roaming\Snapmaker_Orca\user\default\process? [y/N] y
Put 54 Hush presets into Snapmaker Orca.
Your process presets as they were: C:\Users\me\AppData\Roaming\hush\backups\snapmaker-orca-2026-12-23-001206
Close Snapmaker Orca and open it again. Then pick one under Process, for example "Hush Evening 0.20mm Standard @Snapmaker U1 (0.4 nozzle)".
To take them out again: hush slicer remove
...
$ hush slicer preset quad-4t-pla.gcode.3mf --level night
Wrote D:\prints\Hush Night for 0.20mm Standard.json
It is your profile with the settings that jolt less, and the limits on top:
  Strength, Infill: Internal solid infill pattern, Concentric
  Strength, Advanced: Infill combination, On
In the slicer: File, Import, Import Configs. Or let Hush put it there: the same command with --install.
```

- `hush slicer` prints the post-processing line for this computer, with the options you give it checked and in it, and the same line for PowerShell and cmd to try by hand. It changes nothing.
- `hush slicer install` puts the [quiet presets](../../presets/README.md) into the slicer's own folder, so nothing has to be downloaded or imported. Snapmaker Orca and OrcaSlicer each get the set made for them. `--level night` takes one level. Presets whose stock parent this slicer does not have are left out, because it would not load them.
- `hush slicer preset <file>` reads your own process profile from a print you sliced and writes it as a preset with the settings that jolt less. `--level night`, or a limit such as `--travel 200`, puts those limits on top. `--install` puts it into the slicer in place of writing a file.
- `install`, `remove` and `preset --install` ask first (`--yes` answers) and keep a copy of all your process presets. `remove` takes out Hush's presets only.
- Nobody has yet looked in the slicer whether they show up; where they go and what makes the slicer skip one was read in its source.
- A portable slicer keeps its data folder next to the program: name it with `--folder`. In the slicer, Help, Show Configuration Folder opens it.

### `hush doctor`: what usually goes wrong

```
$ hush doctor box.gcode
ok     Hush            0.4.0, C:\Tools\hush-windows-x64.exe
ok     Settings        level night, printer 192.168.1.50.
ok     Snapmaker Orca  C:\Users\me\AppData\Roaming\Snapmaker_Orca
wrong  Script line     in "My 0.2", it has no --in-place, so the exported file stays as sliced.
                       Do this: Add --in-place to the line.
ok     Printer         http://192.168.1.50:7125 is ready.
...
1 thing is wrong. Nothing was changed.
```

It looks at your settings, the scripts in your saved process presets, the Hush presets in the slicer, the last export Hush refused, the printer (answers, ready, Advanced Mode, version of the macros, night hours, clock) and the files you name (for the U1, complete, quiet already). For each it says what to do. It only reads. Exit code 0 when nothing is wrong, 1 when something is.

### `hush ui [--port N]`: the web app from this computer

```
$ hush ui
Hush is open at http://localhost:4874 (this computer only). Press Ctrl+C to stop.
```

It serves the web app that is built into the program and opens the browser. The hosted site lets the page connect only to itself (`connect-src 'self'`), which is how it can promise that a file never leaves the browser; that also means it cannot reach the printer, and the printer's CORS list refuses it anyway. Served from `localhost`, the same page gets the same security policy with one change, `connect-src 'self' http:`, and the printer's CORS list (`*://localhost:*` in its `moonraker.conf`) lets it upload. Both were checked against Snapmaker's Moonraker in Docker, and the page uploaded a file to it. It listens on 127.0.0.1 only, unless you add `--lan`. `--no-open` skips opening the browser. If the port is taken, it says so and suggests the next one.

Its "On the printer" page shows the printer as it is now: what it prints and how long is left, whether quiet mode is on, waiting or off and why, the limits in force next to what the print asked for, the chamber and the top cover fan. The buttons next to it switch quiet mode. The page asks the printer once every 5 seconds, and not at all while you look at another tab.

On a laptop beside the printer, the quick test of its noise meter runs by itself: Hush switches the running print between normal and quiet eight times while the laptop listens, about 5 minutes, and you only keep quiet.

- It needs Hush's macros on the printer (set your night hours once) and a normal print that is past its first layers. It does not start when quiet mode is on or planned, when night hours would begin during the test, when the print would be over too soon, or when Hush made the file. It says which.
- The printer always comes back to normal: at the end, when you give up and when you close the page. Each quiet stretch also has an end that the printer keeps by itself (`HUSH_IN MINUTES=0 FOR=3`), so it goes back within 3 minutes even when the laptop is gone.
- When somebody else switches the printer in the middle, that stretch is done again.

Tested in Chrome with a made-up sound against Snapmaker's Klipper in Docker: a whole test, a hand on the switch, a page closed, a network that fails and a browser that is killed. Not with a real printer.

How the web app gets into the program: `scripts/build.ts` replaces `src/web-assets.ts` with a module that holds every file of `apps/web/dist` as base64, so `hush.mjs` and every program carry it (it makes `hush.mjs` about 1.1 MB larger). From a source checkout, `hush ui` reads `apps/web/dist` instead; build the web app first with `pnpm --filter @u1-hush/web build`. Both refuse a web build that still sets its security policy in `index.html`, because a policy in the page cannot be loosened by the header and the page would not reach the printer.

With `--lan` the same page opens on your phone and on every other computer at home:

```
$ hush ui --lan
Hush is open to your whole network at http://192.168.1.20:4874. Open it by this number address, also on your phone.
Anyone in your network can open it, and change which printers it knows. Press Ctrl+C to stop.
```

- Use the number. The printer answers pages from addresses of a home network and from names ending in `.local` or `.lan`, but not from such a name with a port behind it. The page says so when you opened it by a name.
- Phones give a page the microphone only over https, so the noise meter stays with the hosted site there.

### `hush config`: your defaults

Set once what you would type every time. The names are the names of the options.

```
$ hush config level silent
level is now silent. Saved in C:\Users\me\AppData\Roaming\hush\settings.json.

$ hush config quiet-hours 22:00-07:00
$ hush config printer 192.168.1.50
$ hush config
Setting          Value                                From
level            silent                               your settings
quiet-hours      22:00-07:00                          your settings
printer          192.168.1.50                         your settings
light-off        no                                   Hush
travel           the level's own                      Hush
...
```

- Settings: `level`, `quiet-hours`, `printer`, `light-off`, `travel`, `print-speed`, `accel`, `aux-fan`, `part-fan`, `cover-fan`, `add-at-most`, `protect-surface`, `keep-aux-fan`, `keep-cover-fan`. `hush config <name>` says what a setting can be, `hush config <name> default` puts it back, `hush config clear` forgets all of them.
- What is typed on the command line wins. `--quiet-hours off` quiets the whole print once, `--no-light-off`, `--no-keep-aux-fan` and `--no-keep-cover-fan` turn a "yes" off once, and `--no-settings` leaves all settings out.
- Own limits are changes to the level they were set with, so a `--level` on the command line comes without them: `--level silent` is Silent, not Silent with a faster travel from last week.
- The report ends with what came from the settings, and `--json` has it as `settings`.
- With a printer set, `hush send` and `hush night` need no `--printer`, and `hush <file> --to-printer` uploads the result there.
- The file is plain text on this computer (Windows `%APPDATA%\hush\settings.json`, macOS `~/Library/Application Support/hush/`, Linux `~/.config/hush/`; `HUSH_CONFIG` names another). Hush refuses to keep an address with a login in it. A settings file with a mistake in it stops the run, because a default that is skipped without a word would print loud at night.

#### Settings with a name

For more than one room, or for a print that may be a little louder. `--as` puts a saved set in the place of your settings for one run.

```
$ hush config save bedroom --level silent --quiet-hours 22:00-07:00 --light-off
Saved bedroom: level silent, quiet-hours 22:00-07:00, light-off yes.
Use it with: hush <file> --as bedroom

$ hush box-1t-pla.gcode --as bedroom --start 22:30
...
As "bedroom": level silent, quiet-hours 22:00-07:00, light-off yes. "hush config" shows what you saved under a name.
```

- `hush config save` starts from your settings and changes what you type; with `--no-settings` it keeps only what you type. Saving under the same name again replaces the set.
- `--as` works wherever a file is made quiet: `hush <file>`, `watch`, `relay`, `plan`, `printer quiet`, and in the line for the slicer. A name that is not there is an error, not your usual settings.
- `hush config` lists them, `hush config remove bedroom` takes one out. Each is a small file in the folder `sets` next to your settings.

#### More than one printer

Give each a name, and use the name wherever an address goes: `--printer bedroom`, `--send bedroom`.

```
$ hush config printer.bedroom 127.0.0.1:17229
$ hush config printer.workshop 127.0.0.1:1
$ hush status
bedroom
  Quiet mode: off. Hush is not on this printer yet.
  Nothing is printing.
  Limits in force: 500 mm/s and 20,000 mm/s².
  Chamber 31 °C. Top cover fan off. Chamber light off.

workshop
  No answer from http://127.0.0.1:1. Check the address, that the printer is on, and that this computer is on the same network.
```

- `hush status` and `hush doctor` look at all of them. Every other command needs to know which: say it with `--printer`, or make one the usual with `hush config printer bedroom`. With no usual printer, Hush asks and does nothing.
- A name that is not in your settings is refused, not taken for a host.
- `hush config printer.bedroom default` takes a printer out again.
- The page that `hush ui` opens has a button for each of them, and can keep a new one in the same settings.

### Hush on a home server

[`docker/`](docker/) has two files for a NAS, a Raspberry Pi or any computer with Docker that is always on: a `Dockerfile` that downloads `hush.mjs` from the release and checks it against `SHA256SUMS`, and a `compose.yaml` that runs it. Put both into a folder, with a file named `.env`:

```
PRINTER=192.168.1.50
TZ=Europe/Berlin
```

Then start the one you want, or several:

| | |
| --- | --- |
| `docker compose up -d page` | `hush ui` for the whole home, at `http://<address of the server>:4874`. Phones too. |
| `docker compose up -d relay` | `hush relay` on port 4875: OrcaSlicer prints to it and the printer gets the quiet file. |
| `docker compose up -d watch` | `hush watch` on a shared folder (`PRINTS=/volume1/prints` in `.env`): the quiet copy appears next to the file and on the printer. |

- `docker compose run --rm page config level silent` changes your settings, for all three.
- `TZ` matters: quiet hours go by the clock of the container, and that is UTC until you set it. Each says at the start which time it goes by.
- `PUID` and `PGID` in `.env` name the user who owns the shared folder (`id` on the server shows yours; 1000 if you leave them out).
- It runs without administrator rights and can write to its settings, the shared folder and nothing else. `docker compose ps` shows whether it is healthy; `watch` is unhealthy while its folder is gone.
- "Find my printer" sees only Docker's own network from in there. Type the address.
- The image is about 65 MB to download. It was built and run on an ordinary PC (amd64) with Snapmaker's Moonraker as the printer. The same files should do for a Raspberry Pi (`hush.mjs` is plain JavaScript and Node's image exists for arm64 and arm/v7), but nobody has run it on one yet.

### `hush explorer install`: a right-click on Windows

Adds "Make quiet with Hush" to the right-click menu of `.gcode` and `.gcode.3mf` files. On Windows 11 it is under "Show more options". A `.3mf` that is only a project does not get it. The entry does what `hush <file>` does, with your settings from `hush config`, and keeps its window open until you press Enter. It is added for your Windows account only, needs no administrator, and `hush explorer remove` takes it out. It starts the program from where it is now, so run it again after moving that.

`--wait` is what keeps the window open, for a shortcut or a script of your own. A file dropped on the program, or a double click on it, waits by itself. A program that starts Hush with options, or without a window, is never kept waiting, and neither is the slicer.

### `hush version --check`: is there a newer one

Hush never looks for a new version by itself. `hush version --check` asks `api.github.com` for the name of the newest release and says whether it is newer than yours. Nothing about you, your prints or your printer is sent; like every web server, GitHub sees your internet address.

### `hush completions <shell>`: finish commands with the Tab key

The Tab key then finishes commands, options, levels and the names of your settings. Put one line into the file your shell reads when it starts, and open a new window:

| Shell | File | Line |
|---|---|---|
| PowerShell | the one `$PROFILE` names | `hush completions powershell \| Out-String \| Invoke-Expression` |
| bash | `~/.bashrc` | `eval "$(hush completions bash)"` |
| zsh | `~/.zshrc`, below the line with `compinit` | `eval "$(hush completions zsh)"` |
| fish | `~/.config/fish/config.fish` | `hush completions fish \| source` |

The shell must find Hush by its name, so its folder has to be in `PATH`. A release file that still has its long name is completed under that name too. Everything offered is written into the script, so pressing Tab starts nothing. Windows PowerShell never asks a script about a bare `--`: type the first letter too, `hush --l`.

## Use it as a Snapmaker Orca post-processing script

In Snapmaker Orca, Process settings, Others, Post-processing Scripts, add one line. `hush slicer` prints it for your computer:

- Windows: `"C:\Tools\hush-windows-x64.exe" --in-place --level night`
- macOS and Linux: `/usr/local/bin/hush --in-place --level night`
- With Node on Windows: `"C:\Program Files\nodejs\node.exe" "C:\Tools\hush.mjs" --in-place --level night` (on Windows the slicer starts the line directly, so a script must name its interpreter)

Any option of the main command works, for example `--quiet-hours 22:00-07:00`. The slicer adds the path of its temporary G-code (`<something>.gcode.pp`) as the last argument and expects that file changed in place; Hush tells G-code from a package by its content, so the odd name does not matter. Hush exits 0 when it is done or has nothing to change, and 1 with one line on stderr when it refuses the file. By the slicer's source, that fails the export. On macOS and Linux it shows Hush's line; on Windows it shows only the error code, so Hush keeps the reason and `hush doctor` tells it. Quiet hours are placed from the moment of export, since a script cannot be told when you will start the print.

What is known about when the slicer runs the script (Snapmaker Orca 2.4.3, details in `tools/slice/README.md`):

| Slicer action | Script runs? | How we know |
|---|---|---|
| Command-line slicing (`--slice`), including the G-code inside an exported `.gcode.3mf` | No | Run: the script was never called |
| "Export G-code file" in the app | Yes | Read in the source, and [seen by an owner](https://forum.snapmaker.com/t/45279) with a script of their own |
| "Export plate sliced file" (`.gcode.3mf`) for the U1 | No, by the source | Read in the source, not run |
| "Print plate" / "Print all" to a U1 | **No** | Read in the source, and [seen by an owner](https://forum.snapmaker.com/t/45279). The printer gets the file as sliced, and the slicer does not say so |
| Uploading plain G-code to a print host | Yes, by the source | Read in the source, not run |

So the script route is only for "Export G-code file" (and plain G-code uploads). Nobody has yet seen the slicer app call Hush. After an export, `hush info <file>` shows whether Hush processed it. For a `.gcode.3mf`, or for the "Print" button, run `hush` on the exported file instead.

## Exit codes and JSON

| Code | Meaning |
|---|---|
| 0 | Done, including "nothing needed changing" |
| 1 | Bad input or file refused: missing file, not a print file, a print that breaks off before its end or is not for a U1 (without `--force`), printer not reachable. With several files: any of them refused |
| 2 | Wrong command line: unknown option, bad time, options that exclude each other |

An expected error is one line on stderr starting with `hush:`, with what to do next, and never a stack trace. `--json` prints one JSON document: `hush` (version), `command`, `input`, `kind`, `output` (null when nothing was written), `inPlace`, `changed`, `settings` (what came from your settings), `plates` (each with `name`, `changed`, `planCode`, `meterLink` and the engine's full `report`) and `sent`.

## Tests

| Command | What it runs |
|---|---|
| `pnpm --filter u1-hush test` | The command from source (bundled once per run), as a child process, on every file in `fixtures/corpus/`: output byte for byte equal to calling the engine, every option mapped, `undo` byte-exact, the `--in-place` contract, exit codes, messages and the JSON shape |
| `HUSH_CLI=dist/<file> pnpm exec vitest run --config vitest.release.config.ts` | The same tests against a built file, plus `hush ui` serving the built-in web app |
| `pnpm --filter u1-hush test:rig` | `hush send` and `hush relay` against Snapmaker's Moonraker fork in Docker (`test/moonraker-rig/`), with the printer's own `moonraker.conf`: upload byte for byte, the file list, the metadata the printer reads (only the time estimate differs from the original), and the CORS answers |
| `pnpm --filter u1-hush test:live` | `hush night`, `hush on`, `off`, `status`, `hush printer`, `hush find` (on loopback addresses) and `hush doctor` against live printers in Docker: stock, stock with Advanced Mode off, and Extended Firmware. What each step does to the printer is tested in `packages/printer` (`pnpm --filter @u1-hush/printer test:live`) |
| `pnpm --filter u1-hush test:docker` | The home server image (`docker/`), built from `dist/hush.mjs` as if it were a release and started with its `compose.yaml` in front of Snapmaker's Moonraker: a changed or unlisted download is refused, all three commands do their work, settings outlive the container, health, time zone, user and a quick stop. It takes about a minute and needs the `u1-hush-moonraker` image of `test:rig` |
| `pnpm --filter u1-hush test:install` | The one-line installers of the site against a local copy of a release: what they put where, the PATH before and after, an update while Hush runs, taking it out again, and downloads that are changed, unlisted, broken or missing. `install.ps1` runs on Windows, `install.sh` on Linux and macOS, or from Windows in a Debian container. On Windows it needs `dist/hush-windows-x64.exe` |

The release workflow (`.github/workflows/release.yml`) runs the source tests, builds everything on Linux, runs the release tests against each program on its own kind of machine and `hush.mjs` on Node 20, and only then publishes.

## Build

`bun scripts/build.ts` writes `dist/hush.mjs`, the five programs and `SHA256SUMS`. `--targets linux-x64,windows-x64` builds only those; `--targets none` only `hush.mjs`; `--web-dist <folder>` takes the web app from another build folder. On Windows, Bun 1.3.4 could only build the Windows program (cross-compiling stopped at "Failed to extract executable"); on Linux it builds all five.

## Not tested

- Nothing has run on a real U1: no upload to a real printer, no print of a Hush file, no night hours. `send` and `relay` were tested against Snapmaker's Moonraker in Docker. A start asked for through `relay` reached the firmware there; the print then stopped, because that setup lacks a module of the printer.
- `hush find` in a real home network, with a printer on Wi-Fi. It was run on loopback addresses, and with its own choice of network in a private Docker network with one printer in it, where it took 1.8 seconds.
- The slicer app calling Hush as a post-processing script (see the table above).
- OrcaSlicer itself sending to `hush relay`. Its requests were read in its source and are sent the same way by the tests.
- The presets that `hush slicer install` puts into the slicer's folder showing up in the slicer. Where they go and when one is skipped was read in the slicer's source, and tested on a folder made like it.
- `hush doctor` with a real printer, and with a slicer on macOS or Linux.
- Daily use on macOS and Linux. The release workflow runs the tests against every built program on its own kind of machine, and publishes only when all pass, but nobody has worked with Hush by hand on those two.
- The bash of macOS (3.2) with `hush completions bash`. The script keeps to what that version has, and was run with bash 5.2 only. zsh 5.9 and fish 3.7 were run on Ubuntu.
- Scanning the terminal QR code with a phone, and `hush ui` opening the browser by itself.
- Whether the U1 also answers Moonraker requests on a port other than 7125. Only 7125 was used.
