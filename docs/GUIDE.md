# What Hush can do

Every way to use it, what it changes, and how to set it. New here? The [start page](https://u1-hush.cosmocodm2518.workers.dev) asks three questions and names the way that fits you.

- [What it changes](#what-it-changes)
- [Levels, and limits of your own](#levels-and-limits-of-your-own)
- [Quiet hours](#quiet-hours)
- [Several prints, one night](#several-prints-one-night)
- [A time to keep to](#a-time-to-keep-to)
- [See it and hear it first](#see-it-and-hear-it-first)
- [Two files next to each other](#two-files-next-to-each-other)
- [Four ways to use it](#four-ways-to-use-it)
- [The page on your own computer](#the-page-on-your-own-computer)
- [Printing the quiet file](#printing-the-quiet-file)
- [What it costs in time](#what-it-costs-in-time)
- [Measuring your own printer](#measuring-your-own-printer)
- [What has been checked, and what has not](#what-has-been-checked-and-what-has-not)

## What it changes

| Noise source | What Hush changes | How, on stock firmware |
|---|---|---|
| Fast moves, motor whine | Caps travel and print speed and XY acceleration | Rewrites `F` and the slicer's own `SET_VELOCITY_LIMIT ACCEL=` lines |
| Bed thump on Z-hop | Caps Z acceleration and speed (Night uses the 200 mm/s² Snapmaker's wiki recommends) | `SET_MAX_Z_ACCEL`, `SET_MAX_Z_VELOCITY` |
| Dock clunk at tool changes | Slows the firmware's own dock and park moves | `SET_VELOCITY_LIMIT VELOCITY=` around each `T<n>` (measured: dock motion 3.04 s → 3.89 s at 200 mm/s) |
| Cavity fan | Caps the auxiliary fan (optional) | `M106 P2` |
| Top cover fan | Lowers the fixed 60 % to 30 % (Night) or off (Silent); the printer still turns it up when the chamber gets warm | `SET_PURIFIER_MODE … FAN_SPEED=` |

Geometry, extrusion, temperatures and the start routine are never touched. Every changed line is marked `; hush` with its sliced value, so `hush undo` gives back the original byte for byte. The page, and `hush check`, hold every quiet file line by line against the sliced one, with a checker that shares no code with the part that writes it.

**What no print file can change.** The dock's acceleration (`switch_accel 5000`) and the 10,000 mm/s² inside each toolhead's first purge are set in the printer's configuration. Owners with Advanced Mode can lower the dock's acceleration with an optional config file: [Softer tool changes](../firmware/README.md#softer-tool-changes-optional).

**Snapmaker's own compensation.** Firmware 2.2.0 added Motor Vibration Compensation, off until its owner calibrates it (Settings, Device Calibration). Use it with Hush: the calibration tests motor speeds up to 290 mm/s, a stock four-colour print covers 34 % of its distance faster than that, and at Night and Silent none of it. `HUSH_STATUS` says whether yours is calibrated.

## Levels, and limits of your own

| | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Travel speed, mm/s | 500 | 300 | 200 | 120 |
| Print speed, mm/s | up to 300 | 200 | 140 | 80 |
| XY acceleration, mm/s² | 10,000 | 5,000 | 2,500 | 1,200 |
| Bed acceleration, mm/s² | 500 | 250 | 200 | 150 |
| Speed at the dock, mm/s | 400 | 300 | 200 | 170 |

These are starting values, taken from Snapmaker's wiki and owners' reports. They become measured values as [measurements](#measuring-your-own-printer) come in. You can set limits of your own for speed, acceleration and fans, on the page, in the command line and on the printer. If your printer is loud at certain speeds, name them under "Speeds to avoid" (`--avoid 120-180`): a move that would run at one of them runs slower instead. The [speed check](#measuring-your-own-printer) finds them. All limits, with their sources: [ARCHITECTURE.md](ARCHITECTURE.md#quiet-policies).

**What you will hear, counted.** Next to the time it costs, every level says how many jolts it leaves: starts and stops that change the head's speed by more than 100 mm/s at more than 5,000 mm/s². The one-colour sample has 6,841 of them as sliced and none at Night; the four-colour one goes from 16,093 to 60. A chart shows them minute by minute through the print, and which part of the print makes them. [Two slicer settings](SLICE-QUIETER.md) leave fewer from the start, and a third keeps the bed from hopping.

## Quiet hours

Tell Hush when the print starts and when you need quiet, for example 22:00 to 07:00. Only the layers in that window are slowed; the rest print exactly as sliced. Each window can have its own level, for example Evening from 19:00 and Silent from 22:00, and some days can have hours of their own. In a bedroom, the chamber light can go off for the quiet part too.

Hours are placed by predicted time, with 10 minutes to spare on both sides. If you start much later than you said, make the file again, or let [the printer watch the clock](#four-ways-to-use-it).

**Press start tonight, it begins in the morning.** The start routine, with its heating, homing and bed levelling, is the one part Hush cannot make quiet. Pick a start time in the morning, turn on "Press start now, and let the printer wait", and press start before you go to bed. The printer stands still with its heaters off until then. In the command line it is `--wait-until 07:15`, for up to 24 hours. It begins with nobody there, so clear the plate and close the door before you go.

**Pauses.** A print that pauses for its owner stands still until someone presses Resume. Hush names the layer and the time of each pause, and warns when one falls into your quiet hours.

## Several prints, one night

For a print with several colours `hush plan` also counts the tool changes that fall into your quiet hours, for every start, and names the start that keeps them out.

With two to twelve files, on the page or with `hush plan first.3mf second.3mf third.3mf`, Hush finds which to print first. **Put the starts in the calendar**, or `--calendar prints.ics`, writes a file for your calendar that calls you at every plate change, and never in the quiet hours. It looks for the order in which everything is done soonest without anybody taking a plate off in your quiet hours, and shows it on a clock. Then it makes each file for its own start, because the same print is quiet at other layers when it starts at another time.

## A time to keep to

Say when the print must be done, or how much longer it may take, and Hush loosens the level just enough to make it. It does not jump to a louder level: it searches between them and simulates each try.

**The answer moves with you.** Open a file and all three levels are on one clock, each with the time it would be done. Drag the start, the quiet hours or the finish-by time and the plan follows within a frame of the screen; nothing has to be run again.

## See it and hear it first

The result shows any layer of your own print both ways at once, with the motors' tones worked out from the planned steps. It is not a recording, and both sides play equally loud: pitch and rhythm are the plan's, loudness is for a real U1 to show.

**Save as video** makes a clip of about 13 seconds from it, for a chat or a forum: both sides from the place where the replay stands, with their speeds, the print's name, and the motors of the side you picked, if you picked one. It says in the picture that it is calculated and not a recording of a printer. The browser makes it on your own computer, as an mp4 where it can and as webm elsewhere, in the time it takes to play. A browser that cannot record has no such button.

## Two files next to each other

Sliced a model twice, or not sure which of two prints to run tonight? [Compare two files](https://u1-hush.cosmocodm2518.workers.dev/#/two-files) plans both and puts them side by side: jolts and what makes them, time at high speed, hops of the bed, tool changes, time and filament. One sentence says which is the calmer print and what it costs. When the two differ too little to choose by, it says that. `hush compare a.gcode.3mf b.gcode.3mf` gives the same figures in a terminal.

## Four ways to use it

1. **[The web page](https://u1-hush.cosmocodm2518.workers.dev/#/quiet).** Drop a `.gcode` or `.gcode.3mf`, pick a level and the hours, download the quiet file. Several files or a watched folder work too. After the first visit it also works with no connection, and a browser can install it as an app. The page can only talk to its own site (`connect-src 'self'` in its response headers), so a print file cannot be sent anywhere.
2. **[The command line](../packages/cli/README.md).** `hush my-print.gcode.3mf --level night --quiet-hours 22:00-07:00`. Also `hush undo`, `hush info`, `hush watch` (a folder), `hush send` (upload to the printer on your network) and `hush ui` (the web page on your own computer, with printer upload). Single-file programs for Windows, macOS and Linux.
3. **[Night hours on the printer itself](../firmware/README.md).** `hush night 22:00-07:00 --printer 192.168.1.42`, or the button on the "On the printer" page of `hush ui`. After that every print between those hours runs quiet, straight from the slicer, with no file to process and nothing to type. It works on stock firmware with Advanced Mode on (no root), survives restarts, takes new hours during a print, and puts everything back if Klipper refuses the file. The hours can have several spans, a level for each and other hours on some days, and quiet mode can switch the chamber light off too. The same macros switch a running print by hand: `HUSH LEVEL=night` in the console, `hush on`, `hush off` and `hush status` on your computer, or the "Right now" panel of `hush ui`. A phone or a smart home can do it too: [recipes](SMART-HOME.md). An optional extra softens the tool change itself (its acceleration, 5,000 → 2,500 mm/s²), which no print file can do.
4. **[Presets for Snapmaker Orca and OrcaSlicer](../presets/README.md).** A quiet twin of every U1 preset the slicer ships, 18 and 37 of them, at every level. Import one ZIP and slice as always. A preset slows the toolhead for the whole print; the bed, the tool changes and quiet hours need one of the other three.

How they compare with each other, and with a speed slider or a mat: [Other ways to print quietly](https://u1-hush.cosmocodm2518.workers.dev/#/compare).

## The page on your own computer

`hush ui` opens the same page from your own computer. That one can also talk to your printer:

- **Find my printer** looks through your home network, only when you press it. Several printers each have a name.
- **What it is doing now**, and the buttons that switch quiet mode.
- **Prints that are on the printer already.** Pick one, and a quiet copy appears next to it. The original stays.
- **Night hours**, set once for every print, and **your nights so far**: which prints ran in them, and which were quiet for sure.
- **Full speed again** after a quiet print was cancelled.
- **The quick test runs itself**: Hush switches the running print while the laptop next to it listens.

With `hush ui --lan` it opens on your phone and every computer at home, and anyone in your network can use it. It can run on a home server or NAS too ([Docker files](../packages/cli/docker/)). With `hush relay` as OrcaSlicer's print host, the slicer's Device tab shows the printer and the switch for quiet mode.

Different rooms, different rules: `hush config save bedroom --level silent --quiet-hours 22:00-07:00`, then `hush print.gcode --as bedroom`.

## Printing the quiet file

Upload it in Fluidd (or with `hush send`) and start it from the touchscreen. Starting a multi-colour print from Fluidd skips the U1's automatic filament-to-toolhead mapping (a known limitation, [forum, 43291](https://forum.snapmaker.com/t/43291)), so the touchscreen is the safe route.

If you cancel a quiet print, type `hush reset` or restart the printer before the next one. There are also [three lines to type](HELP.md#the-next-print-is-slow) in Fluidd's console. Klipper keeps the last limits it was given, so otherwise the next print can start with quiet limits: slower, never unsafe. What the firmware does on pause, cancel, runout and power loss: [ARCHITECTURE.md, boundary conditions](ARCHITECTURE.md#boundary-conditions).

## What it costs in time

Motion time in the firmware's planner, first layer to the end of the print (heating not counted):

| Sample | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| One colour, 130 layers | 18 min 11 s | +11.5 % | +34.9 % | +79.5 % |
| Two materials, PLA + PETG | 33 min 36 s | +9.8 % | +28.7 % | +65.8 % |
| Four colours, 120 tool changes | 56 min 55 s | +10.5 % | +29.9 % | +62.3 % |

On a whole print the share is smaller, because the start routine takes as long as before. With several colours, slower moves also hide in the wait for the next nozzle to heat up. How much hides there depends on how fast the U1 heats a nozzle. No PC can check that, so Hush assumes 4 °C per second and says how late the print could be if yours is faster. For the four-colour sample, 1 h 16 min as sliced:

| | Evening | Night | Silent |
|---|---:|---:|---:|
| Longer, as Hush assumes the heating | 4 min | 11 min | 27 min |
| Longer, if no nozzle is ever waited for | 6 min | 17 min | 36 min |

## Measuring your own printer

How much quieter is the real printer? Nobody knows yet. The quick way to find out is the [test print page](https://u1-hush.cosmocodm2518.workers.dev/#/test):

1. Download the test print (one colour: 8 g of PLA, about 28 minutes; or four colours with tool changes) and upload it to the printer.
2. Scan the code with your phone. It opens the meter with this print's schedule. Put the phone about 1 m away.
3. Start the print on the touchscreen, and tap once when the first layer starts, just after the straight line it draws at the front of the plate. The print alternates between normal and Night on its own.
4. The meter reports quiet minus normal in dB with its margin. Tap **Copy result** and post it in a [noise result issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml). "No clear difference" is a result too. The project answers within a minute with what your code says, and every result goes into [one public table](https://github.com/cosmoh8sgrass/u1-hush/issues?q=label%3A%22all+results%22).

The phone does the analysis; no audio is stored or sent.

| Instead | What it takes |
|---|---|
| A print of your own | Turn on **A/B test mode**. It needs about 40 layers and 20 minutes. |
| To know which level is enough | Pick **All three levels** on the test print page: 16 g of PLA, about 45 minutes. The print tries Evening, Night and Silent in turn, and the meter names the gentlest one that no slower one clearly beats. For a print of your own, turn on **Try all three levels** under A/B test mode, or type `hush print.gcode --ab-levels`. |
| A print that is running anyway | The meter's [quick test](https://u1-hush.cosmocodm2518.workers.dev/#/meter?do=quick), about seven minutes. You switch between normal and quiet in the printer's console, and it says when. |
| No filament | The **[speed check](https://u1-hush.cosmocodm2518.workers.dev/#/meter?do=speeds)**, about four minutes. The empty toolhead drives one speed after another, and the meter says which are loud on your printer. |
| To know what a mat did | Run the speed check, put the mat, the paver or the other feet under the printer, and tap **Change one thing and compare** under the result. The meter shows both checks, speed by speed, and how many dB it changed. |
| No printer at all | The [meter](https://u1-hush.cosmocodm2518.workers.dev/#/meter) can check in half a minute whether your phone hears differences as large as they are. It plays a noise that steps by 12 dB to itself and says how large a step it heard. |
| A whole night | The **night log**: open the meter's link from your print's result page on the phone by your bed. In the morning it shows how loud each minute was, the moments that stood out, and which layer the printer was at then. Levels only, no audio, and they stay on the phone. |

![The noise meter's labelled sample result](images/meter-sample.png)

*The meter's built-in sample: simulated data, clearly labelled, to show what a result looks like.*

### How well the meter works

Tested end to end in Chrome with a simulated microphone: a known 5.00 dB difference read as −5.0 dB (95 % interval −5.03 to −4.98), and no difference read as "no clear difference", 0.0 dB (−0.03 to +0.02).

How often an owner would get an answer was tested on simulated recordings of the sample prints with a true 3 dB difference and layers of uneven loudness, 200 each:

| Print | Figure shown without a tap | With one tap | The 95 % interval then holds the truth |
|---|---:|---:|---:|
| One colour, 11 blocks | 3 % | 99 % | 96 % |
| Two materials, 18 blocks | 5 % | 100 % | 92 % |
| Four colours, 19 blocks | 2 % | 97 % | 94 % |

With no real difference, one tap still gives a figure, and it wrongly says "quieter" in 1 to 3 % of runs. That is why the meter asks for the tap. The simulated noise is an assumption, not a U1: [how it was done](../packages/acoustics/README.md#one-tap).

## What has been checked, and what has not

Nobody on this project owns a U1 yet, so every claim below was checked against **Snapmaker's own firmware code**: [`Snapmaker/u1-klipper`](https://github.com/Snapmaker/u1-klipper) at the commit of firmware 2.2.0, run in Klipper batch mode in Docker with the printer's shipped config. That is the firmware's code on a PC, not a printer: it proves what the firmware accepts and how it plans every move, not how it sounds. You can [check it yourself in the browser](https://u1-hush.cosmocodm2518.workers.dev/#/proof), and every table and how to run it again is in [verify/EVIDENCE.md](../verify/EVIDENCE.md).

| Check | Result |
|---|---|
| Hush's output accepted by the firmware, no error, no unknown command | **72 of 72** runs on the committed samples (6 files × 3 levels × whole print, quiet hours, A/B test, and every option at once: own limits, speeds to avoid, two windows, protected walls, a time budget); the same on firmware 2.1.0, 2.0.0 and 1.6.0; **696 of 696** on the wider set of 25 slicer jobs (arc fitting, vase, by-object, tree supports, ABS, ASA, TPU, 0.6 nozzle, two plates) |
| Every move the firmware plans in a quiet layer stays under every cap that a print file can set | **0 violations in 1,836,663 moves** (14.0 million on the wider set). The same moves as sliced: 1,601,817 over the caps. Not counted, because [only the printer's configuration sets them](#what-it-changes): the dock's acceleration and each toolhead's first purge |
| Layers outside quiet hours are untouched | 3,535 of 3,535 time exactly as in the original |
| Predicted time vs the firmware's own planner | within **0.34 s on a 92-minute print** (0.006 %); at most 0.42 s on the wider set |
| Softer tool changes (optional extra) | every tool-change move planned at 2,500 mm/s² instead of 5,000, nothing else changed; 4 of 4 tests, all 4 fail with the extra removed |
| `undo` gives back the original | byte for byte, 72 of 72 |
| Files no slicer would write: random moves, limits, fans, tool changes and habits of writing, with random settings | 20,000 of 20,000 within every rule and restored byte for byte ([how to try more](ARCHITECTURE.md#files-nobody-sliced)) |
| `.gcode.3mf` checksum the firmware verifies | 24 of 24 correct |
| Browsers | Every page, a file made quiet, the comparison of two files and the saved picture work in Chrome 159, Firefox 132 and WebKit 18.2, the engine of Safari, on a wide window and at phone size. Chrome and Firefox make the same video and run the meter with a simulated microphone |

Every check in that matrix was shown to fail on a deliberately broken file. CI runs the matrix on every push.

**Not tested yet:**

- A print on a real U1, and so any sound level. Hush reports changes in motion, never a decibel figure of its own.
- Upload to a real printer (`hush send`, local mode in the web app). It was tested against Snapmaker's Moonraker fork running in Docker.
- The meter on real phones (iPhone, Android), and in Safari at all: the WebKit it was tried in has no sound. Chrome and Firefox with a simulated microphone only.
- Whether the touchscreen shows the remaining time Hush writes (`M73 R`); Klipper itself reads only the percentage.
- [What the command line tool lists](../packages/cli/README.md#not-tested) and [what the macros on the printer list](../firmware/README.md#what-was-not-verified).
