import { HUSH_VERSION } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RELEASES_URL, RefusedError, UsageError } from '../errors.js';

export const SPEC = { flags: ['check'], values: [] } as const;

/** Where to ask for the newest release. A test names a server of its own. */
const LATEST = process.env['HUSH_RELEASES'] || 'https://api.github.com/repos/cosmoh8sgrass/u1-hush/releases/latest';

/** The numbers of "v0.3.0" or "0.3.0", or null. What follows a dash marks a version that is not finished. */
function numbers(version: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m ? m.slice(1).map(Number) : null;
}

/** Above zero when `a` is the later one. */
function later(a: readonly number[], b: readonly number[]): number {
  return a.map((n, i) => n - (b[i] as number)).find((difference) => difference !== 0) ?? 0;
}

/** `hush version --check`: the one place where Hush asks the internet something, and only when told to. */
async function newest(): Promise<string | null> {
  let answer: Response;
  try {
    answer = await fetch(LATEST, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'hush' }, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new RefusedError(`GitHub did not answer. Look at ${RELEASES_URL} yourself, or try again later.`);
  }
  if (answer.status === 404) return null;
  const tag = answer.ok ? ((await answer.json().catch(() => null)) as { tag_name?: unknown } | null)?.tag_name : undefined;
  if (typeof tag !== 'string' || numbers(tag) === null) throw new RefusedError(`GitHub gave no version (answer ${answer.status}). Look at ${RELEASES_URL} yourself, or try again later.`);
  return tag.replace(/^v/, '');
}

export async function versionCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length > 0) throw new UsageError('hush version takes no file. For the version a print was made with, use hush info <file>.');
  process.stdout.write(`hush ${HUSH_VERSION}\n`);
  if (!args.flags.has('check')) return EXIT.ok;
  const latest = await newest();
  if (latest === null) process.stdout.write(`There is no release on GitHub yet: ${RELEASES_URL}\n`);
  else if (later(numbers(latest) as number[], numbers(HUSH_VERSION) as number[]) > 0) process.stdout.write(`Hush ${latest} is out: ${RELEASES_URL}/latest\n`);
  else process.stdout.write(`This is the newest release.\n`);
  return EXIT.ok;
}
