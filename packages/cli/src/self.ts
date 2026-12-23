import { resolve } from 'node:path';

/** The words that start this very copy of Hush: the program itself, or the runtime and the script. */
export function selfCommand(): string[] {
  const script = process.argv[1];
  // Bun names a script inside a compiled program by a path that exists only in there.
  if (script === undefined || /[\\/](~BUN|\$bunfs)[\\/]/.test(script)) return [process.execPath];
  return [process.execPath, resolve(script)];
}

/** One word of a Windows command line, by the rules of `CommandLineToArgvW`, which the slicer and most programs read it with. */
function windowsWord(word: string): string {
  if (word !== '' && !/[\s"]/.test(word)) return word;
  return `"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function posixWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

/** The words as one line for a program that starts them on this system: the slicer's script field, a registry entry. */
export function commandLine(words: readonly string[], platform: NodeJS.Platform = process.platform): string {
  // The first word is always quoted on Windows: a path without a space today may be copied to one with.
  if (platform === 'win32') return [`"${words[0]}"`, ...words.slice(1).map(windowsWord)].join(' ');
  return words.map(posixWord).join(' ');
}

/**
 * A path in a command the owner may copy. PowerShell runs what stands in `$( )` inside double quotes, and no quoting
 * holds for PowerShell and cmd alike, so a name with such characters is left for the owner to type.
 */
export function pathToType(path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return posixWord(path);
  if (/^[\w:\\./-]+$/.test(path)) return path;
  return /[$`"\u201c-\u201e]/.test(path) ? '<file>' : `"${path}"`;
}

/** The same to type in PowerShell, which needs `&` before a path in quotes, takes a comma for a list and curly quotes for quotes. */
export function powershellLine(words: readonly string[]): string {
  return `& ${words.map((word) => (/^[\w:\\./-]+$/.test(word) ? word : `'${word.replace(/['\u2018-\u201b]/g, '$&$&')}'`)).join(' ')}`;
}

/** The words of a line by the rules of `CommandLineToArgvW`: backslashes count only in front of a quote. */
function splitWindows(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quoted = false;
  for (const [, slashes, quote, space, other] of line.matchAll(/(\\*)(?:(")|(\s+)|([^\\"\s]+))?/g)) {
    if (slashes === '' && quote === undefined && space === undefined && other === undefined) continue;
    const count = (slashes as string).length;
    if (count > 0 || quote !== undefined || other !== undefined) word ??= '';
    word = word === null ? null : word + '\\'.repeat(quote === undefined ? count : Math.floor(count / 2));
    if (quote !== undefined) {
      if (count % 2 === 1) word += '"';
      else quoted = !quoted;
    }
    if (other !== undefined) word += other;
    if (space === undefined) continue;
    if (quoted) {
      word = (word ?? '') + space;
    } else {
      if (word !== null) words.push(word);
      word = null;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/** The words of a line for a POSIX shell, as far as quotes and backslashes go: variables stay as they are written. */
function splitPosix(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  for (const [, single, double, escaped, space, other] of line.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)|(\s+)|([^\s'"\\]+|['"\\])/gs)) {
    if (space !== undefined) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? '') + (single ?? double?.replace(/\\([$`"\\])/g, '$1') ?? escaped ?? other ?? '');
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/** A command line taken apart again, the way the slicer does it on this system. */
export function splitLine(line: string, platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'win32' ? splitWindows(line) : splitPosix(line);
}
