# Hush: night mode for the Snapmaker U1

**Quiet prints for the hours you choose.** Hush takes a print you sliced for the Snapmaker U1 and makes it quieter: for the whole print, or only for the layers that fall in your quiet hours. It tells you what that costs in time before you print, using a port of the firmware's own motion planner. Stock firmware, nothing to install on the printer.

**Try it now: https://u1-hush.cosmocodm2518.workers.dev** (works with a sample print if you have no file to hand; your own file never leaves your browser).

![Hush home page](docs/images/home.png)

A one-minute tour of the web app with a sample print: [docs/media/hush-demo.mp4](docs/media/hush-demo.mp4).

## Why

The U1 is a fast four-toolhead machine, and owners say it is loud: travel at 500 mm/s, 10,000 mm/s² acceleration, a thump from the bed on every Z-hop, a clunk at the dock on every tool change, and fans. There is no quiet mode on the touchscreen, and Snapmaker Orca ships no quiet process preset (all 18 of its U1 presets travel at 500 mm/s and 10,000 mm/s²). A "Persistent Quiet/Night Mode" is an open request on the Snapmaker forum ([t/42545](https://forum.snapmaker.com/t/42545)). Slowing a print down by hand does not hold: the sliced file sets acceleration again at every change of feature (2,024 times in our four-colour sample).

## What it does

| Noise source | What Hush changes | How, on stock firmware |
|---|---|---|
| Fast moves, motor whine | Caps travel and print speed and XY acceleration | Rewrites `F` and the slicer's own `SET_VELOCITY_LIMIT ACCEL=` lines |
| Bed thump on Z-hop | Caps Z acceleration and speed (Night uses the 200 mm/s² Snapmaker's wiki recommends) | `SET_MAX_Z_ACCEL`, `SET_MAX_Z_VELOCITY` |
| Dock clunk at tool changes | Slows the firmware's own dock and park moves | `SET_VELOCITY_LIMIT VELOCITY=` around each `T<n>` (measured: dock motion 3.04 s → 3.89 s at 200 mm/s) |
| Cavity fan | Caps the auxiliary fan (optional) | `M106 P2` |

Three levels: **Evening**, **Night** and **Silent**. Geometry, extrusion, temperatures and the start routine are never touched. Every changed line is marked `; hush` with its sliced value, so `hush undo` gives back the original byte for byte.

**Quiet hours.** Tell Hush when the print starts and when you need quiet (for example 22:00 to 07:00). Only the layers in that window are slowed; the rest print exactly as sliced. Add a "must finish by" time and Hush picks the quietest level that still makes it, or says that none does.

![A result in the web app](docs/images/result.png)

## Three ways to use it

1. **Web app**: https://u1-hush.cosmocodm2518.workers.dev. Drop a `.gcode` or `.gcode.3mf`, pick a level and the hours, download the quiet file. The page can only talk to its own site (`connect-src 'self'` in its response headers), so a print file cannot be sent anywhere.
2. **Command line**: `hush my-print.gcode.3mf --level night --quiet-hours 22:00-07:00`. Also `hush undo`, `hush info`, `hush send` (upload to the printer on your network) and `hush ui` (the web app on your own computer, with printer upload). Single-file programs for Windows, macOS and Linux. See [packages/cli](packages/cli/README.md).
3. **Live mode on the printer** (optional macro pack): `HUSH LEVEL=night` from the Fluidd console quiets a print that is already running. See [firmware](firmware/README.md).

To print the quiet file: upload it in Fluidd (or with `hush send`) and start it from the touchscreen. Starting a multi-colour print from Fluidd skips the U1's automatic filament-to-toolhead mapping (a known limitation, forum t/43291), so the touchscreen is the safe route.

## Evidence

Nobody on this project owns a U1 yet, so every claim below was checked against **Snapmaker's own firmware code**: [`Snapmaker/u1-klipper`](https://github.com/Snapmaker/u1-klipper) at the firmware 2.2.0 commit, run in Klipper batch mode in Docker with the printer's shipped config. That is the firmware's code on a PC, not a printer: it proves what the firmware accepts and how it plans every move, not how it sounds. Full tables and how to re-run them: [verify/EVIDENCE.md](verify/EVIDENCE.md).

| Check | Result |
|---|---|
| Hush's output accepted by the firmware, no error, no unknown command | **54 of 54** runs on the committed samples (6 files × 3 levels × whole print, quiet hours, A/B test); **504 of 504** on the wider set of 25 slicer jobs (arc fitting, vase, by-object, tree supports, ABS, ASA, TPU, 0.6 nozzle, two plates) |
| Every move the firmware plans in a quiet layer stays under the level's caps | **0 violations in 1,357,708 moves** (10.1 million on the wider set). The same moves as sliced: 1,194,250 over the caps |
| Layers outside quiet hours are untouched | 2,642 of 2,642 time exactly as in the original |
| Predicted time vs the firmware's own planner | within **0.34 s on a 93-minute print** (0.006 %) |
| `undo` gives back the original | byte for byte, 54 of 54 |
| `.gcode.3mf` checksum the firmware verifies | 18 of 18 correct |

Every check in that matrix was shown to fail on a deliberately broken file. CI runs the matrix on every push.

**What it costs in time.** Motion time in the firmware's planner, first layer to the end of the print (heating not counted):

| Sample | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| One colour, 130 layers | 18 min 11 s | +11.5 % | +34.9 % | +79.5 % |
| Two materials, PLA + PETG | 33 min 36 s | +9.8 % | +28.7 % | +65.9 % |
| Four colours, 120 tool changes | 56 min 55 s | +10.5 % | +29.9 % | +63.7 % |

On a whole print the share is smaller, because the start routine and heating do not change: for the four-colour sample Hush predicts 1 h 16 min → 1 h 26 min at Night (+14 %). That includes an estimate for heating, which batch mode cannot check.

**The noise meter** was tested end to end in Chrome with a fake microphone playing a recording with a known 5.00 dB difference: the page reported −5.0 dB (95 % interval −5.03 to −4.98), and "cannot tell" for a recording with no difference.

## Help measure it

How much quieter is the real printer? That needs owners. If you have a U1:

1. In the web app, turn on **A/B test mode** and quiet any ordinary print. The print alternates between normal and quiet blocks of 90 s to 4 min.
2. Open the meter link (or scan the QR code) on a phone, put the phone about 1 m from the printer, and start the print.
3. The meter reports quiet minus normal in dB with its confidence interval, or says it cannot tell. Tap **Copy result** and post it in a [noise result issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml).

The phone does the analysis; no audio is stored or sent.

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
| [`firmware`](firmware) | Optional Klipper macro pack for live mode |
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

GPL-3.0-or-later. See [LICENSE](LICENSE).
