import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hush as engine, openPrintFile, savePrintFile } from '@u1-hush/core';
import type { HushOptions, HushResult } from '@u1-hush/core';

const packageDir = fileURLToPath(new URL('..', import.meta.url));
export const CORPUS = fileURLToPath(new URL('../../../fixtures/corpus/', import.meta.url));

/**
 * The command under test. By default the TypeScript source, bundled by bundle.ts and run by bun. With `HUSH_CLI`
 * set, a built file instead: `hush.mjs` is run by this Node, anything else is started
 * directly. The same tests then prove the release files.
 */
export function hushCommand(args: readonly string[]): { command: string; args: string[] } {
  const artifact = process.env['HUSH_CLI'];
  if (artifact === undefined || artifact === '') return { command: 'bun', args: [process.env['HUSH_TEST_BUNDLE'] ?? join(packageDir, 'src', 'main.ts'), ...args] };
  const path = resolve(artifact);
  if (path.endsWith('.mjs')) return { command: process.execPath, args: [path, ...args] };
  return { command: path, args: [...args] };
}

export interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** The command must not see the settings of whoever runs the tests. A test that needs some names its own file. */
export function testEnv(own: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return { ...process.env, HUSH_CONFIG: join(packageDir, 'test', 'no-settings.json'), ...own };
}

export function hush(args: readonly string[], cwd?: string, env: Readonly<Record<string, string>> = {}): Run {
  const { command, args: full } = hushCommand(args);
  const result = spawnSync(command, full, { encoding: 'utf8', cwd, env: testEnv(env), maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Start the command without waiting for it, for the commands that keep running. */
export function hushProcess(args: readonly string[], cwd?: string, env: Readonly<Record<string, string>> = {}): ChildProcess {
  const { command, args: full } = hushCommand(args);
  return spawn(command, full, { stdio: ['ignore', 'pipe', 'pipe'], cwd, env: testEnv(env) });
}

const made: string[] = [];

/** A fresh folder for one test's files. `cleanWorkDirs` removes them all. */
export function workDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hush-cli-'));
  made.push(dir);
  return dir;
}

export function cleanWorkDirs(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, name)));
}

export function read(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

/** Copy a corpus file into a work folder, optionally under another name, and return the copy's path. */
export function copyFixture(name: string, dir: string, as: string = basename(name)): string {
  const target = join(dir, as);
  copyFileSync(join(CORPUS, name), target);
  return target;
}

/** What the engine gives for every plate of a file, called the way the web app's worker calls it. */
export function library(bytes: Uint8Array, fileName: string, options: HushOptions): { saved: Uint8Array; results: HushResult[] } {
  const file = openPrintFile(bytes, fileName);
  const replaced = new Map<string, Uint8Array>();
  const predictedSeconds = new Map<string, number>();
  const results = file.plates.map((plate) => {
    const result = engine(plate.gcode, options);
    replaced.set(plate.name, result.output);
    predictedSeconds.set(plate.name, result.report.after.time);
    return result;
  });
  return { saved: savePrintFile(bytes, file, replaced, { predictedSeconds }), results };
}

/** True when two byte arrays are the same; `expect(...).toEqual` on megabytes prints megabytes when they differ. */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}

/** Run the command with `input` on its standard input and take its standard output as it is. */
export function hushPipe(args: readonly string[], input: Uint8Array): { code: number | null; stdout: Uint8Array; stderr: string } {
  const { command, args: full } = hushCommand(args);
  const result = spawnSync(command, full, { input, env: testEnv(), maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { code: result.status, stdout: new Uint8Array(result.stdout), stderr: result.stderr.toString() };
}
