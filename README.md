# Hush: night mode for the Snapmaker U1

**English** · [Deutsch](README.de.md) · [简体中文](README.zh-CN.md)

[![Night mode for the Snapmaker U1. Hills drawn from a print's planned speeds: high on the left, as sliced at 500 mm/s, and low on the right, at Night with 200 mm/s.](docs/images/cover.png)](https://u1-hush.cosmocodm2518.workers.dev)

**Hush rewrites your sliced file so the U1 moves gently while you sleep.** For the whole print, or only for the layers that fall in your quiet hours. You see what it costs in time before you print. Stock firmware, nothing to install on the printer.

### [Try it in your browser](https://u1-hush.cosmocodm2518.workers.dev) · [Which way is for me?](https://u1-hush.cosmocodm2518.workers.dev/#/?ways) · [Help](docs/HELP.md)

It works with a sample print if you have no file to hand. Your own file never leaves the browser.

![The same moves of a four-colour print, as sliced and at Night, side by side in real time](docs/media/replay.gif)

*Sixteen seconds of a four-colour print with one tool change, in real time: exactly the same moves, 500 mm/s against 200. [Hear the motors too](https://u1-hush.cosmocodm2518.workers.dev) on the site, or watch the [78-second video](docs/media/hush-demo.mp4).*

> **Have a U1?** Nobody has measured the sound yet, so this page gives no decibel figure. Print the [ready-made test](https://u1-hush.cosmocodm2518.workers.dev/#/test): 8 g of PLA, 28 minutes, one tap on your phone.

## Why

Owners say the U1 is loud: travel at 500 mm/s, a thump from the bed on every Z-hop, a clunk at the dock on every tool change, and fans. The touchscreen has no quiet mode, and all 18 presets Snapmaker Orca ships for it travel at full speed. A "Persistent Quiet/Night Mode" is an open request on [Snapmaker's forum](https://forum.snapmaker.com/t/42545).

Slowing a print down by hand does not hold: the sliced file sets the acceleration again at every change of feature, 2,024 times in our four-colour sample. Hush changes those lines themselves.

## What you get

| | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Travel speed, mm/s | 500 | 300 | 200 | 120 |
| Hardest push at a start or stop, × stock | 1 | 0.5 | 0.25 | 0.12 |
| Pitch of the motors, kHz | 2.5–3.5 | 1.5–2.1 | 1.0–1.4 | 0.60–0.85 |
| Jolts in a four-colour print | 16,093 | 209 | 60 | 60 |
| The same print takes | 1 h 16 min | 4–6 min longer | 11–17 min longer | 27–36 min longer |

How much longer depends on how fast the nozzles heat, which a PC cannot check: slower moves hide in the wait for a hot nozzle.

- **Quiet hours.** Only the layers between, say, 22:00 and 07:00 are slowed. The rest prints exactly as sliced.
- **A time to be done by.** Hush loosens the limits just enough to make it.
- **Which print first.** With several files, Hush finds the order that is done soonest with nobody up at night.
- **A start that waits.** Press start at night, and the printer begins in the morning, noisy start routine and all.
- **The bed, the tool changes and two fans** are quieted too, not only the head.
- **Nothing lost.** Shape, extrusion and temperatures stay as they are, and `hush undo` gives your file back byte for byte.

![A four-colour print in the web app: the headline says it is quiet for part of the night and when it is done, over a clock with the print at every level](docs/images/result.png)

Everything it does, and how to set it: **[the guide](docs/GUIDE.md)**.

## Four ways to use it

| | For | Start |
|---|---|---|
| **[Web page](https://u1-hush.cosmocodm2518.workers.dev/#/quiet)** | One print now | Drop the file on the page |
| **[On the printer](firmware/README.md)** | Every night, whatever you print. Needs Advanced Mode, no root | `hush night 22:00-07:00 --printer 192.168.1.42` |
| **[Command line](packages/cli/README.md)** | A folder, a script, or [a page that talks to your printer](docs/GUIDE.md#the-page-on-your-own-computer) | `hush my-print.gcode.3mf --quiet-hours 22:00-07:00` |
| **[Slicer presets](presets/README.md)** | Whole prints, always quiet, from Snapmaker Orca or OrcaSlicer | Import one ZIP |

Start the quiet file from the touchscreen: a multi-colour print started from Fluidd does not get the U1's automatic matching of filaments to toolheads. And there are [other ways to print quietly](https://u1-hush.cosmocodm2518.workers.dev/#/compare); some of them cost less time.

## Can I trust it?

Nobody on this project owns a U1 yet. Everything was checked against **Snapmaker's own firmware code**, versions 1.6.0 to 2.2.0, running on a PC. That proves what the printer's firmware accepts and how it plans every move. It does not prove how it sounds.

| | |
|---|---|
| Quiet files the firmware accepts | 72 of 72 on the sample files, on each of four versions; 696 of 696 on a wider set |
| Moves in quiet layers over a limit that a print file can set | 0 of 1,836,663. As sliced, 1,601,817 of them are. [Two limits only the printer can set](docs/GUIDE.md#what-it-changes) |
| Predicted time against the firmware's own | never more than 0.42 s off, on prints of up to 9 hours |
| `undo` gives the original back | byte for byte, 72 of 72 |

**Not tested yet:** a print on a real U1, and so any sound level. An upload to a real printer. The noise meter on real phones. The time shown on the touchscreen. [The full list](docs/GUIDE.md#what-has-been-checked-and-what-has-not).

[Check it yourself in the browser](https://u1-hush.cosmocodm2518.workers.dev/#/proof), or read [every table and how to run it again](verify/EVIDENCE.md).

## Read on

| | |
|---|---|
| [Guide](docs/GUIDE.md) | Everything Hush can do, what it costs, how to measure your printer |
| [Help](docs/HELP.md) | When something goes wrong, by what you see |
| [Why slower is quieter](docs/WHY-QUIETER.md) | The physics, from the U1's own configuration |
| [Slice quieter](docs/SLICE-QUIETER.md) | Three slicer settings that keep the bed still, leave fewer jolts and save time |
| [Smart home](docs/SMART-HOME.md) | Quiet mode from a phone or Home Assistant |
| [How it is built](docs/ARCHITECTURE.md) | The design, every number and its source |
| [Changes](CHANGELOG.md) | What is new in each version |
| [Contributing](CONTRIBUTING.md) | A noise measurement helps most, and needs no code |

## Credits

- [Klipper](https://github.com/Klipper3d/klipper) (GPL-3.0): the planner maths the simulator ports.
- [Snapmaker/u1-klipper](https://github.com/Snapmaker/u1-klipper) and [u1-moonraker](https://github.com/Snapmaker/u1-moonraker) (GPL-3.0): the firmware every result is checked against.
- [u1-dryrun](https://github.com/DesignMaster-Solutions/u1-dryrun) (GPL-3.0): worked out how to run the U1 firmware in Klipper batch mode; parts of `verify/` are adapted from it and say so in their headers.
- Snapmaker Orca: slices the test prints.

Not affiliated with Snapmaker. Snapmaker and U1 are trademarks of their owner.

GPL-3.0-or-later, see [LICENSE](LICENSE). The web app's fonts, Host Grotesk and Geist Mono, are under the SIL Open Font License 1.1; their licences are [next to them](apps/web/src/fonts).
