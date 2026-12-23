import { writeFileSync } from 'node:fs';

/**
 * For a container's health check: while Hush does its work it keeps the file that `HUSH_ALIVE_FILE`
 * names fresh. A program that hangs, or cannot reach what it needs, lets it go stale.
 */
export function stillAlive(): void {
  const file = process.env['HUSH_ALIVE_FILE'];
  if (file === undefined || file === '') return;
  try {
    writeFileSync(file, `${new Date().toISOString()}\n`);
  } catch {
    // The file stays old, which is what the health check looks at. The work itself goes on.
  }
}
