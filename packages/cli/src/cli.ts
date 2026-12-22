import { HUSH_VERSION } from '@u1-hush/core';
import { infoCommand } from './commands/info.js';
import { offCommand, onCommand, statusCommand } from './commands/live.js';
import { nightCommand } from './commands/night.js';
import { quietCommand } from './commands/quiet.js';
import { sendCommand } from './commands/send.js';
import { uiCommand } from './commands/ui.js';
import { undoCommand } from './commands/undo.js';
import { EXIT, RefusedError, UsageError } from './errors.js';
import { HELP } from './help.js';

const ISSUES_URL = 'https://github.com/cosmoh8sgrass/u1-hush/issues';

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
    process.stdout.write(HELP);
    return EXIT.ok;
  }
  if (first === '--version' || first === '-V' || first === 'version') {
    process.stdout.write(`hush ${HUSH_VERSION}\n`);
    return EXIT.ok;
  }
  const rest = argv.slice(1);
  switch (first) {
    case 'undo':
      return undoCommand(rest);
    case 'info':
      return infoCommand(rest);
    case 'night':
      return nightCommand(rest);
    case 'on':
      return onCommand(rest);
    case 'off':
      return offCommand(rest);
    case 'status':
      return statusCommand(rest);
    case 'send':
      return sendCommand(rest);
    case 'ui':
      return uiCommand(rest);
    default:
      return quietCommand(argv);
  }
}

export function main(argv: readonly string[]): void {
  run(argv).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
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
}
