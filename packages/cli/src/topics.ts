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
};
