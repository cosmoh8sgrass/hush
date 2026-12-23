import { SITE_URL } from './site.js';

export const HELP = `hush: night mode for Snapmaker U1 prints. It lowers speed, acceleration,
Z acceleration, dock speed and fan speeds in the layers you choose.

Usage
  hush <file> [options]        write <name>_hush.gcode (or .gcode.3mf) next to the file
  hush *.gcode <folder> …      several at once: names, folders, wildcards, and a table at the end
  hush - < in.gcode > out.gcode
                               through a pipe; every message goes to the standard error
  hush watch <folder>          quiet every file your slicer exports there, until you stop it
  hush relay --printer <address>
                               a print host for OrcaSlicer: what it sends goes to the printer quiet
  hush undo <file>             give back the sliced file from a Hush file; folders and wildcards too
  hush compare <file> [<file>] two files side by side, or a file and its quiet copy
  hush plan <file>             when to start it: every hour of the next day, and the best start
  hush plan <file> <file> …    which one first, so that everything is done soonest and nobody
                               changes a plate at night
  hush check <file> [<sliced>] whether a quiet file is still your print, line by line
  hush info <file>             say what a file is and whether Hush processed it
  hush send <file> --printer <address>
                               upload a file to the printer; you start it on the touchscreen
  hush find                    look for the printer in your network, and keep its address
  hush printer files --printer <address>
  hush printer quiet <name> --printer <address>
                               the prints that are on the printer already, and a quiet copy of one
  hush night 22:00-07:00 --printer <address>
                               make the printer itself quiet every night (Klipper macros)
  hush nights --printer <address>
                               your nights so far: which prints ran in quiet hours, and how many
                               of them were quiet, as far as the printer knows
  hush on [level] [--until 07:00 | --for 1h] --printer <address>
  hush off [--until 22:00 | --for 30m] --printer <address>
  hush status --printer <address>
                               quiet mode of a running printer, once hush night put it there
                               An address can be a name: hush config printer.bedroom <address>
  hush reset --printer <address>
                               full speed again, after a quiet print that was cancelled
  hush ui [--port N]           open the Hush page from this computer
  hush slicer                  the post-processing line for your slicer; "hush slicer install" adds
                               the quiet presets to it, "hush slicer remove" takes them out
  hush doctor [<file> …]       look for what usually goes wrong, and say what to do; changes nothing
  hush config [<name> <value>] your defaults: level, quiet hours, printer, light, own limits;
                               "hush config save bedroom --level silent" keeps a set for --as bedroom
  hush explorer install        "Make quiet with Hush" in Explorer's right-click menu; "remove" ends it
  hush version [--check]       which Hush this is; --check asks GitHub whether there is a newer one
  hush completions <shell>     finish commands with the Tab key: powershell, bash, zsh or fish
  hush help <command>          more about one command

Options for hush <file>
  --level evening|night|silent   how far to slow down (default night)
  --travel, --print-speed <mm/s>, --accel <mm/s²>, --aux-fan, --part-fan, --cover-fan <%>
                                 your own number in place of the level's; "sliced" leaves it alone
  --avoid 120-180                speeds your printer is loud at: moves that would run between them
                                 run at the slower end. The meter's speed check finds them
  --quiet-hours 22:00-07:00      only these hours; several, with a level for each if you like:
                                 20:00-22:00=evening,22:00-07:00=silent; other hours on some days:
                                 "22:00-07:00 fri-sat 23:00-09:00"; "off" for the whole print
  --start <time>                 when the print starts: HH:MM or 2026-12-22T22:30 (default now)
  --wait-until <time>            you press start now (or at --start), the printer stands still and
                                 begins at this time by itself, for up to 24 hours
  --finish-by <time>             latest finish; limits are loosened just enough to make it
  --add-at-most 45m              the same for the time a print may gain: 45m, 1h30m
  --protect-surface              leave outer walls as sliced
  --no-protect-surface           slow outer walls too
                                 (default: protected only when some layers stay as sliced)
  --keep-aux-fan                 do not limit the auxiliary fan
  --keep-cover-fan               do not quiet the fan of the top cover
  --light-off                    chamber light off in the quiet layers (the camera then sees nothing)
  --ab                           A/B test print: normal and quiet blocks, with a link for the phone meter
  --ab-levels                    the same with all three levels in turn, to hear which one is enough
  --plate N                      work on one plate of a .gcode.3mf (default: all)
  -o, --output <path>            where to write the quiet file, or the folder for it
  --in-place                     change the file itself (for a slicer post-processing script)
  --force                        process a file that was not sliced for a Snapmaker U1, or breaks off
  --send <address>               upload the result to the printer afterwards
  --to-printer                   the same, to the printer in your settings
  --as <name>                    the settings you saved under this name, in place of the usual ones
  --no-settings                  leave your settings out of this run; --no-light-off,
                                 --no-keep-aux-fan and --no-keep-cover-fan leave out one of them
  --report plan.html             write the plan as a page to keep, send or print
  --json                         print the report as JSON
  --quiet                        print nothing unless something is wrong
  --wait                         keep the window open until you press Enter

Forms of hush night (the printer needs Advanced Mode on; prints need no processing)
  hush night 22:00-07:00 --printer <address> [--level evening|night|silent]
                               set the hours; the first time this restarts the printer's firmware
  hush night "19:00-22:00=evening,22:00-07:00=silent fri-sat 23:00-09:00" --printer <address>
                               a level for each part of the night, other hours on some days
  hush night 22:00-07:00 --travel 250 --accel 3000 --printer <address>
                               your own limits; --light-off also puts the chamber light out
  hush night --printer <address>          say what is set
  hush night off --printer <address>      no more night hours; the macros stay
  hush night remove --printer <address>   take Hush off the printer
  hush night 22:00-07:00 -o hush.cfg      write the macro file here instead

undo takes -o, --in-place, --json, --quiet. info and check take --json. send takes --plate, --json, --quiet.
night, on, off and status take --json, --quiet. ui takes --port (default 4874), --no-open, and --lan for the other computers and phones in your network.

Exit codes: 0 done, 1 bad input or file refused, 2 wrong command line.
Web app: ${SITE_URL}
`;
