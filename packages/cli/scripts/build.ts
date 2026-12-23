/**
 * Release build of the `hush` command.
 *
 *   bun scripts/build.ts                         everything
 *   bun scripts/build.ts --targets linux-x64     only these binaries (comma-separated)
 *   bun scripts/build.ts --targets none          only the Node bundle
 *   bun scripts/build.ts --web-dist <folder>     take the web app from another build folder
 *
 * Writes to packages/cli/dist (git ignores it):
 *   hush.mjs               one file for Node 20 or newer
 *   hush-<os>-<cpu>[.exe]  stand-alone programs made by `bun build --compile` from that same file
 *   SHA256SUMS             checksums of all of the above, in `sha256sum` format
 *
 * The web app (default apps/web/dist) is carried inside both, for `hush ui`. Build it first.
 * So are the slicer presets of presets/, for `hush slicer install`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPresetFiles } from '../src/preset-assets.js';

const TARGETS = ['windows-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'] as const;

/**
 * Left to itself, a compiled program reads `bunfig.toml` and `.env` in the folder it is started in, and runs the
 * scripts that the first one names. That folder is often the one with downloaded prints.
 */
const ONLY_ITSELF = ['--no-compile-autoload-bunfig', '--no-compile-autoload-dotenv'];

const packageDir = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(packageDir, 'dist');

function fail(message: string): never {
  console.error(`build: ${message}`);
  process.exit(1);
}

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  if (at < 0) return undefined;
  const value = process.argv[at + 1];
  if (value === undefined) fail(`${name} needs a value.`);
  return value;
}

function chosenTargets(): string[] {
  const value = option('--targets');
  if (value === undefined) return [...TARGETS];
  if (value === 'none') return [];
  const names = value.split(',');
  for (const name of names) {
    if (!(TARGETS as readonly string[]).includes(name)) fail(`"${name}" is not a target. Targets: ${TARGETS.join(', ')}`);
  }
  return names;
}

const webDist = resolve(option('--web-dist') ?? fileURLToPath(new URL('../../../apps/web/dist/', import.meta.url)));

/** The module that replaces src/web-assets.ts in the bundle: the same export, with the files inside it. */
function embeddedWebAssets(): string {
  const index = join(webDist, 'index.html');
  if (!existsSync(index)) fail(`${webDist} has no index.html. Run "pnpm --filter @u1-hush/web build" first.`);
  if (!existsSync(join(webDist, '_headers'))) fail(`${webDist} has no _headers file, which "hush ui" needs for its security policy.`);
  // The same test `hush ui` makes when it starts: a release must not carry a page that cannot reach the printer.
  if (/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy/i.test(readFileSync(index, 'utf8'))) {
    fail(`${index} sets a Content-Security-Policy in the page. Build the web app again from the current source.`);
  }
  const files: Record<string, string> = {};
  for (const entry of readdirSync(webDist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path.slice(webDist.length + 1).replaceAll('\\', '/')] = readFileSync(path).toString('base64');
  }
  return [
    `const FILES: Record<string, string> = ${JSON.stringify(files)};`,
    'export function loadWebAssets(): Map<string, Uint8Array> {',
    "  return new Map(Object.entries(FILES).map(([path, data]) => [path, new Uint8Array(Buffer.from(data, 'base64'))]));",
    '}',
    '',
  ].join('\n');
}

/** The same for src/preset-assets.ts, which reads the preset files of the repository. */
function embeddedPresets(): string {
  const files = [...loadPresetFiles()];
  if (files.length === 0) fail('presets/ has no presets.');
  return `const FILES: Array<[string, string]> = ${JSON.stringify(files)};\nexport function loadPresetFiles(): Map<string, string> {\n  return new Map(FILES);\n}\n`;
}

const targets = chosenTargets();
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const bundle = await Bun.build({
  entrypoints: [join(packageDir, 'src', 'main.ts')],
  target: 'node',
  format: 'esm',
  // Only there when Bun runs it; window.ts asks before it looks.
  external: ['bun:ffi'],
  plugins: [
    {
      name: 'embed-files',
      setup(build) {
        build.onLoad({ filter: /[\\/]src[\\/]web-assets\.ts$/ }, () => ({ contents: embeddedWebAssets(), loader: 'ts' }));
        build.onLoad({ filter: /[\\/]src[\\/]preset-assets\.ts$/ }, () => ({ contents: embeddedPresets(), loader: 'ts' }));
      },
    },
  ],
});
if (!bundle.success || bundle.outputs.length !== 1) {
  for (const log of bundle.logs) console.error(log);
  fail('the bundle did not build.');
}
// The source's first line asks for bun; the bundle is the file for Node.
const code = (await (bundle.outputs[0] as Blob).text()).replace(/^#!.*\r?\n/, '');
const bundlePath = join(outDir, 'hush.mjs');
writeFileSync(bundlePath, `#!/usr/bin/env node\n${code}`);

const made = ['hush.mjs'];
for (const target of targets) {
  const name = `hush-${target}${target.startsWith('windows') ? '.exe' : ''}`;
  const compile = Bun.spawnSync(['bun', 'build', '--compile', ...ONLY_ITSELF, `--target=bun-${target}`, bundlePath, '--outfile', join(outDir, name)], {
    cwd: packageDir,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (compile.exitCode !== 0 || !existsSync(join(outDir, name))) fail(`bun could not compile ${name}.`);
  made.push(name);
}

const sums = made.map((name) => `${createHash('sha256').update(readFileSync(join(outDir, name))).digest('hex')}  ${name}`);
writeFileSync(join(outDir, 'SHA256SUMS'), `${sums.join('\n')}\n`);

for (const name of made) {
  const size = statSync(join(outDir, name)).size;
  console.log(`${name.padEnd(28)} ${(size / (1024 * 1024)).toFixed(1).padStart(7)} MB`);
}
console.log(`SHA256SUMS written for ${made.length} files in ${outDir}`);
