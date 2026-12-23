import { HUSH_VERSION } from '@u1-hush/core';
import { compareCommand } from './commands/compare.js';
import { completionsCommand } from './commands/completions.js';
import { configCommand } from './commands/config.js';
import { doctorCommand } from './commands/doctor.js';
import { explorerCommand } from './commands/explorer.js';
import { checkCommand } from './commands/check.js';
import { findCommand } from './commands/find.js';
import { infoCommand } from './commands/info.js';
import { offCommand, onCommand, resetCommand, statusCommand } from './commands/live.js';
import { nightCommand } from './commands/night.js';
import { nightsCommand } from './commands/nights.js';
import { planCommand } from './commands/plan.js';
import { printerCommand } from './commands/printer.js';
import { quietCommand } from './commands/quiet.js';
import { relayCommand } from './commands/relay.js';
import { sendCommand } from './commands/send.js';
import { slicerCommand } from './commands/slicer.js';
import { uiCommand } from './commands/ui.js';
import { undoCommand } from './commands/undo.js';
import { versionCommand } from './commands/version.js';
import { watchCommand } from './commands/watch.js';
import { EXIT, ISSUES_URL, RefusedError, UsageError, reasonFor } from './errors.js';
import { HELP } from './help.js';
import { calledBySlicer, keepProblem } from './last-problem.js';
import { withPrinter } from './printers.js';
import { TOPICS } from './topics.js';
import { keepWindow } from './window.js';

/**
 * A command word counts only as the very first argument. The slicer puts the G-code path
 * last, after the options, so a file can never be mistaken for a command.
 */
async function run(argv: readonly string[]): Promise<number> {
  const first = argv[0];
  if (first === undefined) {
    process.stderr.write(HELP);
    return EXIT.usage;
  }
  if (argv.includes('--help') || argv.includes('-h') || first === 'help') {
    const topic = first === 'help' ? argv[1] : first;
    process.stdout.write((topic === undefined ? undefined : TOPICS[topic]) ?? HELP);
    return EXIT.ok;
  }
  if (first === '--version' || first === '-V') {
    process.stdout.write(`hush ${HUSH_VERSION}\n`);
    return EXIT.ok;
  }
  const rest = argv.slice(1);
  switch (first) {
    case 'undo':
      return undoCommand(rest);
    case 'check':
      return checkCommand(rest);
    case 'info':
      return infoCommand(rest);
    case 'night':
      // With -o the hours go into a file, and an address would be one too many.
      return nightCommand(withPrinter(rest, ['-o', '--output']));
    case 'nights':
      return nightsCommand(withPrinter(rest));
    case 'on':
      return onCommand(withPrinter(rest));
    case 'off':
      return offCommand(withPrinter(rest));
    case 'status':
      return statusCommand(rest);
    case 'reset':
      return resetCommand(withPrinter(rest));
    case 'send':
      return sendCommand(withPrinter(rest));
    case 'find':
      return findCommand(rest);
    case 'printer':
      return printerCommand(withPrinter(rest));
    case 'ui':
      return uiCommand(rest);
    case 'config':
      return configCommand(rest);
    case 'completions':
      return completionsCommand(rest);
    case 'compare':
      return compareCommand(rest);
    case 'version':
      return versionCommand(rest);
    case 'explorer':
      return explorerCommand(rest);
    case 'doctor':
      return doctorCommand(rest);
    case 'slicer':
      return slicerCommand(rest);
    case 'plan':
      return planCommand(rest);
    case 'relay':
      return relayCommand(rest);
    case 'watch':
      return watchCommand(rest);
    default:
      return quietCommand(argv);
  }
}

export function main(all: readonly string[]): void {
  const argv = all.filter((arg) => arg !== '--wait');
  const settled = run(argv).then(
    (code) => {
      process.exitCode = code;
      if (calledBySlicer()) keepProblem(null);
    },
    (error: unknown) => {
      if (calledBySlicer()) keepProblem(reasonFor(error));
      if (error instanceof UsageError) {
        process.stderr.write(`hush: ${error.message} Run "hush --help" for the options.\n`);
        process.exitCode = EXIT.usage;
      } else if (error instanceof RefusedError) {
        process.stderr.write(`hush: ${error.message}\n`);
        process.exitCode = EXIT.refused;
      } else {
        const text = error instanceof Error ? (process.env['HUSH_DEBUG'] ? (error.stack ?? error.message) : error.message) : String(error);
        process.stderr.write(`hush: ${text}\nThis looks like a bug in Hush. Please report it at ${ISSUES_URL} (set HUSH_DEBUG=1 for details).\n`);
        process.exitCode = EXIT.refused;
      }
    },
  );
  void settled.then(() => keepWindow(argv.length !== all.length, argv));
}
