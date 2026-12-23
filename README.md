# Hush: night mode for the Snapmaker U1

[![Night mode for the Snapmaker U1. Hills drawn from a print's planned speeds: high on the left, as sliced at 500 mm/s, and low on the right, at Night with 200 mm/s.](docs/images/cover.png)](https://u1-hush.cosmocodm2518.workers.dev)

**Quiet prints for the hours you choose.** Hush takes a print you sliced for the Snapmaker U1 and makes it quieter: for the whole print, or only for the layers that fall in your quiet hours. It tells you what that costs in time before you print, using a port of the firmware's own motion planner. Stock firmware, nothing to install on the printer.

**Try it now: https://u1-hush.cosmocodm2518.workers.dev** (works with a sample print if you have no file to hand; your own file never leaves your browser).

![The same moves of a four-colour print, as sliced and at Night, side by side in real time](docs/media/replay.gif)

*Sixteen seconds of a four-colour print with one tool change, in real time: exactly the same moves, 500 mm/s against 200. [Hear the motors too](https://u1-hush.cosmocodm2518.workers.dev) on the site, or watch the [one-minute video](docs/media/hush-demo.mp4).*

**Have a U1?** Nobody has measured the sound yet. Print the [ready-made test](https://u1-hush.cosmocodm2518.workers.dev/#/test): 8 g of PLA, 28 minutes, one tap on your phone.

## Why

The U1 is a fast four-toolhead machine, and owners say it is loud: travel at 500 mm/s, 10,000 mm/s² acceleration, a thump from the bed on every Z-hop, a clunk at the dock on every tool change, and fans. There is no quiet mode on the touchscreen, and Snapmaker Orca ships no quiet process preset (all 18 of its U1 presets travel at 500 mm/s and 10,000 mm/s²). A "Persistent Quiet/Night Mode" is an open request on the Snapmaker forum ([t/42545](https://forum.snapmaker.com/t/42545)). Slowing a print down by hand does not hold: the sliced file sets acceleration again at every change of feature (2,024 times in our four-colour sample).

## What it does

| Noise source | What Hush changes | How, on stock firmware |
|---|---|---|
| Fast moves, motor whine | Caps travel and print speed and XY acceleration | Rewrites `F` and the slicer's own `SET_VELOCITY_LIMIT ACCEL=` lines |
| Bed thump on Z-hop | Caps Z acceleration and speed (Night uses the 200 mm/s² Snapmaker's wiki recommends) | `SET_MAX_Z_ACCEL`, `SET_MAX_Z_VELOCITY` |
| Dock clunk at tool changes | Slows the firmware's own dock and park moves | `SET_VELOCITY_LIMIT VELOCITY=` around each `T<n>` (measured: dock motion 3.04 s → 3.89 s at 200 mm/s) |
| Cavity fan | Caps the auxiliary fan (optional) | `M106 P2` |
| Top cover fan | Lowers the fixed 60 % to 30 % (Night) or off (Silent); the printer still turns it up when the chamber gets warm | `SET_PURIFIER_MODE … FAN_SPEED=` |

Three levels: **Evening**, **Night** and **Silent**, or your own limits for speed, acceleration and fans. Geometry, extrusion, temperatures and the start routine are never touched. Every changed line is marked `; hush` with its sliced value, so `hush undo` gives back the original byte for byte.

**Quiet hours.** Tell Hush when the print starts and when you need quiet (for example 22:00 to 07:00). Only the layers in that window are slowed; the rest print exactly as sliced. Each window can have its own level, for example Evening from 19:00 and Silent from 22:00. In a bedroom, the chamber light can go off for the quiet part too.

**A time to keep to.** Say when the print must be done, or how much longer it may take, and Hush loosens the level just enough to make it. It does not jump to a louder level: it searches between them and simulates each try.

**The answer moves with you.** Open a file and all three levels are on one clock, each with the time it would be done. Drag the start, the quiet hours or the finish-by time and the plan follows within a frame of the screen; nothing has to be run again.

**What you will hear, counted.** Next to the time it costs, every level says how many jolts it leaves: starts and stops that change the head's speed by more than 100 mm/s at more than 5,000 mm/s². The one-colour sample has 6,841 of them as sliced and none at Night; the four-colour one goes from 16,093 to 60. A chart shows them minute by minute through the print.

**See and hear it first.** The result shows any layer of your own print both ways at once, with the motors' tones worked out from the planned steps. It is not a recording, and both sides play equally loud: pitch and rhythm are the plan's, loudness is for a real U1 to show.

![A four-colour print in the web app: the headline says it is quiet for part of the night and when it is done, over a clock with the print at every level](docs/images/result.png)

## Why slower is quieter

Nobody has measured a U1 running Hush yet, so this is physics, not a decibel claim. The machine numbers come from the printer's own `printer.cfg` in firmware 2.2.0 and from the sliced file.

- **Pitch.** An X or Y motor turn is 40 mm of belt in 200 full steps, so a motor makes 5 full steps per mm. At the stock 500 mm/s that is 2.5 to 3.5 kHz (a CoreXY diagonal turns one motor √2 times faster), inside the 1 to 5 kHz band where hearing is most sensitive (ISO 226). Night moves it to 1.0 to 1.4 kHz.
- **Push.** Every start and stop pushes the frame with mass × acceleration. The mass is not published, but it cancels: Night's 2,500 mm/s² pushes a quarter as hard as the sliced 10,000.
- **Corners and Z.** The kick at a corner scales with the square corner velocity. The Z "thump", which Snapmaker's wiki puts down to the Z motor's reverse force, scales with Z acceleration.
- **Snapmaker's own compensation.** Firmware 2.2.0 added Motor Vibration Compensation, off until its owner calibrates it (Settings, Device Calibration). Use it with Hush: the calibration tests motor speeds up to 290 mm/s, a stock four-colour print covers 34 % of its distance faster than that, and at Night and Silent none of it. `HUSH_STATUS` says whether yours is calibrated.
- **Limits.** The dock's acceleration (`switch_accel 5000`) and the 10,000 mm/s² inside each toolhead's first purge are set in the printer's config, so no print file can change them. Owners with Advanced Mode can lower the dock's acceleration with an optional config file: see [Softer tool changes](firmware/README.md#softer-tool-changes-optional).

| | Stock | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Travel speed, mm/s | 500 | 300 | 200 | 120 |
| Motor full steps per second at that speed, kHz | 2.5–3.5 | 1.5–2.1 | 1.0–1.4 | 0.60–0.85 |
| Hardest push at an XY start or stop, × stock | 1 | 0.5 | 0.25 | 0.12 |
| Kick at a square corner, × stock | 1 | 1 | 0.75 | 0.63 |
| Push at a Z start or stop, × stock | 1 | 0.5 | 0.4 | 0.3 |

Whether that sounds quieter is what the A/B test in [Help measure it](#help-measure-it) settles. The full derivation, with every source line: [docs/WHY-QUIETER.md](docs/WHY-QUIETER.md).

## Four ways to use it

1. **Web app**: https://u1-hush.cosmocodm2518.workers.dev. Drop a `.gcode` or `.gcode.3mf`, pick a level and the hours, download the quiet file. After the first visit it also works with no connection, and a browser can install it as an app. The page can only talk to its own site (`connect-src 'self'` in its response headers), so a print file cannot be sent anywhere.
2. **Command line**: `hush my-print.gcode.3mf --level night --quiet-hours 22:00-07:00`. Also `hush undo`, `hush info`, `hush send` (upload to the printer on your network) and `hush ui` (the web app on your own computer, with printer upload). Single-file programs for Windows, macOS and Linux. See [packages/cli](packages/cli/README.md).
3. **Night hours on the printer itself**: `hush night 22:00-07:00 --printer 192.168.1.42`, or the button on the "On the printer" page of `hush ui`. After that every print between those hours runs quiet, straight from the slicer, with no file to process and nothing to type. It works on stock firmware with Advanced Mode on (no root), survives restarts, takes new hours during a print, and puts everything back if Klipper refuses the file. The hours can have several spans, a level for each and other hours on some days, and quiet mode can switch the chamber light off too. The same macros switch a running print by hand: `HUSH LEVEL=night` in the console, `hush on`, `hush off` and `hush status` on your computer, or the "Right now" panel of `hush ui`. A phone or a smart home can do it too: [recipes](docs/SMART-HOME.md). An optional extra softens the tool change itself (its acceleration, 5,000 → 2,500 mm/s²), which no print file can do. See [firmware](firmware/README.md).
4. **Presets for Snapmaker Orca**: a quiet twin of each of the 18 U1 presets the slicer ships, at every level. Import one ZIP and slice as always. A preset slows the toolhead for the whole print; the bed, the tool changes and quiet hours need one of the other three. See [presets](presets/README.md).

To print the quiet file: upload it in Fluidd (or with `hush send`) and start it from the touchscreen. Starting a multi-colour print from Fluidd skips the U1's automatic filament-to-toolhead mapping (a known limitation, forum t/43291), so the touchscreen is the safe route.

If you cancel a quiet print, restart the printer before the next one (or type `SET_VELOCITY_LIMIT VELOCITY=500 SQUARE_CORNER_VELOCITY=8`, `SET_MAX_Z_ACCEL A=500` and `SET_MAX_Z_VELOCITY V=30`). Klipper keeps the last limits it was given, so otherwise the next print can start with quiet limits: slower, never unsafe. What the firmware does on pause, cancel, runout and power loss: [ARCHITECTURE.md, boundary conditions](docs/ARCHITECTURE.md#boundary-conditions).

## Evidence

Nobody on this project owns a U1 yet, so every claim below was checked against **Snapmaker's own firmware code**: [`Snapmaker/u1-klipper`](https://github.com/Snapmaker/u1-klipper) at the firmware 2.2.0 commit, run in Klipper batch mode in Docker with the printer's shipped config. That is the firmware's code on a PC, not a printer: it proves what the firmware accepts and how it plans every move, not how it sounds. Full tables and how to re-run them: [verify/EVIDENCE.md](verify/EVIDENCE.md).

| Check | Result |
|---|---|
| Hush's output accepted by the firmware, no error, no unknown command | **54 of 54** runs on the committed samples (6 files × 3 levels × whole print, quiet hours, A/B test); **504 of 504** on the wider set of 25 slicer jobs (arc fitting, vase, by-object, tree supports, ABS, ASA, TPU, 0.6 nozzle, two plates) |
| Every move the firmware plans in a quiet layer stays under the level's caps | **0 violations in 1,362,546 moves** (10.2 million on the wider set). The same moves as sliced: 1,201,961 over the caps |
| Layers outside quiet hours are untouched | 2,300 of 2,300 time exactly as in the original |
| Predicted time vs the firmware's own planner | within **0.34 s on a 92-minute print** (0.006 %) |
| Softer tool changes (optional extra) | every tool-change move planned at 2,500 mm/s² instead of 5,000, nothing else changed; 4 of 4 tests, all 4 fail with the extra removed |
| `undo` gives back the original | byte for byte, 54 of 54 |
| Files no slicer would write: random moves, limits, fans, tool changes and habits of writing, with random settings | 20,000 of 20,000 within every rule and restored byte for byte ([how to try more](docs/ARCHITECTURE.md#files-nobody-sliced)) |
| `.gcode.3mf` checksum the firmware verifies | 18 of 18 correct |

Every check in that matrix was shown to fail on a deliberately broken file. CI runs the matrix on every push.

**What it costs in time.** Motion time in the firmware's planner, first layer to the end of the print (heating not counted):

| Sample | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| One colour, 130 layers | 18 min 11 s | +11.5 % | +34.9 % | +79.5 % |
| Two materials, PLA + PETG | 33 min 36 s | +9.8 % | +28.7 % | +65.8 % |
| Four colours, 120 tool changes | 56 min 55 s | +10.5 % | +29.9 % | +62.3 % |

On a whole print the share is smaller, because the start routine and heating do not change: for the four-colour sample Hush predicts 1 h 16 min → 1 h 26 min at Night (+14 %). That includes an estimate for heating, which batch mode cannot check.

**The noise meter** was tested end to end in Chrome with a simulated microphone: a known 5.00 dB difference read as −5.0 dB (95 % interval −5.03 to −4.98), and no difference read as "no clear difference", 0.0 dB (−0.03 to +0.02).

How often an owner would get an answer was tested on simulated recordings of the sample prints with a true 3 dB difference and layers of uneven loudness, 200 each:

| Print | Figure shown without a tap | With one tap | The 95 % interval then holds the truth |
|---|---:|---:|---:|
| One colour, 11 blocks | 3 % | 99 % | 96 % |
| Two materials, 18 blocks | 5 % | 100 % | 92 % |
| Four colours, 19 blocks | 2 % | 97 % | 94 % |

With no real difference, one tap still gives a figure, and it wrongly says "quieter" in 1 to 3 % of runs. That is why the meter asks for the tap. The simulated noise is an assumption, not a U1: [how it was done](packages/acoustics/README.md#one-tap).

## Help measure it

How much quieter is the real printer? That needs owners. The quick way is the [test print page](https://u1-hush.cosmocodm2518.workers.dev/#/test):

1. Download the test print (one colour: 8 g of PLA, about 28 minutes; or four colours with tool changes) and upload it to the printer.
2. Scan the code with your phone. It opens the meter with this print's schedule. Put the phone about 1 m away.
3. Start the print on the touchscreen, and tap once when the first layer starts, just after the straight line it draws at the front of the plate. The print alternates between normal and Night on its own.
4. The meter reports quiet minus normal in dB with its margin. Tap **Copy result** and post it in a [noise result issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml). "No clear difference" is a result too.

Any print of your own works as well: turn on **A/B test mode**. It needs about 40 layers and 20 minutes. The phone does the analysis; no audio is stored or sent.

Shorter, with a print that is running anyway: the meter's [quick test](https://u1-hush.cosmocodm2518.workers.dev/#/meter?do=quick) takes about seven minutes. You switch between normal and quiet in the printer's console, and it says when.

Half a minute, with no printer at all: the [meter page](https://u1-hush.cosmocodm2518.workers.dev/#/meter) can check whether your phone hears differences as large as they are. It plays a noise that steps by 12 dB to itself and says how large a step it heard.

For the night itself there is a **night log**: open the meter's link from your print's result page on the phone by your bed. In the morning it shows how loud each minute was, the moments that stood out, and which layer the printer was at then. Levels only, no audio, and they stay on the phone.

![The noise meter's labelled sample result](docs/images/meter-sample.png)

*The meter's built-in sample: simulated data, clearly labelled, to show what a result looks like.*

## What is not tested yet

- A print on a real U1, and so any sound level. Hush reports changes in motion, never a decibel figure of its own.
- Upload to a real printer (`hush send`, local mode in the web app). It was tested against Snapmaker's Moonraker fork running in Docker.
- The meter on real phones (iPhone, Android); Chrome with a fake microphone only.
- Whether the touchscreen shows the remaining time Hush writes (`M73 R`); Klipper itself reads only the percentage.

## How it works

```
sliced .gcode / .gcode.3mf
   → @u1-hush/sim    plan every move the way the firmware does: time per layer, speeds, accelerations, Z reversals
   → @u1-hush/core   choose a level per layer (quiet hours, finish-by), rewrite, simulate again, report
   → quiet file + report
```

The simulator ports Klipper's look-ahead planner and replays the U1's tool-change and park routines from `lava/printer.cfg`. The design, every number and its source are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Folder | What |
|---|---|
| [`packages/sim`](packages/sim) | Firmware-matched motion planner and time model |
| [`packages/core`](packages/core) | Levels, rewriting, quiet hours, finish-by, `.gcode.3mf` |
| [`packages/acoustics`](packages/acoustics) | Phone noise meter: capture, A-weighting, A/B analysis |
| [`packages/cli`](packages/cli) | `hush` command line tool |
| [`apps/web`](apps/web) | Web app (static, on Cloudflare) |
| [`packages/printer`](packages/printer) | Puts night hours on a printer over the network, and takes them off again |
| [`presets`](presets) | Quiet process presets for Snapmaker Orca |
| [`firmware`](firmware) | Klipper macros: night hours, live mode, and softer tool changes |
| [`verify`](verify) | Snapmaker's firmware code in Docker: acceptance, caps, timing |
| [`tools/slice`](tools/slice) | Headless Snapmaker Orca 2.4.3 that makes the test prints |
| [`fixtures/corpus`](fixtures/corpus) | Committed sample prints |

Build and test: `pnpm install`, `pnpm -r test`, `bash verify/matrix.sh` (needs Docker).

## Credits

- [Klipper](https://github.com/Klipper3d/klipper) (GPL-3.0): the planner maths the simulator ports.
- [Snapmaker/u1-klipper](https://github.com/Snapmaker/u1-klipper) and [u1-moonraker](https://github.com/Snapmaker/u1-moonraker) (GPL-3.0): the firmware every result is checked against.
- [u1-dryrun](https://github.com/DesignMaster-Solutions/u1-dryrun) (GPL-3.0): worked out how to run the U1 firmware in Klipper batch mode; parts of `verify/` are adapted from it and say so in their headers.
- Snapmaker Orca: slices the test prints.

Not affiliated with Snapmaker. Snapmaker and U1 are trademarks of their owner.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE). The web app's fonts, Host Grotesk and Geist Mono, are under the SIL Open Font License 1.1; their licences are [next to them](apps/web/src/fonts).
