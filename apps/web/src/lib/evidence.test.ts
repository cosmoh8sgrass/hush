import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EVIDENCE } from './evidence';

const text = readFileSync(new URL('../../../../verify/EVIDENCE.md', import.meta.url), 'utf8');
const wider = text.slice(text.indexOf('<!-- matrix:corpus -->'), text.indexOf('<!-- /matrix:corpus -->'));

function row(label: string): number {
  const line = wider.split(/\r?\n/).find((l) => l.startsWith(`| ${label}`));
  return Number(line?.split('|')[2]?.replaceAll(',', ''));
}

it('quotes the wider run as the evidence file has it', () => {
  expect(EVIDENCE).toEqual({
    files: row('Files'),
    runs: row('Runs'),
    accepted: row('Accepted by the firmware'),
    moves: row('Planned moves in quiet layers'),
    overCap: row("Cap violations in Hush's output"),
  });
});
