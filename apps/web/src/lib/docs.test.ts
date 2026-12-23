import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import ways from '../pages/compare/ways.json';
import { formatNumber, formatPercent } from './format';

const repo = fileURLToPath(new URL('../../../..', import.meta.url));
const help = readFileSync(join(repo, 'docs/HELP.md'), 'utf8');

/** Everything Hush can say: the sources, with the quotes inside a text as they are printed. */
function sources(): string {
  const folders = ['packages/core/src', 'packages/printer/src', 'packages/cli/src', 'packages/acoustics/src', 'apps/web/src/meter', 'apps/web/src/pages', 'firmware'];
  return folders
    .flatMap((folder) =>
      readdirSync(join(repo, folder), { recursive: true, encoding: 'utf8' })
        .filter((name) => /\.(tsx?|cfg)$/.test(name) && !name.includes('.test.'))
        .map((name) => readFileSync(join(repo, folder, name), 'utf8')),
    )
    .join('\n')
    .replaceAll("\\'", "'");
}

test('every message in the help is one that Hush prints', () => {
  const code = sources();
  const messages = [...help.matchAll(/^> (.+)$/gm)].map(([, message]) => message!);
  expect(messages.length).toBeGreaterThan(20);
  expect(messages.filter((message) => !code.includes(message))).toEqual([]);
});

const PAGES = ['README.md', 'README.de.md', 'README.zh-CN.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', ...readdirSync(join(repo, 'docs')).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];

const anchorsOf = (text: string): Set<string> =>
  new Set([...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')));

test.each(PAGES)('%s: every link to another file finds it, and its heading', (page) => {
  const text = readFileSync(join(repo, page), 'utf8');
  const links = [...text.matchAll(/\]\(([^)\s]+)\)|^\[[^\]]+\]: (\S+)/gm)].map(([, inline, below]) => inline ?? below!);
  const broken = links.filter((link) => {
    if (/^[a-z]+:/.test(link)) return false;
    const [path, heading] = link.split('#') as [string, string?];
    const file = path === '' ? join(repo, page) : join(repo, dirname(page), path);
    if (!existsSync(file)) return true;
    return heading !== undefined && !anchorsOf(readFileSync(file, 'utf8')).has(heading);
  });
  expect(broken).toEqual([]);
});

test.each([
  ['README.md', (value: string) => value],
  ['README.de.md', (value: string) => value.replace(/[.,]/g, (sign) => (sign === ',' ? '.' : ','))],
  ['README.zh-CN.md', (value: string) => value],
])('%s has the figures of the last measurement', (page, written) => {
  const text = readFileSync(join(repo, page), 'utf8');
  const { stock, file } = ways.four;
  const levels = [file.evening, file.night, file.silent];
  const longer = levels.map(({ time }) => written(`+${formatPercent((time / stock.time - 1) * 100)}`));
  const jolts = [stock, ...levels].map((planned) => written(formatNumber(planned.jolts)));
  const { summary } = JSON.parse(readFileSync(join(repo, 'verify/evidence/matrix.json'), 'utf8')) as { summary: { movesChecked: number; aboveCapsInInput: number } };
  expect(text).toContain(`| ${longer.join(' | ')} |`);
  expect(text).toContain(`| ${jolts.join(' | ')} |`);
  expect(text).toContain(written(formatNumber(summary.movesChecked)));
  expect(text).toContain(written(formatNumber(summary.aboveCapsInInput)));
});
