import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { Evidence, FirmwareCount } from '../src/proof/evidence';

const MODULE = 'virtual:evidence';

interface Row {
  input: string;
  level: FirmwareCount['level'];
  plan: 'whole' | 'hours' | 'ab';
  slicedTotal: number;
  checks: { caps: { checked: number; violations: number; aboveCapsInInput: number }; timing: { firmwareTotal: number } };
}

/** The cell in the row that starts with `label` of a table in EVIDENCE.md, as a number. */
function cell(text: string, label: string, column: number): number {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`| ${label} |`));
  const value = Number(line?.split('|')[column]?.trim());
  if (!Number.isFinite(value)) throw new Error(`EVIDENCE.md has no number for "${label}".`);
  return value;
}

/** What the last run of `verify/` wrote, cut down to what the site quotes. */
export function readEvidence(verify: string): Evidence {
  const json = (name: string) => JSON.parse(readFileSync(join(verify, 'evidence', name), 'utf8'));
  const { summary, rows, firmware } = json('matrix.json') as { summary: Evidence['samples']; rows: Row[]; firmware: string };
  const text = readFileSync(join(verify, 'EVIDENCE.md'), 'utf8');
  const dock = text.slice(text.indexOf('<!-- measured:dock -->'), text.indexOf('<!-- /measured:dock -->'));
  const pick = ({ files, runs, accepted, movesChecked, aboveCapsInInput, capViolations, normalLayersCompared, normalLayersDifferent, unhushIdentical, worstTotalError }: Evidence['samples']): Evidence['samples'] => ({
    files,
    runs,
    accepted,
    movesChecked,
    aboveCapsInInput,
    capViolations,
    normalLayersCompared,
    normalLayersDifferent,
    unhushIdentical,
    worstTotalError,
  });
  const spoiled = (json('prove-checks.json').results as Array<{ mustFail: string | null; caught: boolean }>).filter((r) => r.mustFail !== null);
  const fuzzed = /HUSH_FUZZ=(\d+)/.exec(readFileSync(join(verify, '../docs/ARCHITECTURE.md'), 'utf8'));
  if (!fuzzed) throw new Error('ARCHITECTURE.md no longer says how many files were made up.');
  return {
    firmware: firmware.slice(0, 7),
    fuzzed: Number(fuzzed[1]),
    samples: pick(summary),
    wider: pick(json('matrix-corpus.json').summary),
    spoiled: { files: spoiled.length, caught: spoiled.filter((r) => r.caught).length },
    dockSeconds: { stock: cell(dock, '`SET_VELOCITY_LIMIT VELOCITY=500`', 7), night: cell(dock, '`SET_VELOCITY_LIMIT VELOCITY=200`', 7) },
    whole: rows
      .filter((row) => row.plan === 'whole' && row.input.endsWith('.3mf'))
      .map(({ input, level, slicedTotal, checks: { caps, timing } }) => ({
        input,
        level,
        moves: caps.checked,
        overAsSliced: caps.aboveCapsInInput,
        overQuiet: caps.violations,
        slicedSeconds: slicedTotal,
        quietSeconds: timing.firmwareTotal,
      })),
  };
}

/** Lets a page import the evidence, so that its numbers are the ones in `verify/` when the site is built. */
export function evidence(verify: string): Plugin {
  return {
    name: 'hush-evidence',
    resolveId: (id) => (id === MODULE ? `\0${MODULE}` : undefined),
    load: (id) => (id === `\0${MODULE}` ? `export default ${JSON.stringify(readEvidence(verify))}` : undefined),
  };
}
