import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { HUSH_VERSION, HushError, isHushed, proofLines, proveFile, unhush, type FileProof } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { openInput } from '../files.js';
import { duration } from '../format.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['json'], values: [] } as const;

interface Checked {
  plate: string;
  /** Of the G-code the quiet file is held against. */
  slicedSha256: string;
  proof: FileProof;
}

const MOST_SHOWN = 10;

function restored(name: string, gcode: Uint8Array): Uint8Array {
  try {
    return unhush(gcode);
  } catch (error) {
    if (error instanceof HushError) throw new RefusedError(`${name}: ${error.message}`);
    throw error;
  }
}

/** `hush check <quiet file> [<sliced file>]`: is it still the same print? Without the sliced file, against the one it gives back. */
export function checkCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  const [quietPath, slicedPath, ...more] = args.positionals;
  if (quietPath === undefined || more.length > 0) throw new UsageError('hush check takes a quiet file, and the sliced one if you have it: hush check <quiet file> [<sliced file>]');
  const quiet = openInput(quietPath);
  const sliced = slicedPath === undefined ? null : openInput(slicedPath);
  const plates = quiet.file.plates.filter((plate) => isHushed(plate.gcode));
  if (plates.length === 0) throw new RefusedError(`${quietPath} was not made by Hush, so there is nothing to check.`);

  const checked = plates.map(({ name, gcode }): Checked => {
    const original = sliced === null ? restored(name, gcode) : (sliced.file.kind === 'gcode' ? sliced.file.plates[0] : sliced.file.plates.find((plate) => plate.name === name))?.gcode;
    if (original === undefined) throw new RefusedError(`${slicedPath as string} has no plate named "${name}".`);
    return { plate: name, slicedSha256: createHash('sha256').update(original).digest('hex'), proof: proveFile(original, gcode) };
  });
  const ok = checked.every(({ proof }) => proof.ok);

  if (args.flags.has('json')) {
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'check', input: quiet.path, sliced: sliced?.path ?? null, ok, plates: checked }, null, 2)}\n`);
    return ok ? EXIT.ok : EXIT.refused;
  }
  const lines = [`${basename(quiet.path)}, held line by line against ${sliced === null ? 'the sliced file it gives back' : basename(sliced.path)}: ${ok ? 'still the same print.' : 'do not print it.'}`];
  for (const { plate, slicedSha256, proof } of checked) {
    if (quiet.file.kind === 'gcode3mf') lines.push(plate);
    if (proof.ok) lines.push(...proofLines(proof, duration).map((line) => `  ok  ${line}`));
    else {
      lines.push(...proof.violations.slice(0, MOST_SHOWN).map(({ message, line }) => `  NOT OK  ${line === undefined ? '' : `line ${line}: `}${message}`));
      if (proof.violations.length > MOST_SHOWN) lines.push(`  and ${proof.violations.length - MOST_SHOWN} more`);
      if (!proof.givesBack) lines.push('  NOT OK  Undo does not give the sliced file back.');
    }
    if (sliced === null) lines.push(`  The sliced G-code has the SHA-256 ${slicedSha256}`);
  }
  lines.push('Checked by a part of Hush that shares no code with the part that makes quiet files.');
  printOut(`${lines.join('\n')}\n`);
  return ok ? EXIT.ok : EXIT.refused;
}
