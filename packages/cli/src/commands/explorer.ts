import { spawnSync } from 'node:child_process';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { commandLine, selfCommand } from '../self.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: [], values: [] } as const;

/** Entries for one Windows account, so no administrator is needed. A test names a key of its own. */
const CLASSES = process.env['HUSH_CLASSES'] || 'HKCU\\Software\\Classes';

/**
 * Entries by the end of the name, whatever program opens such files. A .3mf is mostly a project with
 * nothing sliced in it, so there only the packages from "Export plate sliced file" get one.
 */
const ENTRIES: readonly { key: string; appliesTo?: string }[] = [
  { key: `${CLASSES}\\SystemFileAssociations\\.gcode\\shell\\Hush` },
  { key: `${CLASSES}\\SystemFileAssociations\\.3mf\\shell\\Hush`, appliesTo: 'System.FileName:"*.gcode.3mf"' },
];

function reg(args: readonly string[]): { ok: boolean; text: string } {
  const run = spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true });
  if (run.error) throw new RefusedError(`Windows' own registry program could not be started: ${run.error.message}`);
  return { ok: run.status === 0, text: `${run.stdout}${run.stderr}`.trim() };
}

function set(key: string, name: string | null, value: string): void {
  const { ok, text } = reg(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f']);
  if (!ok) throw new RefusedError(`The entry could not be written to the Windows registry: ${text}`);
}

const present = (key: string): boolean => reg(['query', key]).ok;

/** `hush explorer`: "Make quiet with Hush" in the menu of a right click on a print file. */
export function explorerCommand(argv: readonly string[]): number {
  const { positionals } = parseArgs(argv, SPEC);
  const [what] = positionals;
  if (positionals.length !== 1 || (what !== 'install' && what !== 'remove')) throw new UsageError('Use hush explorer install or hush explorer remove.');
  if (process.platform !== 'win32') throw new RefusedError('hush explorer is for the Explorer of Windows. On this computer, use hush watch <folder>.');

  if (what === 'remove') {
    const there = ENTRIES.filter(({ key }) => present(key));
    for (const { key } of there) {
      const { ok, text } = reg(['delete', key, '/f']);
      if (!ok) throw new RefusedError(`The entry could not be taken out of the Windows registry: ${text}`);
    }
    printOut(there.length === 0 ? 'There is no Hush entry in Explorer.\n' : 'Took the Hush entry out of Explorer.\n');
    return EXIT.ok;
  }

  const self = selfCommand();
  for (const { key, appliesTo } of ENTRIES) {
    set(key, null, 'Make quiet with Hush');
    set(key, 'Icon', self[0] as string);
    if (appliesTo !== undefined) set(key, 'AppliesTo', appliesTo);
    set(`${key}\\command`, null, `${commandLine([...self, '--wait'])} "%1"`);
  }
  printOut(
    [
      'Explorer now has "Make quiet with Hush" for .gcode and .gcode.3mf files. Right-click a file; on Windows 11 it is under "Show more options".',
      'It does what hush <file> does, with your settings (hush config), and keeps its window open until you press Enter.',
      `It starts ${self.join(' ')}. Run this again when you move that file.`,
      'To take it out: hush explorer remove',
    ].join('\n') + '\n',
  );
  return EXIT.ok;
}
