import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { RefusedError } from './errors.js';
import { HUSH_SUFFIX, isFolder, quietPath, splitName } from './files.js';

/** What a slicer calls a sliced print. A bare `.3mf` is a project, not a print, so it is left out. */
const PRINT_NAME = /\.(gcode|gcode\.3mf|gco|g)$/i;

/** Windows and macOS file names do not differ by case alone. */
const PATTERN_FLAGS = process.platform === 'win32' || process.platform === 'darwin' ? 'i' : '';

const inOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export interface Inputs {
  paths: string[];
  /** Hush's own quiet copies that were left out. */
  skipped: string[];
  /** Asked for as a group (a folder, a wildcard or more than one name), however many files that came to. */
  group: boolean;
}

export function isPrintName(name: string): boolean {
  return PRINT_NAME.test(name);
}

/** Whether a file is called what Hush calls its quiet copies. */
export function isQuietName(path: string): boolean {
  const { stem } = splitName(basename(path), 'gcode');
  return stem.endsWith(HUSH_SUFFIX) && stem.length > HUSH_SUFFIX.length;
}

function list(folder: string): string[] {
  try {
    return readdirSync(folder).sort(inOrder.compare);
  } catch (error) {
    throw new RefusedError(`${folder} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** `*` and `?` only: square brackets are common in the names of print files, and are taken as they stand. */
function patternOf(name: string): RegExp {
  const source = name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.');
  return new RegExp(`^${source}$`, PATTERN_FLAGS);
}

/** Folders a path with wildcards in its folder part stands for. */
function foldersOf(path: string): string[] {
  if (!/[*?]/.test(path)) return isFolder(path) ? [path] : [];
  const pattern = patternOf(basename(path));
  return foldersOf(dirname(path)).flatMap((parent) =>
    list(parent)
      .filter((name) => pattern.test(name) && isFolder(join(parent, name)))
      .map((name) => join(parent, name)),
  );
}

function matches(word: string): string[] {
  const pattern = patternOf(basename(word));
  return foldersOf(dirname(word)).flatMap((folder) =>
    list(folder)
      .filter((name) => pattern.test(name) && isPrintName(name) && !isFolder(join(folder, name)))
      .map((name) => join(folder, name)),
  );
}

/**
 * The files a command line stands for. Windows shells hand `*.gcode` over as it is, so wildcards
 * are expanded here; a shell that expands them itself gives the same result.
 *
 * A quiet copy (`box_hush.gcode`) found by a folder or a wildcard is left out: without that, the
 * second run of `hush *.gcode` would make copies of copies. One named by itself is taken as asked,
 * and `withCopies` takes them all, for `hush undo`.
 */
export function expandInputs(words: readonly string[], withCopies = false): Inputs {
  const paths: string[] = [];
  const skipped: string[] = [];
  let group = words.length > 1;
  for (const word of words) {
    const folder = isFolder(word);
    if (!folder && (existsSync(word) || !/[*?]/.test(word))) {
      paths.push(word);
      continue;
    }
    group = true;
    const found = folder
      ? list(word)
          .filter((name) => isPrintName(name) && !isFolder(join(word, name)))
          .map((name) => join(word, name))
      : matches(word);
    if (found.length === 0) {
      throw new RefusedError(folder ? `There is no .gcode or .gcode.3mf file in ${word}.` : `No .gcode or .gcode.3mf file matches ${word}.`);
    }
    for (const path of found) (isQuietName(path) && !withCopies ? skipped : paths).push(path);
  }

  const seen = new Set<string>();
  const once = paths.filter((path) => {
    const full = resolve(path);
    return seen.has(full) ? false : seen.add(full) !== undefined;
  });
  // What a shell expanded by itself: the copy of a file that is in the list too.
  const copies = new Set(once.map((path) => resolve(quietPath(path, 'gcode'))));
  const kept = group && !withCopies ? once.filter((path) => !copies.has(resolve(path))) : once;
  skipped.push(...once.filter((path) => !kept.includes(path)));
  if (kept.length === 0) throw new RefusedError(`Only quiet copies made by Hush were found (${skipped.map((path) => basename(path)).join(', ')}). Name one by itself to process it again.`);
  return { paths: kept, skipped, group };
}
