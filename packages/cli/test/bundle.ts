import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The tests start the command hundreds of times. Reading fifty source files again at every start
 * takes longer than the work, so the source is bundled into one file first. It sits as deep in
 * the package as `src`, because the source finds the presets and the web app from its own place.
 */
export default function setup(): (() => void) | undefined {
  if (process.env['HUSH_CLI']) return undefined;
  const root = fileURLToPath(new URL('..', import.meta.url));
  const folder = join(root, 'dist-test');
  const file = join(folder, `hush-${process.pid}.mjs`);
  const built = spawnSync('bun', ['build', join(root, 'src', 'main.ts'), '--target', 'bun', '--outfile', file], { encoding: 'utf8' });
  if (built.status !== 0) throw new Error(`The source did not bundle:\n${built.stderr}${built.stdout}`);
  process.env['HUSH_TEST_BUNDLE'] = file;
  return () => rmSync(file, { force: true });
}
