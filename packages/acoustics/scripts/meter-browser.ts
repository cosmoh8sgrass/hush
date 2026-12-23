/** Chrome with a sound file as its microphone, a small server and the taps: what the meter's end-to-end cases share. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { constants, setPriority, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planNoise, type PlanTimeline } from '../src/index.js';

export const PORT = 5181;
const SAMPLE_RATE = 48000;

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '..', '..', '..');

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export const out = resolve(arg('--out') ?? join(tmpdir(), `hush-meter-e2e-${process.pid}`));
export const shots = join(out, 'shots');
mkdirSync(shots, { recursive: true });

export function findChrome(): string {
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

/** Noise that follows a plan, as a sound file. Returns its length in seconds. */
export function writeWav(path: string, plan: PlanTimeline, options: { quietRms: number; leadSeconds: number; stretch: number; tailSeconds: number; rmsOf?: (level: string) => number | undefined }): number {
  const chunks = [...planNoise({ plan, sampleRate: SAMPLE_RATE, normalRms: 0.1, idleRms: 0.003, seed: 21, ...options })];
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

export function serve(root: string): Promise<Server> {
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

export class Cdp {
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

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Browser {
  process: ChildProcess;
  browser: Cdp;
  page: Cdp;
  errors: string[];
  profile: string;
}

export async function launch(chrome: string, wav: string, name: string): Promise<Browser> {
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
  // The microphone runs in real time. On a computer that is busy with something else it would lose sound a phone never loses.
  const { processInfo } = await browser.send<{ processInfo: { id: number }[] }>('SystemInfo.getProcessInfo');
  for (const { id } of processInfo) {
    try {
      setPriority(id, constants.priority.PRIORITY_HIGH);
    } catch {
      // A helper that has gone already, or a system that does not allow it: the run still counts its gaps.
    }
  }
  const errors: string[] = [];
  page.on((method, params) => {
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a: any) => a.value ?? a.description).join(' '));
    if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(`${params.entry.source}: ${params.entry.text}`);
  });
  // A page that is measuring asks before it is left. Nobody is here to answer, and the case that leaves means it.
  page.on((method) => void (method === 'Page.javascriptDialogOpening' && page.send('Page.handleJavaScriptDialog', { accept: true })));
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await browser.send('Browser.grantPermissions', { origin: `http://127.0.0.1:${PORT}`, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  return { process: proc, browser, page, errors, profile };
}

export async function evaluate<T>(page: Cdp, expression: string): Promise<T> {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value as T;
}

export async function waitFor(page: Cdp, expression: string, what: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await evaluate<boolean>(page, `Boolean(${expression})`)) return;
    await sleep(250);
  }
  throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${what}`);
}

/** The body is missing for a moment after a navigation. */
export const hasText = (text: string) => `(document.body?.innerText ?? '').includes(${JSON.stringify(text)})`;

/** Taps a button, a label or a link by its text (a card by its title), as a finger would: a real pointer event at its centre. */
export async function tap(page: Cdp, text: string): Promise<void> {
  const box = await evaluate<{ x: number; y: number } | null>(
    page,
    `(() => {
      const el = [...document.querySelectorAll('button, label, a, summary')].find((b) => (b.querySelector(':scope > strong') ?? b).textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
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

export async function shot(page: Cdp, name: string, fullPage = true): Promise<string> {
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

export async function scrollTo(page: Cdp, selector: string): Promise<void> {
  await evaluate(page, `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`);
  await sleep(200);
}

/** One case's checks, and the errors that ended it early. */
export interface Report {
  name: string;
  checks: string[];
  failures: string[];
  /** What the page showed, for the log. */
  shown: string[];
}

/** Asks Chrome to quit and waits, because the helpers of a killed one keep its profile folder locked on Windows. */
export async function closeBrowser(b: Browser): Promise<void> {
  const gone = new Promise((ok) => b.process.once('exit', ok));
  void b.browser.send('Browser.close').catch(() => undefined);
  await Promise.race([gone, sleep(5000)]);
  b.page.close();
  b.browser.close();
  if (b.process.exitCode === null) b.process.kill();
}
