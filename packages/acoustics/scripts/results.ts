/**
 * What owners measured, in one table. Runs in GitHub Actions when somebody posts a noise result
 * (.github/workflows/results.yml), and by hand to look:
 *
 *   gh issue list --label "noise result" --state all --limit 1000 --json number,body,createdAt,author > issues.json
 *   bun packages/acoustics/scripts/results.ts issues.json              prints the table
 *   bun packages/acoustics/scripts/results.ts issues.json --issue 12   prints the answer to number 12
 *
 * Issues are written by strangers. Nothing of their text is repeated: only numbers out of the
 * result code, and words of this file chosen by them.
 */
import { readFileSync } from 'node:fs';
import { decodeResult, type SharedResult } from '../src/index.js';

export interface Issue {
  number: number;
  body: string;
  /** ISO time. */
  createdAt: string;
  author?: { login: string };
}

export interface Posted {
  issue: number;
  /** Never shown, only told apart. */
  author: string;
  day: string;
  result: SharedResult;
}

export type Read = { ok: true; result: SharedResult } | { ok: false; why: 'no code' | 'damaged' | 'simulated' | 'impossible' };

/** No setting of a printer makes this much of a difference. The code has room for ±655 dB. */
const MOST_DB = 40;

const CODE = /hr1~[A-Za-z0-9_-]+/;

export function readIssue(body: string): Read {
  const code = CODE.exec(body)?.[0];
  if (!code) return { ok: false, why: 'no code' };
  try {
    const result = decodeResult(code);
    if (result.capture.source === 'not-microphone') return { ok: false, why: 'simulated' };
    return Math.abs(result.difference?.db ?? 0) > MOST_DB ? { ok: false, why: 'impossible' } : { ok: true, result };
  } catch {
    return { ok: false, why: 'damaged' };
  }
}

/** Every result once, the oldest first. The same code posted again is the same measurement. */
export function postedResults(issues: readonly Issue[]): Posted[] {
  const seen = new Set<string>();
  return [...issues]
    .sort((a, b) => a.number - b.number)
    .flatMap(({ number, body, createdAt, author }) => {
      const read = readIssue(body);
      const code = CODE.exec(body)?.[0] ?? '';
      if (!read.ok || seen.has(code)) return [];
      seen.add(code);
      const day = new Date(createdAt);
      return [{ issue: number, author: author?.login ?? `#${number}`, day: Number.isNaN(day.getTime()) ? '' : day.toISOString().slice(0, 10), result: read.result }];
    });
}

/** The level is text inside the code, so it is matched and never repeated. */
function levelOf({ plan }: SharedResult): string {
  const known: Record<string, string> = { evening: 'Evening', night: 'Night', silent: 'Silent', 'evening+night+silent': 'All three' };
  return plan ? (Object.hasOwn(known, plan.quietLevel) ? known[plan.quietLevel]! : 'Own limits') : 'Not known';
}

const methodOf = ({ kind, plan }: SharedResult): string => (kind === 'two-recordings' ? 'Two prints' : plan?.byHand ? 'Quick test' : 'A/B test print');
const signed = (db: number): string => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)}`;
const PHONE = { android: 'Android', ios: 'iPhone or iPad', other: 'Other' } as const;

/** A figure that may be quoted: the meter itself showed one. */
const figureOf = ({ trust, difference }: SharedResult): SharedResult['difference'] => (trust === 'none' ? null : difference);

function knocksOf({ normal, quiet }: SharedResult): string {
  const [a, b] = [normal?.thumpsPerMinute, quiet?.thumpsPerMinute];
  return typeof a === 'number' && typeof b === 'number' ? `${a.toFixed(1)} → ${b.toFixed(1)}` : '';
}

function rowOf({ issue, day, result }: Posted): string {
  const figure = figureOf(result);
  const cells = [`#${issue}`, day, levelOf(result), figure ? `**${signed(figure.db)} dB**` : 'cannot tell', figure ? `${signed(figure.ci95[0])} to ${signed(figure.ci95[1])}` : '', methodOf(result), knocksOf(result), PHONE[result.capture.platform]];
  return `| ${cells.join(' | ')} |`;
}

const middle = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

/** From this many owners on, a level gets a line of its own. Fewer are single cases. */
const ENOUGH = 3;

/** The newest figure of each owner: somebody who posts ten times counts as much as somebody who posts once. */
function figuresAt(level: string, posted: readonly Posted[]): number[] {
  const by = new Map<string, number>();
  for (const { author, result } of posted) {
    const figure = figureOf(result);
    if (figure && levelOf(result) === level) by.set(author, figure.db);
  }
  return [...by.values()];
}

function levelLines(posted: readonly Posted[]): string[] {
  return ['Evening', 'Night', 'Silent'].flatMap((level) => {
    const values = figuresAt(level, posted);
    if (values.length < ENOUGH) return [];
    return [`- **${level}**: ${signed(middle(values))} dB in the middle of ${values.length} owners, from ${signed(Math.min(...values))} to ${signed(Math.max(...values))}.`];
  });
}

const FORM = 'https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml';
const ALL = 'https://github.com/cosmoh8sgrass/u1-hush/issues?q=label%3A%22all+results%22';
const METER = 'https://u1-hush.cosmocodm2518.workers.dev/#/meter';

/** An issue holds 65,536 characters, and a row takes up to 150. */
const MOST_ROWS = 300;

export function table(posted: readonly Posted[]): string {
  const figures = posted.filter(({ result }) => figureOf(result)).length;
  const lines = levelLines(posted);
  return [
    `Quiet minus normal on real printers, as measured by their owners with [the noise meter](${METER}). A minus is quieter. 3 dB less is half the sound power; about 10 dB less sounds roughly half as loud.`,
    '',
    posted.length === 0
      ? `Nobody has posted a result yet. [Yours would be the first](${FORM}).`
      : `${posted.length} ${posted.length === 1 ? 'result' : 'results'}, ${figures} with a figure. [Add yours](${FORM}): "no clear difference" counts as much as a big number.`,
    ...(lines.length > 0 ? ['', ...lines] : []),
    ...(posted.length > 0
      ? ['', '| Result | Posted | Level | Quiet minus normal | 95 % interval, dB | Method | Knocks a minute, normal → quiet | Phone |', '|---|---|---|---:|---|---|---|---|', ...posted.slice(-MOST_ROWS).map(rowOf)]
      : []),
    ...(posted.length > MOST_ROWS ? ['', `The newest ${MOST_ROWS} are listed. The lines above count all.`] : []),
    '',
    'Phones are not calibrated, rooms and prints differ, and owners chose to post. The figures come out of the result codes; a program writes this table and reads nothing else of what was posted.',
  ].join('\n');
}

const WHY: Record<Extract<Read, { ok: false }>['why'], string> = {
  'no code': 'There is no result code in it yet. **Copy result** on the meter page puts one at the end of the text, starting with `hr1~`. Edit your post and paste the whole text; this answer then changes by itself.',
  damaged: 'The result code in it is cut short or changed, so its figures cannot be read. Tap **Copy result** again, edit your post and paste the whole text; this answer then changes by itself.',
  impossible: `The code in it says a difference of more than ${MOST_DB} dB, which no setting of a printer makes, so it stays out of the table. Was the phone moved, or did something else run during one half?`,
  simulated: 'The code in it is from the simulated sample on the page, not from a printer, so it stays out of the table. A measurement of your own U1 is very welcome.',
};

/** What the project answers to a posted result. */
export function answer(issue: number, issues: readonly Issue[]): string {
  const mine = issues.find(({ number }) => number === issue);
  const read = readIssue(mine?.body ?? '');
  if (!read.ok) return `Thank you for posting. ${WHY[read.why]}`;
  const { result } = read;
  const figure = figureOf(result);
  const level = levelOf(result);
  const others = figuresAt(level, postedResults(issues.filter(({ number, author }) => number !== issue && (author === undefined || author.login !== mine?.author?.login))));
  const knocks = knocksOf(result);
  const said = figure
    ? figure.ci95[0] <= 0 && figure.ci95[1] >= 0
      ? `The code reads as **no clear difference**: ${signed(figure.db)} dB, with a 95 % interval from ${signed(figure.ci95[0])} to ${signed(figure.ci95[1])} dB. That is a result too.`
      : `The code reads as **${signed(figure.db)} dB** quiet minus normal, with a 95 % interval from ${signed(figure.ci95[0])} to ${signed(figure.ci95[1])} dB.`
    : 'The code reads as "cannot tell": the recording was not enough for a figure. It is in the table all the same, without one.';
  return [
    `Thank you for measuring. ${said}`,
    `Level: ${level}. Method: ${methodOf(result)}.${knocks ? ` Knocks a minute, normal → quiet: ${knocks}.` : ''}`,
    ...(figure && others.length >= ENOUGH ? [`${others.length} others measured ${level}: ${signed(middle(others))} dB in the middle, from ${signed(Math.min(...others))} to ${signed(Math.max(...others))}.`] : []),
    `[All results so far](${ALL})`,
  ].join('\n\n');
}

if (import.meta.main) {
  const [file, flag, number] = process.argv.slice(2);
  if (!file) throw new Error('Give the file with the issues.');
  const issues = JSON.parse(readFileSync(file, 'utf8')) as Issue[];
  console.log(flag === '--issue' ? answer(Number(number), issues) : table(postedResults(issues)));
}
