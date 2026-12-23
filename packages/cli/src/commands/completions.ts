import { basename } from 'node:path';
import { NIGHT_LEVELS } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { SHELLS, scriptFor } from '../completions.js';
import type { Command } from '../completions.js';
import { EXIT, UsageError } from '../errors.js';
import { namedPrinters } from '../printers.js';
import { selfCommand } from '../self.js';
import { PRINTER_PREFIX, SETTINGS, readSettings } from '../settings.js';
import type { Settings } from '../settings.js';
import { setNames } from '../sets.js';
import { SPEC as CHECK } from './check.js';
import { SPEC as COMPARE } from './compare.js';
import { SPEC as CONFIG } from './config.js';
import { SPEC as DOCTOR } from './doctor.js';
import { SPEC as EXPLORER } from './explorer.js';
import { SPEC as FIND } from './find.js';
import { SPEC as INFO } from './info.js';
import { RESET_SPEC as RESET, SPEC as LIVE } from './live.js';
import { ONLY_IN_FILES, SPEC as NIGHT } from './night.js';
import { SPEC as NIGHTS } from './nights.js';
import { SPEC as PLAN } from './plan.js';
import { SPEC as PRINTER } from './printer.js';
import { SPEC as QUIET } from './quiet.js';
import { SPEC as RELAY } from './relay.js';
import { SPEC as SEND } from './send.js';
import { SPEC as SLICER } from './slicer.js';
import { SPEC as UI } from './ui.js';
import { SPEC as UNDO } from './undo.js';
import { SPEC as VERSION } from './version.js';
import { SPEC as WATCH } from './watch.js';
import { printError, printOut } from '../terminal.js';

const SPEC = { flags: [], values: [] } as const;

/** `hush <file>`, which has no word of its own. */
export const MAIN: Command = { about: '', options: QUIET, files: true };

const WITH_WORK: Readonly<Record<string, Command>> = {
  undo: { about: 'give back the sliced file', options: UNDO, files: true },
  watch: { about: 'quiet every file exported to a folder', options: WATCH, files: true },
  relay: { about: 'a print host for OrcaSlicer', options: RELAY },
  compare: { about: 'two prints side by side', options: COMPARE, files: true },
  plan: { about: 'when to start a print', options: PLAN, files: true },
  check: { about: 'whether a quiet file is still your print', options: CHECK, files: true },
  info: { about: 'what a file is', options: INFO, files: true },
  send: { about: 'upload a file to the printer', options: SEND, files: true },
  find: { about: 'look for the printer in your network', options: FIND },
  printer: { about: 'the prints on the printer, and a quiet copy of one', options: PRINTER, words: { files: [], quiet: [] } },
  night: {
    about: 'make the printer itself quiet every night',
    options: { ...NIGHT, values: NIGHT.values.filter((name) => !(name in ONLY_IN_FILES)) },
    words: { off: [], remove: [] },
  },
  nights: { about: 'your nights so far: what ran in quiet hours', options: NIGHTS },
  on: { about: 'quiet mode of a running printer on', options: LIVE, words: Object.fromEntries(NIGHT_LEVELS.map((level) => [level, []])) },
  off: { about: 'quiet mode of a running printer off', options: LIVE },
  status: { about: 'what the printer does now', options: LIVE },
  reset: { about: "the printer's own limits again, after a cancelled quiet print", options: RESET },
  ui: { about: 'open the Hush page from this computer', options: UI },
  slicer: { about: 'the script line and the presets for your slicer', options: SLICER, files: true, words: { install: [], remove: [], preset: [] } },
  explorer: { about: 'the menu of a right click, on Windows', options: EXPLORER, words: { install: [], remove: [] } },
  doctor: { about: 'look for what usually goes wrong', options: DOCTOR, files: true },
  config: {
    about: 'your defaults',
    options: CONFIG,
    words: { ...Object.fromEntries(Object.entries(SETTINGS).map(([name, { choices }]) => [name, [...(choices ?? []), 'default']])), save: [], remove: [], clear: [] },
  },
  version: { about: 'which Hush this is', options: VERSION },
  completions: { about: 'complete commands with the Tab key', options: SPEC, words: Object.fromEntries(SHELLS.map((shell) => [shell, []])) },
};

export const COMMANDS: Readonly<Record<string, Command>> = {
  ...WITH_WORK,
  help: { about: 'more about one command', options: SPEC, words: Object.fromEntries(Object.keys(WITH_WORK).map((name) => [name, []])) },
};

/** The names the owner has given. They are read when a shell starts, so a mistake in the settings must not spoil the shell. */
function ownNames(): { own: Record<string, readonly string[]>; config: Record<string, readonly string[]> } {
  let settings: Settings = {};
  try {
    settings = readSettings();
  } catch {
    // "hush config" says what is wrong with them.
  }
  const sets = setNames();
  const printers = namedPrinters(settings).map(({ name }) => name as string);
  return {
    own: { printer: printers, send: printers, as: sets },
    config: {
      remove: sets,
      ...(printers.length === 0 ? {} : { printer: [...printers, 'default'], ...Object.fromEntries(printers.map((name) => [`${PRINTER_PREFIX}${name}`, ['default']])) }),
    },
  };
}

/** How each shell reads the script when it starts, for the owner to copy. */
const SETUP: Readonly<Record<(typeof SHELLS)[number], { file: string; line: string }>> = {
  powershell: { file: 'the file that $PROFILE names', line: 'hush completions powershell | Out-String | Invoke-Expression' },
  bash: { file: '~/.bashrc', line: 'eval "$(hush completions bash)"' },
  zsh: { file: '~/.zshrc, below the line with compinit', line: 'eval "$(hush completions zsh)"' },
  fish: { file: '~/.config/fish/config.fish', line: 'hush completions fish | source' },
};

export function completionsCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  const shell = SHELLS.find((name) => name === args.positionals[0]);
  if (shell === undefined || args.positionals.length > 1) {
    throw new UsageError(`Say which shell: hush completions ${SHELLS.join(', ').replace(/, (?=\w+$)/, ' or ')}.`);
  }
  // A release file may still have its long name. Only a program can be completed, not a script behind node.
  const self = selfCommand();
  const own = self.length === 1 ? basename(self[0] as string).replace(/\.exe$/i, '') : 'hush';
  const names = ownNames();
  const config = { ...(COMMANDS['config'] as Command) };
  config.words = { ...config.words, ...names.config };
  printOut(scriptFor(shell, [...new Set(['hush', own])], { main: MAIN, commands: { ...COMMANDS, config }, own: names.own }));
  if (process.stdout.isTTY) {
    const { file, line } = SETUP[shell];
    printError(`\nTo use it in every new window, put this line into ${file}:\n  ${line}\n`);
  }
  return EXIT.ok;
}
