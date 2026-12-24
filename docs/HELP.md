# When something goes wrong

Find what you see. Lines like this are messages, word for word:

> No answer from

| The file | The printer | The noise meter | The command line |
|---|---|---|---|
| [Hush refuses it](#hush-refuses-my-file) | [Cannot be reached](#the-printer-cannot-be-reached) | [No microphone](#the-meter-cannot-use-the-microphone) | [Windows or macOS blocks it](#windows-or-macos-blocks-the-program) |
| [Nothing was changed](#it-says-nothing-was-changed) | [Night hours will not install](#the-night-hours-will-not-install) | ["Cannot tell"](#the-meter-shows-no-figure) | [The slicer shows an error code](#the-slicer-shows-an-error-code-after-an-export) |
| [It does not sound quieter](#it-does-not-sound-quieter) | [The night came and it stayed loud](#the-night-came-and-the-printer-stayed-loud) | ["No clear difference"](#the-meter-says-no-clear-difference) | [An export is not quiet](#the-exported-file-is-not-quiet) |
| [Quiet at the wrong time](#it-was-quiet-at-the-wrong-time) | [The next print is slow](#the-next-print-is-slow) | [The phone stopped listening](#the-phone-stopped-listening) | |
| [Wrong colours, or it will not start](#wrong-colours-or-the-print-will-not-start) | [Klipper does not start](#klipper-does-not-start) | | |
| [It stands still](#the-printer-stands-still) | | | |

With the [command line tool](../packages/cli/README.md), start here. It looks at your settings, your slicer, your printer and the files you name, says what is wrong and what to do, and changes nothing:

```
hush doctor my-print.gcode --printer 192.168.1.42
```

Nothing here has been seen on a real U1 yet. The messages come from the code, and what the printer does comes from Snapmaker's firmware source, version 2.2.0.

## The file

### Hush refuses my file

> This does not look like a sliced print: it has no printer settings and no layers.

It is a model, or something else. Slice it, then export the plate as G-code. A project from the slicer is not a print yet either:

> is a 3MF project without sliced G-code. Slice it and export it as a .gcode.3mf first.

---

> Hush relies on the U1's firmware and would be guessing on another printer.

The file names another printer. If it really is for a U1, for example from a slicer that uses another name for it, choose **Process it anyway** on the page or add `--force` to the command. Do not do that with a file for another machine.

---

> This print is not complete: the file breaks off before the lines that end the print and switch the heaters off.

Do not print this file, with or without Hush: the heaters would stay on at the end. A copy was cut short, or a disk was full. Export it again.

---

> This 3MF file is damaged or only partly copied

Export it from the slicer again. Copying it once more from the same place helps only if the copy was the problem.

---

> The file was edited after Hush wrote it, so it cannot be restored exactly.

Undo gives the sliced file back byte for byte or not at all. Someone, or another program, changed a line Hush had marked. Slice again.

### It says nothing was changed

> and never reaches the quiet hours, so nothing was changed.

The print is over before your quiet hours begin, or starts after they end. Check the start time: it is the time you gave, not the time you press print.

---

> is at or above the speeds this file already uses in the quiet layers, so no feed rate was changed.

You sliced with slow speeds already, perhaps with one of the [quiet presets](../presets/README.md). Take a quieter level if you want more.

---

> This file has no layer markers (;LAYER_CHANGE), so Hush cannot tell where it is safe to change speed.

Snapmaker Orca and OrcaSlicer write them. A file that went through another program may have lost them.

### It does not sound quieter

Work down this list.

1. **Did you print the right file?** The quiet one has `_hush` in its name. `hush info <file>` says whether a file is quiet and which layers.
2. **Were you listening to a quiet layer?** With quiet hours, the layers outside them are as sliced. The start of a print, with its heating, homing, bed levelling and purging, is never changed. It can be [moved into the morning](GUIDE.md#quiet-hours) instead.
3. **Is it a fan?** Hush lowers the auxiliary fan and the top cover's fan. It cannot reach the fans of the hotend, the mainboard or the power supply, and it leaves the part fan alone because less cooling changes the print. The cover's fan turns itself up when the chamber gets warm.
4. **Is it the tool change?** Hush slows the way to the dock. How hard the toolhead starts and stops there is fixed in the printer's configuration. [An optional file](../firmware/README.md#softer-tool-changes-optional) can halve it.
5. **Is "Protect surface finish" on?** Then the outer walls keep their speed, and stay as loud as sliced. It is on to begin with when you give quiet hours.
6. **Are the motors calibrated?** Run Motor Vibration Compensation once: on the touchscreen, Settings, Device Calibration. It is Snapmaker's own correction, it is off until you do, and it works together with Hush.

If it still sounds the same, you have found something out. Nobody has measured a U1 with Hush yet, so please [post what you heard or measured](https://github.com/cosmoh8sgrass/u1-hush/issues/new/choose). [Other ways to print quietly](https://u1-hush.cosmocodm2518.workers.dev/#/compare) has more to try, and the meter's [speed check](https://u1-hush.cosmocodm2518.workers.dev/#/meter?do=speeds) finds the speeds your own printer is loud at.

### It was quiet at the wrong time

A quiet file does not know the clock. Hush works out which layers fall into your hours from the start time you gave.

- **You started later or earlier than you said.** Make the file again with the right start.
- **The print paused**, for a filament change for example. Everything after the pause moves by as long as it took.
- **It drifted.** Heating times are estimates. Hush starts quiet 10 minutes early and ends it 10 minutes late to allow for that.

If this happens often, let the printer watch the clock itself: [night hours on the printer](https://u1-hush.cosmocodm2518.workers.dev/#/printer).

### The printer stands still

**Right after you pressed start.** Hush may have made the file to wait: "Press start now, and let the printer wait" on the page, or `--wait-until`. `hush info <file>` says so. The heaters are off meanwhile, and the file sends this to the printer's display every five minutes:

> Hush: the print begins in

Nobody has seen yet what the U1's touchscreen does with it. A cancel is taken within five seconds. To print at once, make the file again without the wait.

**In the middle of a print.** The print has a pause in it, for a colour change for example, and stands still until someone presses Resume. Hush says so when it makes the file, with the layer and the time:

> stands still until someone presses Resume.

If the pause falls into the night, start at another time. `hush plan <file>` looks for one that keeps the pauses out of your quiet hours.

### Wrong colours, or the print will not start

**Start it on the touchscreen.** A print started from Fluidd, or from any program over the network, does not get the U1's automatic matching of filaments to toolheads. Snapmaker has confirmed this ([forum, 43291](https://forum.snapmaker.com/t/43291)). It is so with or without Hush.

**A `.gcode.3mf` does not show up in Fluidd's list.** Snapmaker's Moonraker stores such a file and leaves it out of the list. Put the `.gcode` on the printer that the page's download button saves. `hush send` does that by itself.

**The time left on the touchscreen is wrong.** Hush writes the new times into the file. The firmware reads only the percentage from those lines, and we do not know what the touchscreen does with the minutes. The time on Hush's result page is the one to go by.

## The printer

### The printer cannot be reached

> No answer from

1. Open the same address in a browser. If Fluidd does not come up either, the address is wrong, the printer is off, or the computer is on another network. A guest network is another network.
2. Give the address as `192.168.1.42`, without `https`.
3. On the page of the website, this cannot work at all: a site on the internet is not allowed to talk to a printer in your home. Run `hush ui` on your computer and use the page it opens.

> answered, but not like a printer. Check the address.

Something else lives there, often the router or a print server.

### The night hours will not install

> The printer's configuration is locked. On the touchscreen turn on Advanced Mode (Settings, Maintenance), then try again.

Do just that. Without Advanced Mode the printer lets nobody write its settings.

---

> and this needs a restart of its firmware. Try again when the print is done. Nothing was changed.

The first installation restarts Klipper, which would end your print. Later changes of the hours need no restart and work during a print.

---

> Klipper did not accept the change, so every file was put back and the printer is ready again.

The rest of the message is Klipper's reason. The usual one is a second macro with the same name: Hush wraps `SET_VELOCITY_LIMIT` and `M204`, and another add-on that does so too cannot be there at the same time. If it is something else, please [report it](https://github.com/cosmoh8sgrass/u1-hush/issues/new/choose) with the whole message.

---

> The macros on this printer are from an older Hush and do not know this. Set the night hours once more to update them.

Run `hush night` with your hours again.

### The night came and the printer stayed loud

Ask it: `hush status --printer <address>` on your computer, or `HUSH_STATUS` in Fluidd's console. It says whether quiet mode is on, waiting or off, and why.

| What you find | What it means |
|---|---|
| The console does not know `HUSH_STATUS` | A Snapmaker update rewrote `printer.cfg`, and the line that loads Hush went with it. Run `hush night` with your hours again. |
| It waits for the first layer | Heating, homing and levelling always run as they are. Quiet mode comes on at layer 1. |
| It waits and the print is well under way | The file has no layer counter. Type `HUSH NOW=1`. |
| The clock is wrong, or not known | A printer that was never online thinks it is 1970, and then Hush waits. `HUSH_CLOCK NOW=21:45` sets the clock for Hush until the next restart. `hush night` with your hours sets it for good. |
| The hours are skipped | Someone typed `HUSH_OFF`, which means not tonight. `HUSH` switches it on again. |
| Quiet mode is on | Then what you hear is a [fan or the dock](#it-does-not-sound-quieter), or the purge behind the bed, which it leaves alone. |

In summer time, a printer in another time zone is an hour off: run `hush night` with your hours again.

### The next print is slow

You cancelled a quiet print. The printer keeps the last limits it was given, so the next print can start with them. That is slower and never unsafe. Type `hush reset`, press **Full speed again** on the page of `hush ui`, or restart the printer. Without Hush at hand, type this in Fluidd's console:

```
SET_VELOCITY_LIMIT VELOCITY=500 SQUARE_CORNER_VELOCITY=8
SET_MAX_Z_ACCEL A=500
SET_MAX_Z_VELOCITY V=30
```

`HUSH_OFF` does not do this. It takes back only what quiet mode on the printer has set.

### Klipper does not start

`hush night` puts everything back by itself when that happens. After an installation by hand:

1. In Fluidd open **Configuration**, then `printer.cfg`.
2. Take out the line `[include hush.cfg]`, and any other line with `hush` in it. If there is a `printer.cfg.before-hush`, it is the file as it was.
3. Save and restart.

**With the file for softer tool changes that works during a print** (`hush_dock_live.cfg`): delete it before every firmware update. The update removes the Python file that belongs to it, and Klipper does not start with one and without the other.

### The camera is dark

You chose to have the chamber light off while it is quiet. The camera then sees nothing, a timelapse stays black, and the printer cannot notice a failed print. The light does not come back with the end of a print, so that it does not wake you at three. `HUSH_OFF` switches it on, and `hush night --no-light-off --printer <address>` ends this for good.

## The noise meter

### The meter cannot use the microphone

> The browser did not allow the microphone. Allow it for this site in the browser settings, then try again.

The browser asked once and was told no, and it does not ask twice. On most phones, touch the symbol next to the address and allow the microphone there.

> The page must be opened over https in a current browser.

This happens when you open the page of `hush ui` on your phone. Browsers give the microphone only to a secure address: use [the meter on the website](https://u1-hush.cosmocodm2518.workers.dev/#/meter). It works without a connection after the first visit, and no sound leaves the phone.

> The microphone is in use by another app, or the system blocked it.

End the call or the recording, then try again.

### The meter shows no figure

The meter would rather say nothing than something wrong. The reason is under the result.

> The plan's pattern of quiet and normal blocks was not found in the sound.

Tap when the first layer starts, just after the straight line at the front of the plate. The meter then knows the times and does not have to find them. In simulated tests, one tap took the share of prints with a figure from 2 to 5 % to 97 % and more.

> Too few blocks were recorded for a figure.

Record from the start to the end of the print. It needs about 40 layers and 20 minutes.

> The browser kept automatic gain control on.

This phone turns itself up when it is quiet, which hides what you want to measure. Try another browser, then another phone.

> The microphone was overloaded during the print. Move the phone further from the printer and record again.

About a metre is right, and not on the same table.

### The meter says no clear difference

That is a result. The difference, if there is one, is smaller than the margin shown. [Please post it](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml): it counts as much as a large one.

### The phone stopped listening

A browser stops when the screen goes dark or you change to another app. Keep the page in front and the phone on its charger. A gap costs the blocks around it, not the whole recording.

## The command line and the slicer

### Windows or macOS blocks the program

The programs are not signed by a developer account, so both systems warn. First compare the download with `SHA256SUMS` from the [same release](https://github.com/cosmoh8sgrass/u1-hush/releases).

- **Windows** says it protected your PC. Choose **More info**, then **Run anyway**.
- **macOS** says it cannot check the program. In the terminal: `xattr -d com.apple.quarantine hush-darwin-arm64`, then `chmod +x hush-darwin-arm64`.
- **Neither** if you have Node 20 or newer: `node hush.mjs` is the same tool.

### The slicer shows an error code after an export

Hush refused the file, and on Windows the slicer does not show why. Hush kept the reason:

```
hush doctor
```

### The exported file is not quiet

- **Which button?** Snapmaker Orca runs a script only for **Export G-code file**. It does not for **Print** ([an owner has seen it](https://forum.snapmaker.com/t/45279)) nor, by its source, for a `.gcode.3mf`. `hush watch <folder>` catches those that land in a folder.
- **Does the line have `--in-place` in it?** Without it Hush writes a second file, which the slicer does not look at.
- **The hours count from the export**, because a script cannot know when you will press print. To print later, use night hours on the printer.

## Still stuck

[Open an issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new/choose) with the message and what you did. If the file is the problem, attach it if you may. A print can be loaded on [the check page](https://u1-hush.cosmocodm2518.workers.dev/#/proof), which looks at it move by move in your browser.
