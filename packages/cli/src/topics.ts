/**
 * Help for one command: `hush config --help` or `hush help config`. The options of the main
 * command and the list of commands are in help.ts.
 */
export const TOPICS: Readonly<Record<string, string>> = {
  config: `hush config: your defaults, so they need not be typed every time

  hush config                       every setting, its value and where the value comes from
  hush config <name> <value>        set one, for example: hush config level silent
  hush config <name>                show one and what it can be
  hush config <name> default        put one back to what Hush does by itself
  hush config clear                 forget them all
  hush config printer.bedroom 192.168.1.50      one of several printers, by a name

Settings carry the names of the options: level, quiet-hours, printer, light-off, travel,
print-speed, accel, aux-fan, part-fan, cover-fan, avoid, add-at-most, protect-surface,
keep-aux-fan, keep-cover-fan. They hold for hush <file> and hush printer quiet;
printer for every command that talks to one.

  hush config quiet-hours 22:00-07:00
  hush config printer 192.168.1.50
  hush config light-off yes

With more than one printer, give each a name. The name then goes wherever an address does, for
example --printer bedroom or --send bedroom. hush status shows them all. hush config printer bedroom
makes one the usual printer; without a usual one, Hush asks you to say which.

Different rooms need different quiet. Save a set of options under a name and use it for one run:

  hush config save bedroom --level silent --quiet-hours 22:00-07:00
  hush lamp.gcode --as bedroom
  hush config remove bedroom

save keeps your settings with what you type changed; with --no-settings, only what you type. --as
puts a set in place of your settings, and works for watch, relay, plan and printer quiet too.

What you type wins. For one run: --quiet-hours off quiets the whole print, --no-light-off (and
--no-keep-aux-fan, --no-keep-cover-fan) turns a yes off, and --no-settings leaves all of them out.
Own limits belong to the level they were set with: with --level typed, they are left out.

The report says which values came from the settings. The file is plain text, so Hush refuses to
keep a login in it. Its place is on the last lines of "hush config"; HUSH_CONFIG names another.
`,
  watch: `hush watch <folder>: quiet every sliced file that lands in a folder, until you press Ctrl+C

  hush watch prints                          each new file gets its quiet copy (_hush) next to it
  hush watch prints -o prints/quiet          the copies go into another folder
  hush watch prints --in-place               the file itself is changed; hush undo puts it back
  hush watch prints --to-printer             and the result is uploaded to the printer in your settings
  hush watch prints --all                    files already there too, when they have no quiet copy yet

Point it at the folder your slicer exports to. It takes the options of hush <file> that say how to
quiet (--level, --quiet-hours, --finish-by, own limits, --light-off …) and your settings. Times
without a date (--start 22:30) mean the next one after the file came.

A file is taken when it has not changed for two seconds, and again when you export it again. Hush
never works on its own copies. A file it cannot use is named with the reason, and it goes on. Only
the folder itself is watched, not the folders in it. --json prints one line of JSON per file.
Starting the print stays with you, on the touchscreen.
`,
  plan: `hush plan <file>: when to start a print

  hush plan box.gcode --quiet-hours 22:00-07:00     or your quiet hours from hush config
  hush plan box.gcode --finish-by 07:30             and the latest start that still makes it
  hush plan box.gcode --start 18:00                 the day from 18:00 on, not from now

A table of starts, one for every hour of the next day: when the print is done, how long it takes,
how much longer than as sliced, and how much of it is quiet. Below it is the best start: the one
that is done first with the printer's start routine outside your quiet hours. Heating, homing and
calibration are the printer's own, and Hush cannot make them quiet. The layers are never a problem:
each one that touches the quiet hours gets its level. With --finish-by, later starts that miss it
are left out of the table.

With several files (names, a folder, wildcards; up to 12 prints) it says which one to print first:

  hush plan *.gcode --quiet-hours 22:00-07:00       the order in which everything is done soonest
  hush plan *.gcode --make                          and the quiet files, each for its own start
  hush plan *.gcode --calendar prints.ics           and a calendar file that calls you at every
                                                    plate change

Nobody changes a plate in the quiet hours, so a print that ends in them stands on the plate until
morning. That is why a long one belongs into the night. --between 15m is the time you take to
change the plate; 15 minutes unless you say so.

It takes the options of hush <file> that say how to quiet, and your settings. Without --make and
--calendar it writes nothing. --plate N picks the plate of a .gcode.3mf with several. --json prints exact numbers.
`,
  completions: `hush completions <shell>: finish Hush commands with the Tab key

Put one line into the file your shell reads when it starts, then open a new window.

  PowerShell   notepad $PROFILE
               hush completions powershell | Out-String | Invoke-Expression
  bash         ~/.bashrc
               eval "$(hush completions bash)"
  zsh          ~/.zshrc, below the line with compinit
               eval "$(hush completions zsh)"
  fish         ~/.config/fish/config.fish
               hush completions fish | source

The Tab key then finishes commands, options, levels and the names of your settings. The shell must
find Hush by its name, so its folder has to be in PATH. A release file that still has its long name
is completed under that name too, and the line above needs that name.
Windows PowerShell offers options from the first letter on: hush --l, not hush --.
`,
  compare: `hush compare: two prints side by side

  hush compare box.gcode box_hush.gcode
  hush compare box_hush.gcode               a file from Hush, next to the sliced file it was made from
  hush compare box.gcode                    a sliced file, next to its quiet copy in the same folder
  hush compare a.gcode b.gcode --speeds "150,250"

Shows time, top speeds, accelerations, tool changes, jolts, and the time in motion
above given speeds (100, 200 and 300 mm/s when --speeds is left out). PowerShell needs the quotes.

A jolt is a start or stop that changes the speed by more than 100 mm/s at more than 5,000 mm/s². The
numbers come from a model of the firmware's motion planner. They say how the machine moves, not how
loud it is.

--plate N picks the plate of a .gcode.3mf with several. --json prints exact numbers.
`,
  doctor: `hush doctor: what usually goes wrong, looked at in one go

  hush doctor
  hush doctor box.gcode                     and this file: for the U1? complete? quiet already?
  hush doctor --printer 192.168.1.50        a printer other than the one in your settings
  hush doctor --folder <folder>             the data folder of a portable slicer

It looks at your settings, the slicer and the scripts in your process presets, the Hush presets in
it, the last export Hush refused, and the printer: whether it answers and is ready, Advanced Mode,
the version of the macros, the night hours and the clock. For each it says ok, note or wrong, and
what to do. It only reads.

The script line is looked for in your saved process presets. One that is only in a project file is
not found. --no-printer leaves the printer out. --json is for programs.
Exit code 0 when nothing is wrong, 1 when something is.
`,
  slicer: `hush slicer: Hush in Snapmaker Orca or OrcaSlicer

  hush slicer                               the post-processing line for this computer, ready to paste
  hush slicer --level silent --light-off    the same with your options in it
  hush slicer install                       put the quiet presets into the slicer, after asking
  hush slicer install --level night         only those of one level
  hush slicer remove                        take them out again
  hush slicer preset <file>                 your own profile, from a print you sliced, as a preset with the
                                            settings that jolt less; --level night adds that level's limits;
                                            --install puts it into the slicer

The presets are quiet twins of the slicer's own process presets for the U1. install and remove first
copy all your process presets to a folder of Hush's and say where. Your own presets stay as they are.
Close the slicer and open it again to see the change.

--folder <folder> names the data folder of a portable copy; in the slicer, Help, Show Configuration
Folder opens it. --yes answers the question, for use in a script. OrcaSlicer works the same: its U1
presets have other names, and Hush has a set of twins for those too.
`,
  find: `hush find: look for the printer in your network

  hush find                                 look, and ask whether to keep its address
  hush find --save                          keep it without asking
  hush find --network 192.168.20.0/24       look in another network, for example the one for gadgets

It knocks at port 7125 of the 254 addresses around this computer's own, which takes about 3 seconds,
and asks each one that opens what it is. A Snapmaker U1 says so itself; other printers with Klipper
are listed as such. Only private addresses are looked at, only when you ask, and nothing leaves your
network.

With --save the address goes into your settings (hush config printer), so no command needs it any
more. When the router has given the printer another address, hush find puts the new one in place of
the old one. Several U1s each get a name, the one from the touchscreen when it has one.
--json is for programs. Exit code 0 when a U1 was found, 1 when none was.
`,
  reset: `hush reset: the printer's own limits again

  hush reset                                on the printer in your settings
  hush reset --printer bedroom

A printer keeps the last limits it was given. When you cancel a quiet print, nothing sets them back,
and the next print starts slower than it was sliced: safe, but not what you asked for. hush status
and hush doctor say so when they see it. reset puts back the top speed, the acceleration, the corner
speed and both limits of the bed, with the values of the printer's own configuration, as a restart
of the printer would. It refuses while the printer prints or runs a routine of its own.

A quiet print that ends by itself puts its limits back, and so do the macros of hush night.
`,
  nights: `hush nights: your nights so far, out of the printer's own record

  hush nights --printer 192.168.1.50            the last 30 days, in the printer's night hours
  hush nights --quiet-hours 22:00-07:00         other hours; without them those of the printer count,
                                                and then the ones in your settings
  hush nights --days 90 --all                   further back, and every print in the list
  hush nights --no-example                      do not fetch a print to work out what quiet costs
  hush nights --json                            for programs

It says how many prints ran in quiet hours and for how long, and what is known about each:
  a file from Hush        the file is still on the printer as it was printed, and Hush made it
  night hours were set    it started after the printer's night hours were last changed
  perhaps: its name       it is called ..._hush.gcode, but the file is gone or was replaced
  nothing says so         as far as the printer knows it ran at full speed
The printer does not record whether quiet mode was on. A print you switched by hand is not told
apart, nor a night on which you switched it off. It only reads, and changes nothing.
`,
  printer: `hush printer: the prints that are on the printer already

  hush printer files                        the newest 20: time, when they came, which are quiet
  hush printer files --all                  every one
  hush printer quiet lamp.gcode             put a quiet copy, lamp_hush.gcode, next to it
  hush printer quiet lamp                   a part of the name will do when only one print has it

For a print you sent there before you thought of the night. quiet fetches the file from the printer,
makes it quiet on this computer with the options of hush <file> and your settings, and uploads the
copy. The sliced file stays as it is, and no print is started: start the copy on the touchscreen.

--printer <address> names the printer, or set it once: hush config printer 192.168.1.50. A copy of a
file on a USB stick goes into the printer. --json prints exact numbers.
`,
  explorer: `hush explorer: Hush in the right-click menu of Windows

  hush explorer install                     add "Make quiet with Hush" for .gcode and .gcode.3mf
  hush explorer remove                      take it out again

The entry does what hush <file> does, with your settings: the quiet copy (_hush) appears next to the
file, and the window stays open until you press Enter. On Windows 11 it is under "Show more options".
Several marked files each get a window; for many files, use hush <folder>.

It is added for your Windows account only and needs no administrator. It starts the Hush you typed
this with, from where it is now, so run install again when you move that file.

Without any entry, you can also drop print files on the program itself: hush-windows-x64.exe.
`,
  version: `hush version: which Hush this is

  hush version
  hush version --check                      ask GitHub whether there is a newer one

Hush never looks for a new version by itself. --check is the only thing in it that asks the internet
something: api.github.com, for the name of the newest release. Nothing about you, your prints or your
printer is sent; like every web server, GitHub sees your internet address.
`,
  relay: `hush relay: a print host on this computer that makes every print quiet on its way to the printer

  hush relay --printer 192.168.1.50     or set the printer once: hush config printer 192.168.1.50
  hush relay --port 4880                when 4875 is taken
  hush relay --lan                      a slicer on another computer in your network may use it too
  hush relay --no-start                 never start a print, even when the slicer asks

For OrcaSlicer (the one that is not Snapmaker's). Open the printer's connection settings there and
set Host Type to "Octo/Klipper" and Hostname to http://127.0.0.1:4875, with no API key. Then use
Print or Send as usual. The Moonraker host type works too.

The Device tab of OrcaSlicer then shows the relay's page: what the printer does, buttons for quiet
mode, and the files that were passed on. The same page is at http://127.0.0.1:4875 in a browser. To
keep Fluidd there, put the printer's own address in "Device UI" in the same settings.

Snapmaker Orca sends U1 prints through its own window and never to such an address. There, use
hush watch, or the post-processing script.

It takes the options of hush <file> that say how to quiet, and your settings. A print starts only
when the slicer asked for it and the printer allows it, just as without Hush. A print started over
the network does not get the U1's automatic filament-to-toolhead mapping. A file Hush cannot use is
not passed on, and the slicer shows the reason.

Only this computer can reach the relay, unless you add --lan. Other web pages are always turned away.
`,
};
