import type { OptionSpec } from './args.js';
import { LEVEL_IDS } from './limits.js';

/**
 * Scripts that let a shell complete a Hush command line with the Tab key. Everything they offer
 * is written into them, so a press of the key starts nothing.
 */

export const SHELLS = ['powershell', 'bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

export interface Command {
  about: string;
  options: OptionSpec;
  /** Words that can follow the command, and the words that can follow those. */
  words?: Readonly<Record<string, readonly string[]>>;
  /** True when it works on files or folders. */
  files?: true;
}

export interface Commands {
  /** What can be offered after an option, by its name, from the owner's own settings. */
  own: Readonly<Record<string, readonly string[]>>;
  /** `hush <file>`, without a command word. */
  main: Command;
  commands: Readonly<Record<string, Command>>;
}

const OPTION_ABOUT: Readonly<Record<string, string>> = {
  as: 'the settings you saved under this name',
  level: 'how far to slow down: evening, night or silent',
  travel: 'highest travel speed, mm/s',
  'print-speed': 'highest print speed, mm/s',
  accel: 'highest acceleration, mm/s2',
  avoid: 'speeds your printer is loud at, like 120-180',
  'aux-fan': 'highest auxiliary fan speed, %',
  'part-fan': 'highest part fan speed, %',
  'cover-fan': 'highest top cover fan speed, %',
  'quiet-hours': 'only these hours, like 22:00-07:00',
  until: 'the time it ends, like 07:00',
  for: 'how long it lasts, like 1h30m',
  days: 'how many days to look back',
  'no-example': 'do not fetch a print to work out an example',
  start: 'when the print starts, like 22:30',
  'wait-until': 'press start now, the print begins then, like 07:15',
  'finish-by': 'latest finish, like 07:00',
  'add-at-most': 'the most time a print may gain, like 45m',
  'protect-surface': 'leave outer walls as sliced',
  'no-protect-surface': 'slow outer walls too',
  'keep-aux-fan': 'do not limit the auxiliary fan',
  'no-keep-aux-fan': 'limit it, whatever your settings say',
  'keep-cover-fan': 'do not quiet the fan of the top cover',
  'no-keep-cover-fan': 'quiet it, whatever your settings say',
  'light-off': 'chamber light off in quiet layers',
  'no-light-off': 'leave the light alone, whatever your settings say',
  'no-settings': 'leave your settings out of this run',
  force: 'go ahead with a file that would be refused',
  ab: 'A/B test print: normal and quiet blocks',
  'ab-levels': 'A/B test print with all three levels in turn',
  plate: 'work on one plate of a .gcode.3mf',
  output: 'where to write',
  'in-place': 'change the file itself',
  send: 'upload the result to this address',
  'to-printer': 'upload the result to the printer in your settings',
  report: 'write the plan as a page',
  json: 'print JSON, for programs',
  quiet: 'print nothing unless something is wrong',
  printer: "the printer's address or its name in your settings",
  network: 'the network to look in, like 192.168.20.0/24',
  save: 'keep what is found in your settings',
  port: 'port to listen on',
  lan: 'let other computers in your network use it',
  'no-start': 'never start a print',
  speeds: 'speeds to compare the time above',
  folder: 'data folder of a portable slicer',
  'no-printer': 'leave the printer out',
  'no-open': 'do not open the browser',
  all: 'files already in the folder too',
  between: 'time to change the plate between two prints, like 15m',
  calendar: 'where to write the prints for your calendar, like prints.ics',
  make: 'write the quiet files, each for its own start',
  yes: 'do not ask first',
  install: 'put the preset into the slicer',
  check: 'ask GitHub whether there is a newer one',
  help: 'how to use it',
  wait: 'keep the window open until you press Enter',
  version: 'which Hush this is',
};

const CHOICES: Readonly<Record<string, readonly string[]>> = { level: LEVEL_IDS };
/** Options that take a file or a folder. */
const PATHS = ['output', 'report', 'folder', 'calendar'];

interface Option {
  long: string;
  short: string | undefined;
  about: string;
  value: boolean;
}

export function optionsOf({ options }: Command, extra: readonly string[] = []): Option[] {
  const shorts = Object.entries(options.short ?? {});
  return [...options.values, ...options.flags, ...extra, 'help', 'wait'].map((name) => {
    const about = OPTION_ABOUT[name];
    if (about === undefined) throw new Error(`The option --${name} has no text for the completions.`);
    return { long: `--${name}`, short: shorts.find(([, long]) => long === name)?.[0], about, value: options.values.includes(name) };
  });
}

/** Every option that takes a value, sorted by what can be offered for it. */
function values({ main, commands, own }: Commands): { choices: [string, readonly string[]][]; paths: string[]; open: string[] } {
  const all = [main, ...Object.values(commands)].flatMap((command) => optionsOf(command)).filter(({ value }) => value);
  const choices = { ...CHOICES, ...own };
  const typed = (pick: (name: string) => boolean): string[] => [
    ...new Set(all.filter(({ long }) => pick(long.slice(2))).flatMap(({ long, short }) => (short === undefined ? [long] : [long, `-${short}`]))),
  ];
  return {
    choices: Object.entries(choices).filter(([, words]) => words.length > 0).map(([name, words]) => [`--${name}`, words]),
    paths: typed((name) => PATHS.includes(name)),
    open: typed((name) => !PATHS.includes(name) && (choices[name] ?? []).length === 0),
  };
}

const HEAD = (shell: Shell): string => `# Completions of hush for ${shell}, written by "hush completions ${shell}".`;
const single = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** Pairs of "the words so far" and what can come next, for the commands that have words of their own. */
function followUps(commands: Commands['commands']): [string, readonly string[]][] {
  return Object.entries(commands).flatMap(([name, { words = {} }]): [string, readonly string[]][] => {
    const first = Object.keys(words);
    return first.length === 0 ? [] : [[name, first], ...Object.entries(words).flatMap(([word, next]): [string, readonly string[]][] => (next.length === 0 ? [] : [[`${name} ${word}`, next]]))];
  });
}

function bash(names: readonly string[], all: Commands): string {
  const { choices, paths, open } = values(all);
  const longs = (command: Command, extra?: readonly string[]): string => optionsOf(command, extra).map(({ long }) => long).join(' ');
  // The bash of macOS is 3.2: no associative arrays, and compopt is missing there.
  return `${HEAD('bash')}
_hush() {
  local IFS=$' \\t\\n' cur="\${COMP_WORDS[COMP_CWORD]}" at=$COMP_CWORD offer='' command=''
  # Bash splits --level=night at the sign.
  if [ "$cur" = '=' ]; then cur=''; elif [ "\${COMP_WORDS[at-1]}" = '=' ]; then at=$((at - 1)); fi
  local prev="\${COMP_WORDS[at-1]}"
  [ "$COMP_CWORD" -gt 1 ] && command="\${COMP_WORDS[1]}"
  COMPREPLY=()
  case "$prev" in
${choices.map(([name, words]) => `    ${name}) COMPREPLY=($(compgen -W ${single(words.join(' '))} -- "$cur")); return ;;`).join('\n')}
    ${paths.join('|')}) return ;;
    ${open.join('|')}) compopt +o default 2>/dev/null; return ;;
  esac
  case "$cur" in
    -*)
      case "$command" in
${Object.entries(all.commands)
  .map(([name, command]) => `        ${name}) offer=${single(longs(command))} ;;`)
  .join('\n')}
        '') offer=${single(longs(all.main, ['version']))} ;;
        *) offer=${single(longs(all.main))} ;;
      esac ;;
    *)
      case "\${COMP_WORDS[*]:1:COMP_CWORD-1}" in
        '') offer=${single(Object.keys(all.commands).join(' '))} ;;
${followUps(all.commands)
  .map(([before, next]) => `        ${single(before)}) offer=${single(next.join(' '))} ;;`)
  .join('\n')}
      esac ;;
  esac
  # With nothing to offer, bash completes the name of a file.
  COMPREPLY=($(compgen -W "$offer" -- "$cur"))
}
complete -o default -F _hush ${names.flatMap((name) => [name, `${name}.exe`]).map(single).join(' ')}
`;
}

function zsh(names: readonly string[], all: Commands): string {
  const { choices, paths, open } = values(all);
  const described = (pairs: readonly (readonly [string, string])[]): string => pairs.map(([word, about]) => single(`${word.replaceAll(':', '\\:')}:${about}`)).join(' ');
  const options = (command: Command, extra?: readonly string[]): string => described(optionsOf(command, extra).map(({ long, about }) => [long, about]));
  return `#compdef ${names.join(' ')}
${HEAD('zsh')}
_hush() {
  local cur="\${words[CURRENT]}" prev="\${words[CURRENT-1]}" command=''
  local -a offer
  (( CURRENT > 2 )) && command="\${words[2]}"
  if [[ "$cur" == --*=* ]]; then prev="\${cur%%=*}"; compset -P '*='; fi
  case "$prev" in
${choices.map(([name, words]) => `    ${name}) compadd -- ${words.join(' ')}; return ;;`).join('\n')}
    ${paths.join('|')}) _files; return ;;
    ${open.join('|')}) _message 'a value'; return ;;
  esac
  if [[ "$cur" == -* ]]; then
    case "$command" in
${Object.entries(all.commands)
  .map(([name, command]) => `      ${name}) offer=(${options(command)}) ;;`)
  .join('\n')}
      '') offer=(${options(all.main, ['version'])}) ;;
      *) offer=(${options(all.main)}) ;;
    esac
    _describe -o 'option' offer
    return
  fi
  case "\${(j: :)words[2,CURRENT-1]}" in
    '') offer=(${described(Object.entries(all.commands).map(([name, { about }]) => [name, about]))}); _describe 'command' offer; _files ;;
${followUps(all.commands)
  .map(([before, next]) => `    ${single(before)}) compadd -- ${next.join(' ')} ;;`)
  .join('\n')}
    *) _files ;;
  esac
}
# Read as a function file of its own, or by a line in .zshrc.
if [[ "\${funcstack[1]}" == _hush ]]; then _hush "$@"; else compdef _hush ${names.map(single).join(' ')}; fi
`;
}

function fish(names: readonly string[], all: Commands): string {
  const lines: string[] = [];
  const text = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  const add = (when: string, rest: string): void => void names.forEach((name) => lines.push(`complete -c ${text(name)} -n ${text(when)} ${rest}`));
  const options = (when: string, command: Command, extra?: readonly string[]): void => {
    for (const { long, short, about, value } of optionsOf(command, extra)) {
      const name = long.slice(2);
      const words = CHOICES[name] ?? all.own[name] ?? [];
      const takes = !value ? '' : PATHS.includes(name) ? ' -r -F' : ` -x${words.length > 0 ? ` -a ${text(words.join(' '))}` : ''}`;
      add(when, `${short === undefined ? '' : `-s ${short} `}-l ${name}${takes} -d ${text(about)}`);
    }
  };
  for (const [name, { about }] of Object.entries(all.commands)) add('__hush_at', `-a ${name} -d ${text(about)}`);
  options('__hush_in', all.main);
  add('__hush_at', `-l version -d ${text(OPTION_ABOUT['version'] as string)}`);
  for (const [name, command] of Object.entries(all.commands)) {
    if (!command.files) add(`__hush_in ${name}`, '-f');
    options(`__hush_in ${name}`, command);
  }
  for (const [before, next] of followUps(all.commands)) add(`__hush_at ${before}`, `-a ${text(next.join(' '))}`);
  return `${HEAD('fish')}
# True when exactly these words stand between hush and the cursor.
function __hush_at
  set -l words (commandline -opc)
  test "$words[2..-1]" = "$argv"
end
# True when the command word is this one; with nothing after it, when there is none.
function __hush_in
  set -l words (commandline -opc)
  if test (count $argv) -gt 0
    test (count $words) -gt 1; and test "$words[2]" = "$argv[1]"
  else
    not contains -- "$words[2]" ${Object.keys(all.commands).join(' ')}
  end
end
${lines.join('\n')}
`;
}

function powershell(names: readonly string[], all: Commands): string {
  const text = (value: string): string => `'${value.replaceAll("'", "''")}'`;
  const list = (words: readonly string[]): string => `@(${words.map(text).join(', ')})`;
  const { choices, paths, open } = values(all);
  const longs = (command: Command, extra?: readonly string[]): string => list(optionsOf(command, extra).map(({ long }) => long));
  const abouts = new Map([
    ...Object.entries(all.commands).map(([name, { about }]): [string, string] => [name, about]),
    ...[all.main, ...Object.values(all.commands)].flatMap((command) => optionsOf(command, ['version'])).map(({ long, about }): [string, string] => [long, about]),
  ]);
  return `${HEAD('powershell')}
Register-ArgumentCompleter -Native -CommandName ${names.flatMap((name) => [name, `${name}.exe`]).map(text).join(', ')} -ScriptBlock {
  param($word, $line, $cursor)
  $options = @{
${Object.entries(all.commands)
  .map(([name, command]) => `    ${text(name)} = ${longs(command)}`)
  .join('\n')}
  }
  $next = @{
    '' = ${list(Object.keys(all.commands))}
${followUps(all.commands)
  .map(([before, next]) => `    ${text(before)} = ${list(next)}`)
  .join('\n')}
  }
  $values = @{
${choices.map(([name, words]) => `    ${text(name)} = ${list(words)}`).join('\n')}
  }
  $about = @{
${[...abouts].map(([name, about]) => `    ${text(name)} = ${text(about)}`).join('\n')}
  }
  $before = @($line.CommandElements | Select-Object -Skip 1 | Where-Object { $_.Extent.EndOffset -lt $cursor } | ForEach-Object { $_.Extent.Text })
  $command = if ($before.Count -gt 0) { $before[0] } else { '' }
  $last = if ($before.Count -gt 0) { $before[-1] } else { '' }
  $typed = "$word"
  $front = ''
  if ($typed -match '^(--[\\w-]+)=(.*)$') { $last = $Matches[1]; $front = $Matches[1] + '='; $typed = $Matches[2] }
  # With nothing to offer, PowerShell completes the name of a file.
  $offer = if ($values.ContainsKey($last)) { $values[$last] }
    elseif (${list([...paths, ...open])} -ccontains $last) { @() }
    elseif ($typed.StartsWith('-')) {
      if ($command -eq '') { ${longs(all.main, ['version'])} }
      elseif ($options.ContainsKey($command)) { $options[$command] }
      else { ${longs(all.main)} }
    }
    else { $next[($before -join ' ')] }
  $offer | Where-Object { $_ -and $_.StartsWith($typed) } | ForEach-Object {
    $tip = if ($about.ContainsKey($_)) { $about[$_] } else { $_ }
    [System.Management.Automation.CompletionResult]::new($front + $_, $_, 'ParameterValue', $tip)
  }
}
`;
}

/** The script for one shell. `names` are the names the program is started by. */
export function scriptFor(shell: Shell, names: readonly string[], all: Commands): string {
  return { powershell, bash, zsh, fish }[shell](names, all);
}
