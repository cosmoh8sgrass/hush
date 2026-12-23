import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EVIDENCE } from './evidence';

const text = readFileSync(new URL('../../../../verify/EVIDENCE.md', import.meta.url), 'utf8');

/** The figure in a row of the totals that `verify/matrix.sh` writes into the page people read. */
function row(kind: 'fixtures' | 'corpus', label: string): number {
  const part = text.slice(text.indexOf(`<!-- matrix:${kind} -->`), text.indexOf(`<!-- /matrix:${kind} -->`));
  const line = part.split(/\r?\n/).find((l) => l.startsWith(`| ${label}`));
  return parseInt(line?.split('|')[2]?.replaceAll(',', '') ?? '', 10);
}

// The site reads the JSON files and links to the page. Both come from one run, unless one of them was committed without the other.
it.each([
  ['fixtures', EVIDENCE.samples],
  ['corpus', EVIDENCE.wider],
] as const)('quotes the %s run as the evidence page has it', (kind, totals) => {
  expect(totals).toMatchObject({
    files: row(kind, 'Files'),
    runs: row(kind, 'Runs'),
    accepted: row(kind, 'Accepted by the firmware'),
    movesChecked: row(kind, 'Planned moves in quiet layers'),
    aboveCapsInInput: row(kind, 'Moves in the same layers of the input'),
    capViolations: row(kind, "Cap violations in Hush's output"),
    normalLayersCompared: row(kind, 'Normal layers timed'),
    unhushIdentical: row(kind, '`unhush` gives back'),
  });
});

it('reads the dock times from their table', () => {
  expect(EVIDENCE.dockSeconds).toEqual({ stock: 3.041, night: 3.893 });
});
