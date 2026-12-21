export type * from './types.js';

import type { HushOptions, HushResult, LevelId, PrintFile, QuietPolicy } from './types.js';

/** Built-in levels. 'normal' is the identity policy (every cap null). */
export const LEVELS: Record<LevelId, QuietPolicy> = undefined as unknown as Record<LevelId, QuietPolicy>;

/** Plan and rewrite one plate of G-code. */
export function hush(_source: Uint8Array, _options: HushOptions): HushResult {
  throw new Error('not implemented');
}

/** Open a `.gcode` or `.gcode.3mf` and list its plates. */
export function openPrintFile(_bytes: Uint8Array, _fileName: string): PrintFile {
  throw new Error('not implemented');
}

/**
 * Write the file back with some plates replaced. For `.gcode.3mf` this also rewrites
 * each replaced plate's `.md5` member (32 upper-case hex characters, no newline).
 */
export function savePrintFile(_original: Uint8Array, _file: PrintFile, _replaced: Map<string, Uint8Array>): Uint8Array {
  throw new Error('not implemented');
}
