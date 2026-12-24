# Changes

What is new for you as an owner. Nothing in any version has run on a real U1 yet; each was tested against Snapmaker's firmware on a PC: 2.2.0, and from 0.4.0 on also 2.1.0, 2.0.0 and 1.6.0.

## The website since 0.4.0

- A shorter address: [tryhush.pages.dev](https://tryhush.pages.dev). Links to the old one bring you to the same page there. The source moved as well, to [github.com/cosmoh8sgrass/hush](https://github.com/cosmoh8sgrass/hush).
- The download button saves plain `.gcode`, the only kind the printer lists, also when you opened a `.gcode.3mf`. The whole package is one more click away.
- With several colours the page also says how late the print could be if your nozzles heat faster than Hush assumes. Slower moves hide in the wait for a hot nozzle.
- What was checked is said more exactly: no move is over a limit *that a print file can set*. The dock's acceleration and each toolhead's first purge are set in the printer.

## 0.4.0, 24 December 2026

**Replace 0.2.0**

- Its stand-alone programs read two files, `bunfig.toml` and `.env`, in the folder they are started in, and ran a script that the first one names. Next to a downloaded print, such a file could have run a stranger's code. 0.4.0 reads neither. The website was never affected.
- Text from a file or a printer can no longer give orders to your terminal, and a file name that would run something is left out of the commands to copy.
- A broken or hostile 3MF file cannot hang Hush or fill the memory.

**The quiet file**

- The top cover's fan is quieted too. The printer still turns it up when the chamber gets warm.
- Each window of quiet hours can have a level of its own, and some days hours of their own.
- Limits of your own for speed, acceleration and fans.
- Give a time the print must be done by, or how much longer it may take. Hush loosens the limits just enough.
- The chamber light can go off for the quiet part.
- **Press start tonight, it begins in the morning.** The printer stands still with its heaters off until the time you give, so its loud start routine is out of the night too.
- Speeds to avoid: name the speeds your printer is loud at, and a move that would run at one of them runs slower instead. The speed check of the noise meter finds them.
- Pauses in a print are named with their layer and time, and Hush warns when one falls into your quiet hours.
- Every quiet file is held line by line against the sliced one, by a checker that shares no code with the part that writes it.
- Every level says how many jolts it leaves, and the page shows what makes them. Two settings in the slicer leave fewer from the start, and Hush can write them into a preset for you.
- A print that breaks off before its end is refused. The lines that switch the heaters off are the last ones.
- Snapmaker's firmware also takes files made with every option at once: limits of your own, speeds to avoid, two windows with a level each, protected walls and a time budget. No move breaks a limit.
- 20,000 made-up files were tried on the engine. They found two faults, both fixed: a file that states no acceleration kept the printer's own at night, and a chamber light switched on late stayed off after the quiet hours.

**The website**

- Several files at once, and a folder that is watched for new exports.
- **Which print first:** for several files, the order in which everything is done soonest with nobody at the printer in the quiet hours, on a clock, and each file made for its own start.
- Your settings are remembered, and can be passed on as a link or a command.
- The print drawn from its file, every changed line next to the sliced one, and the cheapest hours to start.
- Follow a print on your phone: when it goes quiet, and when it is done.
- [Check Hush yourself](https://tryhush.pages.dev/#/proof) in the browser, on a sample or your own file.
- [Other ways to print quietly](https://tryhush.pages.dev/#/compare), side by side, with the cases where Hush is not the best one.
- **[Compare two files](https://tryhush.pages.dev/#/two-files):** one model sliced two ways, or two models. One sentence says which is the calmer print and what it costs, with the jolts and what makes them, the time at high speed, the hops of the bed, the tool changes, the filament and the slicer settings that differ under it. `hush compare` says the same sentence.
- **Save as video:** any layer of your print as sliced and with Hush, side by side in about 13 seconds, to post or to send. With the motors' tones if you have them on, and a line in the picture that says it is calculated and not a recording.
- Three questions that end in the way that fits you.
- The start page, the page that quiets a file, the one that follows a print and the test prints in German and Chinese, down to the warnings and the times. The switch in the header keeps your file and your settings.
- Every page works by keyboard, at four times the size, and in your own colours or with more contrast if your system asks for them.

**The command line**

- New: `hush watch` (a folder), `hush relay` (a print host for OrcaSlicer), `hush plan` (when to start, and which of several prints first), `hush compare` (two prints side by side), `hush slicer` (presets and the script line), `hush check` (is it still my print?), `hush doctor` (what is wrong and what to do), `hush config` (your defaults), `hush explorer install` (the right-click menu of Windows), `hush completions`, `hush version --check`.
- Many files, folders and wildcards in one go, and pipes.
- `--wait-until`, and `hush plan` looks for a start that keeps the pauses of a print out of the night.
- **How many tool changes land in the night.** `hush plan` says it for every start of a print with several colours, and names the start that leaves most of them to the day.
- **An evening of prints in your calendar.** `hush plan *.gcode --calendar prints.ics`, or a button on the website, calls you at every plate change, says what to take off and what to start, and lets you sleep: what is done in the night is told in the morning.
- `--report` writes the plan as a page to read or print.

**At home**

- **One line installs it** on Windows, macOS and Linux, with the download checked before it is put in place.
- `hush find`, or "Find my printer" on the page of `hush ui`, looks for the printer in your network. Several printers each get a name.
- **A print that is on the printer already** gets a quiet copy next to it: pick it from the printer's own list.
- `hush ui --lan` opens the page to your phone and to everybody at home, and there is a Docker image for a home server or NAS.
- Settings with a name, for more than one room: `--as bedroom`.
- `hush nights`: how many of your prints ran in the quiet hours, and which of them were quiet for sure.
- With `hush relay`, the Device tab of OrcaSlicer shows the printer and the switch for quiet mode.
- QR codes and links for a phone lead to an address the phone can open, also when the page runs on your own computer.

**On the printer**

- `hush reset`, or a button, gives the printer its full speed again after a quiet print was cancelled. Before, only a restart did.
- Several spans of night hours, a level for each, and other hours on some days.
- `hush on`, `hush off` and `hush status` for a print that is running, `--until` a time, and the same as buttons in `hush ui`.
- **Quiet for the next hour**, for a call, a film or a nap: one button in `hush ui` or in OrcaSlicer's Device tab, or `hush on --for 1h30m`. After that the print goes on at full speed by itself, or as the night hours say.
- Quiet mode from a phone or Home Assistant: [recipes](docs/SMART-HOME.md).
- It says whether Snapmaker's Motor Vibration Compensation is calibrated.
- A printer that is busy is not restarted, not even for new night hours.
- What you edited in `hush.cfg` yourself stays when Hush writes the file again, and the old file is kept next to it.

**The slicer**

- **The bed can stay still.** One setting takes away 78 to 100 % of its hops. Hush reads your file and says when it is worth changing, and [the guide](docs/SLICE-QUIETER.md) says what it costs.
- Quiet presets for OrcaSlicer: a twin of each of its 37 U1 presets, at three levels.

**The noise meter**

- A speed check: the empty printer drives 14 speeds in about four minutes, and the meter says which ones are loud on yours.
- **Did the mat help?** Run the speed check before and after you put a mat, a paver or other feet under the printer. The meter says how many dB it changed, over all and at each speed.
- A quick test of seven minutes during any print, switched by hand. On a laptop next to the printer, `hush ui` does the switching.
- A night log: the phone by your bed shows in the morning when it was loud, and which layer was printing.
- **Which level is enough?** One test print tries Evening, Night and Silent in turn, and the meter says which one is enough for you.
- Post your result and the project answers within a minute: what the code says, and how it compares with what others measured. All results are in one public table.
- It checks whether the phone is in the right place and hears right, and counts a moved phone against its blocks only.
- What kind of sound is left: steady, movement or knocks, and how many knocks a minute.
- Earlier measurements side by side, the data as a file, and a picture to share.

**Documents**

- [Help](docs/HELP.md) by what you see, a [guide](docs/GUIDE.md), and the README in [German](README.de.md) and [Chinese](README.zh-CN.md).

## 0.3.0, 22 December 2026

A version number in the source. It had no download of its own; all of it is in 0.4.0.

- **Night hours on the printer.** Give the hours once, with `hush night` or on the page of `hush ui`, and every print in them runs quiet, whatever file it is. If Klipper refuses the change, every file is put back.
- **Quiet presets for Snapmaker Orca**: a twin of each of the 18 U1 presets, at three levels.
- The page answers while you drag the hours. Every level is on one clock, and there is no button to press.
- The site works without a connection after the first visit.
- A new look: a night landscape drawn from the planned speeds of a real print.
- A damaged 3MF file says so in plain words.

## 0.2.0, 22 December 2026

- **See and hear it first.** The same moves as sliced and quiet, side by side in real time, for the samples and any layer of your own print. The sound is worked out from the planned motor steps; it is not a recording.
- **A ready-made test print**: 8 g of PLA, 28 minutes, with the meter's plan next to it.
- **One tap** when the first layer starts tells the noise meter when each block printed. Before, it had to find the pattern in the sound, and on simulated recordings it gave an answer in 0 to 5 % of prints. With the tap it is 97 % or more.
- "No clear difference" is now an answer the meter can give.

## 0.1.1, 21 December 2026

- **Fixed:** Silent slowed the firmware's own nozzle wipe, because it held the dock's speed at 150 mm/s. It is 170 now, and limits of your own cannot go below it.
- Optional file for softer tool changes, for owners with Advanced Mode: half the acceleration at the dock.
- [Why slower is quieter](docs/WHY-QUIETER.md), from the U1's own configuration.

## 0.1.0, 21 December 2026

The first version.

- Quiet a sliced `.gcode` or `.gcode.3mf` on the website or with the `hush` command: Evening, Night or Silent, for the whole print or for your quiet hours.
- The time it costs, from a port of the firmware's own motion planner.
- `hush undo` gives the sliced file back byte for byte.
- A noise meter for the phone, and an A/B test mode for it.
- Macros for the printer that quiet a running print by hand.
