/** Chrome and a small server for the scripts that photograph the site and the cards. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '../..');
export const dist = join(repo, 'apps/web/dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

export const argument = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};

/** The languages of the site. A picture in another than English has it in its name. */
export const SPOKEN = ['en', 'de', 'zh'] as const;
type Spoken = (typeof SPOKEN)[number];
export const named = (picture: string, language: Spoken): string => (language === 'en' ? picture : `${picture}-${language}`);

interface View {
  width: number;
  height: number;
  scale: number;
  scheme?: 'dark' | 'light';
  mobile?: boolean;
}

/** `microphone` is the sound file that stands in for a microphone, inside `work`. */
export async function openStage(work: string, microphone?: string) {
  mkdirSync(work, { recursive: true });
  const bundle = await Bun.build({ entrypoints: [join(here, 'scene.ts')], target: 'browser' });
  const scene = await bundle.outputs[0]!.text();

  // The site is at /, this repository at /repo/, the work folder at /work/.
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    if (path === '/repo/docs/media/scene.js') return void res.writeHead(200, { 'content-type': TYPES['.js'] }).end(scene);
    const file = path.startsWith('/repo/') ? join(repo, path.slice(6)) : path.startsWith('/work/') ? join(work, path.slice(6)) : join(dist, path === '/' ? 'index.html' : path);
    if (!existsSync(file) || statSync(file).isDirectory()) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port: at } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${at}`;
  /** The same server under a name, where the site behaves as the hosted one: on 127.0.0.1 it takes itself for `hush ui`. */
  const hosted = `http://hush.example:${at}`;

  /** Another one, when a second stage runs on this computer. */
  const port = argument('--port') ?? '9333';
  const chrome = argument('--chrome') ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const sound = microphone ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${join(work, microphone)}`] : [];
  spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(work, 'profile')}`, '--force-color-profile=srgb', '--hide-scrollbars', '--host-resolver-rules=MAP hush.example 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${hosted}`, ...sound, 'about:blank'], { stdio: 'ignore' });
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  let ws: WebSocket | undefined;
  for (let i = 0; i < 200 && !ws; i++) {
    await sleep(200);
    try {
      const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
      const socket = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
      await new Promise((ok, no) => ((socket.onopen = ok), (socket.onerror = no)));
      ws = socket;
    } catch {
      // Chrome is still starting.
    }
  }
  if (!ws) throw new Error('Chrome did not start');
  const socket = ws;
  let next = 1;
  const waiting = new Map<number, (v: any) => void>();
  socket.onmessage = (event) => {
    const m = JSON.parse(String(event.data));
    // The meter asks before one leaves it while it listens.
    if (m.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true });
    waiting.get(m.id)?.(m.result ?? m);
    waiting.delete(m.id);
  };
  const send = (method: string, params: object = {}): Promise<any> =>
    new Promise((ok) => {
      waiting.set(next, ok);
      socket.send(JSON.stringify({ id: next++, method, params }));
    });
  const run = async (expression: string): Promise<any> => {
    const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
    return answer.result?.value;
  };
  /** Waits until the page answers yes. A fixed wait is too short when the computer is busy. */
  const until = async (expression: string, what: string): Promise<void> => {
    for (let i = 0; i < 300; i++) {
      if (await run(`Boolean(${expression})`)) return;
      await sleep(100);
    }
    throw new Error(`Not within 30 seconds: ${what}`);
  };
  await send('Page.enable');
  // Pictures have 24-hour times, whatever this computer is set to.
  await send('Emulation.setLocaleOverride', { locale: argument('--locale') ?? 'en-GB' });

  let width = 0;
  return {
    run,
    sleep,
    until,
    local: origin,
    hosted,
    view: async (v: View): Promise<void> => {
      width = v.width;
      await send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: v.mobile ?? false });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v.scheme ?? 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    },
    /** Stops the page's clock at this time today, so that a picture of the tool always tells the same story. */
    stopClock: (time: string): Promise<void> =>
      send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { const Real = Date; const [h, m] = ${JSON.stringify(time)}.split(':').map(Number); const at = new Real().setHours(h, m, 0, 0);
          globalThis.Date = class extends Real { constructor(...given) { given.length ? super(...given) : super(at); } static now() { return at; } }; })()`,
      }),
    /** The language that pages opened from now on are in. */
    speak: (language: Spoken): Promise<void> =>
      send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('hush-language', '${language}') } catch {}` }),
    /** The mouse: 'move', 'down' or 'up' at a point of the window. */
    mouse: (what: 'move' | 'down' | 'up', x: number, y: number, held = false): Promise<void> =>
      send('Input.dispatchMouseEvent', {
        type: { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased' }[what],
        x,
        y,
        button: what === 'move' && !held ? 'none' : 'left',
        buttons: held || what === 'down' ? 1 : 0,
        clickCount: 1,
      }),
    /** Opens the four-colour sample on the tool page and waits until its quiet file is made. */
    openSample: async (): Promise<void> => {
      await until(`document.querySelector('.sample-button')`, 'the tool page is there');
      await run(`document.querySelector('.sample-button').click()`);
      await until(`document.querySelector('.tonight__get button')?.dataset.fresh === 'true'`, 'the sample is planned');
    },
    /** The choice "Only in quiet hours", in any language. */
    quietHours: (): Promise<void> => run(`document.querySelectorAll('input[name$="-when"]')[1].click()`),
    /**
     * By way of an empty page, so that an address that differs only in its hash starts afresh. The meter asks before
     * one leaves it, which delays the empty page: asked for too early, the next one is lost.
     */
    open: async (path: string, wait: number, site = origin): Promise<void> => {
      await send('Page.navigate', { url: 'about:blank' });
      await until(`location.href === 'about:blank'`, 'the last page is left');
      await send('Page.navigate', { url: `${site}${path}` });
      await until(`location.href === ${JSON.stringify(`${site}${path}`)} && document.readyState === 'complete'`, `${path} is open`);
      await sleep(wait);
      await run('document.fonts.ready.then(() => 0)');
    },
    click: async (words: string): Promise<void> => {
      const target = `[...document.querySelectorAll('button, label')].find((b) => b.textContent.includes(${JSON.stringify(words)}))`;
      await until(target, `something to click says "${words}"`);
      await run(`${target}.click()`);
    },
    shoot: async (path: string, clip?: { x?: number; y: number; width?: number; height: number }): Promise<void> => {
      // The site's header follows the window, so a picture taller than the window has it in the middle.
      if (clip) await run(`document.querySelector('.site-header')?.style.setProperty('visibility', 'hidden')`);
      const { data } = await send('Page.captureScreenshot', {
        ...(path.endsWith('.png') ? { format: 'png' } : path.endsWith('.webp') ? { format: 'webp', quality: 84 } : { format: 'jpeg', quality: 92 }),
        ...(clip ? { captureBeyondViewport: true, clip: { x: 0, width, scale: 1, ...clip } } : {}),
      });
      writeFileSync(path, Buffer.from(data, 'base64'));
    },
    close: async (): Promise<void> => {
      await Promise.race([send('Browser.close'), sleep(2000)]);
      server.close();
      await sleep(500);
    },
  };
}
