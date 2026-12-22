/**
 * End-to-end check of the meter page in real Chrome, with a simulated microphone.
 *
 *   pnpm --filter @u1-hush/acoustics e2e:meter -- --out <folder>
 *
 * What it does:
 *  1. builds the web app into <folder>/dist and serves it on http://127.0.0.1:5181;
 *  2. writes two sound files from one short A/B plan: noise whose quiet blocks are
 *     exactly 5 dB below the normal ones, and noise with no difference at all;
 *  3. starts one headless Chrome per file, with the file as the microphone
 *     (--use-fake-device-for-media-stream --use-file-for-fake-audio-capture);
 *  4. opens the meter link with the plan, on a 360 px wide phone screen, and taps
 *     through the whole flow: check, start, "the first layer is starting" when the sound
 *     starts, a second tap at a later layer, automatic end;
 *  5. checks that the page reports the known difference, says "no clear difference" for
 *     the file without one, copies a result whose code reads back to the same figure,
 *     downloads the data and opens it again to the same figure;
 *  6. opens the sample result, in dark and light, and records two short prints
 *     without a plan, which must come out as "cannot tell" (each is under a minute).
 *
 * Screenshots of every step stay in <folder>/shots. Everything else is deleted.
 * Exit code 0 only if every check passed.
 *
 * What it cannot show: how a real phone's browser treats the microphone, how a real
 * printer sounds, or what happens when a phone locks its screen. The plan here has
 * blocks of 8 to 22 s so a run takes minutes; the page analyses such a plan with guards
 * scaled to its blocks (`abOptionsForPlan`), where a real plan of 90 s blocks gets the defaults.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeResult, encodePlan, importRecording, makeTestPlan, planAmbiguity, planNoise, type PlanTimeline } from '../src/index.js';

const PORT = 5181;
const SAMPLE_RATE = 48000;
const TRUE_DIFFERENCE_DB = -5;
const TOLERANCE_DB = 0.5;
/** Idle noise before the first block. The stream opens at the check, so part of it passes before recording starts. */
const LEAD_SECONDS = 25;
const STRETCH = 1.03;

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const out = resolve(arg('--out') ?? join(tmpdir(), `hush-meter-e2e-${process.pid}`));
const shots = join(out, 'shots');
mkdirSync(shots, { recursive: true });

function findChrome(): string {
  const given = arg('--chrome') ?? process.env.CHROME;
  const candidates = [
    given,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  for (const c of candidates) if (c && existsSync(c)) return c;
  throw new Error('Chrome not found. Pass --chrome <path>.');
}

// ── Sound files ───────────────────────────────────────────────────────────

function writeWav(path: string, plan: PlanTimeline, quietRms: number, tailSeconds: number): number {
  const chunks = [...planNoise({ plan, sampleRate: SAMPLE_RATE, leadSeconds: LEAD_SECONDS, stretch: STRETCH, tailSeconds, normalRms: 0.1, quietRms, idleRms: 0.003, seed: 21 })];
  const samples = chunks.reduce((n, c) => n + c.length, 0);
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); // PCM
  bytes.writeUInt16LE(1, 22); // mono
  bytes.writeUInt32LE(SAMPLE_RATE, 24);
  bytes.writeUInt32LE(SAMPLE_RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  let at = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      bytes.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(chunk[i]! * 32767))), at);
      at += 2;
    }
  }
  writeFileSync(path, bytes);
  return samples / SAMPLE_RATE;
}

// ── Static server ─────────────────────────────────────────────────────────

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

function serve(root: string): Promise<Server> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    let file = join(root, path === '/' ? 'index.html' : path);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(PORT, '127.0.0.1', () => ok(server)));
}

// ── Chrome DevTools Protocol, just enough of it ───────────────────────────

class Cdp {
  private next = 1;
  private readonly waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private readonly listeners: ((method: string, params: any) => void)[] = [];

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.waiting.has(msg.id)) {
        const w = this.waiting.get(msg.id)!;
        this.waiting.delete(msg.id);
        if (msg.error) w.fail(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
        else w.ok(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners) l(msg.method, msg.params);
      }
    });
  }

  static connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    return new Promise((ok, fail) => {
      ws.addEventListener('open', () => ok(new Cdp(ws)));
      ws.addEventListener('error', () => fail(new Error(`cannot connect to ${url}`)));
    });
  }

  send<T = any>(method: string, params: object = {}): Promise<T> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }));
  }

  on(listener: (method: string, params: any) => void): void {
    this.listeners.push(listener);
  }

  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Browser {
  process: ChildProcess;
  browser: Cdp;
  page: Cdp;
  errors: string[];
  profile: string;
}

async function launch(chrome: string, wav: string, name: string): Promise<Browser> {
  const profile = join(out, `profile-${name}`);
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const proc = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}%noloop`,
      '--window-size=360,780',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const [port, path] = readFileSync(portFile, 'utf8').split('\n');
  const browser = await Cdp.connect(`ws://127.0.0.1:${port}${path}`);
  const targets: { type: string; webSocketDebuggerUrl: string }[] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = await Cdp.connect(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  const errors: string[] = [];
  page.on((method, params) => {
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a: any) => a.value ?? a.description).join(' '));
    if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(`${params.entry.source}: ${params.entry.text}`);
  });
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await browser.send('Browser.grantPermissions', { origin: `http://127.0.0.1:${PORT}`, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  return { process: proc, browser, page, errors, profile };
}

async function evaluate<T>(page: Cdp, expression: string): Promise<T> {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value as T;
}

async function waitFor(page: Cdp, expression: string, what: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await evaluate<boolean>(page, `Boolean(${expression})`)) return;
    await sleep(250);
  }
  throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${what}`);
}

const hasText = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

/** Taps a button or label by its text, as a finger would: a real pointer event at its centre. */
async function tap(page: Cdp, text: string): Promise<void> {
  const box = await evaluate<{ x: number; y: number } | null>(
    page,
    `(() => {
      const el = [...document.querySelectorAll('button, label')].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`,
  );
  if (!box) throw new Error(`no enabled button "${text}" on the page`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
}

async function shot(page: Cdp, name: string, fullPage = true): Promise<string> {
  const metrics = await page.send('Page.getLayoutMetrics');
  const height = fullPage ? Math.ceil(metrics.cssContentSize.height) : 780;
  const { data } = await page.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: fullPage,
    clip: { x: 0, y: fullPage ? 0 : metrics.cssVisualViewport.pageY, width: 360, height, scale: 1 },
  });
  const path = join(shots, `${name}.png`);
  writeFileSync(path, Buffer.from(data, 'base64'));
  return path;
}

async function scrollTo(page: Cdp, selector: string): Promise<void> {
  await evaluate(page, `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`);
  await sleep(200);
}

// ── One case ──────────────────────────────────────────────────────────────

interface CaseResult {
  name: string;
  trust: string;
  figure: number | null;
  visibleFigure: string;
  interval: string;
  offsetText: string;
  copied: string;
  reopenedFigure: string;
  checks: string[];
  failures: string[];
}

async function runCase(chrome: string, name: string, wav: string, url: string, plan: PlanTimeline, stopAfterSeconds: number, expectDifference: boolean): Promise<CaseResult> {
  const b = await launch(chrome, wav, name);
  const { page } = b;
  const res: CaseResult = { name, trust: '', figure: null, visibleFigure: '', interval: '', offsetText: '', copied: '', reopenedFigure: '', checks: [], failures: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  try {
    await page.send('Page.navigate', { url });
    await waitFor(page, hasText('Check the microphone'), 'the meter page', 20_000);
    await shot(page, `${name}-1-place`);

    await tap(page, 'Check the microphone');
    await waitFor(page, `${hasText('The microphone works.')} || ${hasText('cannot measure like this yet')}`, 'the microphone check', 30_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-2-checked`, false);
    check(await evaluate<boolean>(page, hasText('The microphone works.')), 'microphone check passed');

    await tap(page, 'Start the meter');
    await waitFor(page, hasText('The first layer is starting'), 'the recording to start', 15_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-3-waiting`, false);
    // What an owner sees, the script hears: the level jumps when the print's sound begins.
    await waitFor(page, `parseFloat((document.querySelector('.hm-level__value')?.innerText ?? '-99').replace('\u2212', '-')) > -35`, 'the first layer to be heard', 60_000);
    const firstLayerAt = Date.now();
    await tap(page, 'The first layer is starting');
    await sleep(15_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-4-recording`, false);
    const live = await evaluate<string>(page, `document.querySelector('.hm-facts--live')?.innerText ?? ''`);
    check(/block \d+ of \d+/.test(live), `live view names the block printing now (${live.split('\n').slice(2, 4).join(': ')})`);
    const level = await evaluate<string>(page, `document.querySelector('.hm-level__value')?.innerText ?? ''`);
    check(/\d/.test(level), `live level shown (${level.replace(/\s+/g, ' ')})`);

    const later = plan.segments.find((s) => s.start >= plan.totalSeconds / 2)!;
    const button = `Layer ${later.layer} is starting`;
    check(await evaluate<boolean>(page, hasText(button)), `a second tap is offered at layer ${later.layer}, in the later half of the print`);
    await sleep(Math.max(0, firstLayerAt + 1000 * STRETCH * later.start - Date.now()));
    await tap(page, button);
    await waitFor(page, hasText('Timed twice.'), 'the second tap to register', 5_000);

    await waitFor(page, `document.querySelector('[data-trust]')`, 'the automatic end and the result', (stopAfterSeconds + 120) * 1000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-5-result`);
    res.trust = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.trust`);
    const figure = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure`);
    res.figure = figure === '' ? null : Number(figure);
    res.visibleFigure = await evaluate<string>(page, `document.querySelector('.hm-figure__value').innerText`);
    res.interval = await evaluate<string>(page, `document.querySelector('.hm-figure__ci')?.innerText ?? ''`);
    res.offsetText = await evaluate<string>(page, `[...document.querySelectorAll('.hm-facts > div')].map((d) => d.innerText.replace(/\\n/g, ': ')).join(' | ')`);

    if (expectDifference) {
      check(res.trust !== 'none', `a figure is shown (trust: ${res.trust})`);
      check(res.figure !== null && Math.abs(res.figure - TRUE_DIFFERENCE_DB) <= TOLERANCE_DB, `figure ${res.figure} dB within ${TOLERANCE_DB} dB of the true ${TRUE_DIFFERENCE_DB} dB`);
      check(res.figure !== null && res.visibleFigure.replace('\u2212', '-').startsWith(res.figure.toFixed(1)), `visible figure "${res.visibleFigure}" matches`);
    } else {
      check(res.figure !== null && Math.abs(res.figure) <= TOLERANCE_DB, `figure ${res.figure} dB within ${TOLERANCE_DB} dB of no difference`);
      check(await evaluate<boolean>(page, hasText('No clear difference.')), 'page says "No clear difference"');
    }

    await tap(page, 'Copy result');
    await waitFor(page, hasText('Copied.'), 'the copy confirmation', 5_000);
    res.copied = await evaluate<string>(page, 'navigator.clipboard.readText()');
    const decoded = decodeResult(res.copied);
    check(decoded.trust === res.trust, `copied code reads back with trust "${decoded.trust}"`);
    check(decoded.difference !== null && Math.abs(decoded.difference.db - res.figure!) < 0.006, `copied code reads back to ${decoded.difference?.db.toFixed(2)} dB`);
    check(res.copied.includes('Timing: tapped by the owner') && decoded.alignment?.ratio === null, 'copied text and code say the blocks were timed by tap');

    const downloads = join(out, `downloads-${name}`);
    mkdirSync(downloads, { recursive: true });
    await b.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await tap(page, 'Download data');
    let saved: string | undefined;
    for (let i = 0; i < 40 && !saved; i++) {
      await sleep(250);
      saved = readdirSync(downloads).find((f) => f.endsWith('.json'));
    }
    if (!saved) throw new Error('no file was downloaded');
    const text = readFileSync(join(downloads, saved), 'utf8');
    const recording = importRecording(text);
    check(!/"samples"|"pcm"|"audio"/i.test(text) && recording.levels.length > 1000, `download ${saved} holds ${recording.levels.length} levels and no audio (${Math.round(text.length / 1024)} kB)`);
    // The fallback would measure too, so only this shows that the site's security policy lets the audio-thread tap load.
    check(recording.processor === 'worklet', `captured through the AudioWorklet tap (processor: ${recording.processor})`);
    check(recording.agcActive === false && recording.noiseSuppressionActive === false, 'browser confirmed gain control and noise suppression off');
    check(recording.gaps.length === 0, `no gaps in the capture (${recording.gaps.map((g) => `${g.seconds.toFixed(1)} s at ${g.atSeconds.toFixed(0)} s`).join(', ') || 'none'})`);

    const input = await page.send('DOM.getDocument', { depth: 0 }).then(({ root }) =>
      page.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' }),
    );
    await page.send('DOM.setFileInputFiles', { nodeId: input.nodeIds[input.nodeIds.length - 1], files: [join(downloads, saved)] });
    await waitFor(page, `document.querySelectorAll('[data-trust]').length === 2`, 'the reopened recording', 10_000);
    res.reopenedFigure = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure`);
    check(res.reopenedFigure === figure, `reopened file gives the same result (${res.reopenedFigure || 'no figure'})`);
    await scrollTo(page, '.hm-panel');
    await shot(page, `${name}-6-reopened`, false);

    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, `${name}-failed`).catch(() => undefined);
  } finally {
    b.page.close();
    b.browser.close();
    b.process.kill();
  }
  return res;
}

async function runSample(chrome: string, wav: string): Promise<{ checks: string[]; failures: string[] }> {
  const b = await launch(chrome, wav, 'sample');
  const checks: string[] = [];
  const failures: string[] = [];
  try {
    await b.page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(b.page, hasText('Compare two prints'), 'the meter page without a plan', 20_000);
    await shot(b.page, 'noplan-1-page');
    await tap(b.page, 'See a sample result');
    await waitFor(b.page, `document.querySelector('[data-simulated="yes"]')`, 'the sample result', 10_000);
    await shot(b.page, 'noplan-2-sample-dark');
    await b.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(300);
    await shot(b.page, 'noplan-3-sample-light');
    const text = await evaluate<string>(b.page, `document.querySelector('[data-simulated]').innerText`);
    (text.includes('Simulated recording. Not a printer.') ? checks : failures).push('sample is labelled "Simulated recording. Not a printer."');
    const sampleFigure = await evaluate<string>(b.page, `document.querySelector('[data-simulated]').dataset.figure`);
    (sampleFigure !== '' ? checks : failures).push(`sample shows what a measured result looks like (${sampleFigure || 'no figure'})`);
    const copyButtons = await evaluate<number>(b.page, `[...document.querySelectorAll('[data-simulated] button')].filter((x) => x.textContent.includes('Copy')).length`);
    (copyButtons === 0 ? checks : failures).push('sample offers nothing to copy or download');

    // Two recordings without a plan. Under a minute each, so the honest answer is "cannot tell".
    await tap(b.page, 'Close');
    await b.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    for (const slot of ['Normal print', 'Quiet print']) {
      await tap(b.page, 'Record');
      await waitFor(b.page, `document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording`, 15_000);
      await sleep(12_000);
      if (slot === 'Normal print') await shot(b.page, 'noplan-4-compare-recording', false);
      await tap(b.page, 'Stop');
      await waitFor(b.page, `!document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording to stop`, 10_000);
    }
    await tap(b.page, 'Record 20 s');
    await waitFor(b.page, `[...document.querySelectorAll('.hm-slot__filled')].length === 3`, 'the room recording to stop by itself', 40_000);
    await shot(b.page, 'noplan-5-compare-ready', false);
    await tap(b.page, 'Compare');
    await waitFor(b.page, `document.querySelector('[data-trust]')`, 'the comparison', 10_000);
    await scrollTo(b.page, '.hm-panel');
    await shot(b.page, 'noplan-6-compare-result');
    const compared = await evaluate<{ trust: string; text: string }>(
      b.page,
      `({ trust: document.querySelector('[data-trust]').dataset.trust, text: document.querySelector('[data-trust]').innerText })`,
    );
    (compared.trust === 'none' && compared.text.includes('under a minute') ? checks : failures).push(
      `two 12 s recordings compared: "cannot tell", recordings too short (trust: ${compared.trust})`,
    );
    (b.errors.length === 0 ? checks : failures).push(`no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    await shot(b.page, 'noplan-failed').catch(() => undefined);
  } finally {
    b.page.close();
    b.browser.close();
    b.process.kill();
  }
  return { checks, failures };
}

// ── Main ──────────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  const chrome = findChrome();
  const dist = join(out, 'dist');
  console.log(`Building the web app into ${dist}`);
  const build = spawnSync('pnpm', ['--filter', '@u1-hush/web', 'exec', 'vite', 'build', '--outDir', dist, '--emptyOutDir'], { cwd: repo, stdio: 'inherit', shell: true });
  if (build.status !== 0) throw new Error('build failed');

  const plan = makeTestPlan({ blocks: 12, minSeconds: 8, maxSeconds: 22, seed: 5 });
  plan.segments.forEach((s, i) => (s.layer = 1 + 4 * i));
  if (planAmbiguity(plan).regular) throw new Error('test plan is too regular');
  const stopAfter = Math.ceil(plan.totalSeconds * 1.15 + 60);
  // Long enough that the file is still playing when the page stops by itself.
  const tail = 30 + stopAfter - STRETCH * plan.totalSeconds;
  const wavs = { difference: join(out, 'difference.wav'), none: join(out, 'none.wav') };
  const seconds = writeWav(wavs.difference, plan, 0.1 * Math.pow(10, TRUE_DIFFERENCE_DB / 20), tail);
  writeWav(wavs.none, plan, 0.1, tail);
  console.log(`Plan: ${plan.segments.length} blocks, ${plan.totalSeconds} s; sound files ${seconds.toFixed(0)} s each; the page stops ${stopAfter} s after the print mark`);

  const server = await serve(dist);
  const url = `http://127.0.0.1:${PORT}/#/meter?plan=${encodeURIComponent(encodePlan(plan))}`;
  try {
    const [difference, none] = await Promise.all([
      runCase(chrome, 'difference', wavs.difference, url, plan, stopAfter, true),
      runCase(chrome, 'none', wavs.none, url, plan, stopAfter, false),
    ]);
    const sample = await runSample(chrome, wavs.none);
    let failed = 0;
    for (const r of [difference, none]) {
      console.log(`\n${r.name}: trust ${r.trust}, figure ${r.figure ?? 'none'}, shown "${r.visibleFigure}" ${r.interval}`);
      console.log(`  ${r.offsetText}`);
      for (const c of r.checks) console.log(`  ok    ${c}`);
      for (const f of r.failures) console.log(`  FAIL  ${f}`);
      failed += r.failures.length;
    }
    console.log('\nsample:');
    for (const c of sample.checks) console.log(`  ok    ${c}`);
    for (const f of sample.failures) console.log(`  FAIL  ${f}`);
    failed += sample.failures.length;
    console.log(`\nScreenshots: ${shots}`);
    console.log(failed === 0 ? 'All checks passed.' : `${failed} check(s) failed.`);
    return failed === 0 ? 0 : 1;
  } finally {
    server.close();
    await sleep(1000);
    for (const entry of readdirSync(out)) if (entry !== 'shots') rmSync(join(out, entry), { recursive: true, force: true });
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
