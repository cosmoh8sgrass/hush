import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { settingsPath } from './settings.js';

/**
 * Why Hush refused a file that the slicer handed it. On Windows the slicer shows an error code and
 * nothing else (its PostProcessor.cpp drops what the script says), so the reason is kept for
 * `hush doctor`. Only the last one, and it goes away with the next export that works.
 */
const path = (): string => join(dirname(settingsPath()), 'last-problem.txt');

/** The slicer names the target of an export in this variable for every script it runs. */
export function calledBySlicer(): boolean {
  return process.env['SLIC3R_PP_HOST'] !== undefined;
}

export function keepProblem(message: string | null): void {
  try {
    if (message === null) {
      rmSync(path(), { force: true });
      return;
    }
    mkdirSync(dirname(path()), { recursive: true });
    writeFileSync(path(), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // The export has its own answer. A note that cannot be kept must not change it.
  }
}

export function lastProblem(): { at: number; message: string } | null {
  try {
    const found = /^(\S+) ([\s\S]+)$/.exec(readFileSync(path(), 'utf8').trim());
    return found === null ? null : { at: Date.parse(found[1] as string), message: found[2] as string };
  } catch {
    return null;
  }
}
