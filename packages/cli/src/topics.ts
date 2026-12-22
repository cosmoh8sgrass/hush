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

Settings carry the names of the options: level, quiet-hours, printer, light-off, travel,
print-speed, accel, aux-fan, part-fan, cover-fan, add-at-most, protect-surface, keep-aux-fan,
keep-cover-fan. They hold for hush <file>; printer also for send and night.

  hush config quiet-hours 22:00-07:00
  hush config printer 192.168.1.50
  hush config light-off yes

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
};
