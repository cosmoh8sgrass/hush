import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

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

test('every link inside the help leads to a heading', () => {
  const anchors = new Set([...help.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')));
  const links = [...help.matchAll(/\]\(#([^)]+)\)/g)].map(([, to]) => to!);
  expect(links.length).toBeGreaterThan(10);
  expect(links.filter((to) => !anchors.has(to))).toEqual([]);
});
