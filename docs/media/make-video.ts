/**
 * Renders docs/media/hush-demo.mp4 and docs/media/replay.gif.
 *
 *   pnpm --filter @u1-hush/web build
 *   bun docs/media/make-video.ts --work <empty folder> [--chrome <path>]
 *
 * Needs Chrome and ffmpeg. The replay is the site's own player, moved to each frame's time and
 * photographed, and its sound is the site's own `motorSound`, so the video shows exactly what
 * the page does. The phone picture is the real meter page with the test print's own link; the
 * browser's simulated microphone stands in for a phone's.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeClip } from '../../apps/web/src/player/clip';
import { motorSound } from '../../apps/web/src/player/motion';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const here = fileURLToPath(new URL('.', import.meta.url));
const dist = resolve(here, '../../apps/web/dist');
const work = resolve(arg('--work') ?? 'video-work');
const chrome = arg('--chrome') ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
mkdirSync(join(work, 'frames'), { recursive: true });

const FPS = 25;
const WIDTH = 1280;
const HEIGHT = 720;
const RATE = 16000;

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  const file = path === '/media/phone.png' ? join(work, 'phone.png') : path.startsWith('/media/') ? join(here, path.slice(7)) : join(dist, path === '/' ? 'index.html' : path);
  if (!existsSync(file) || statSync(file).isDirectory()) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(5183, '127.0.0.1');

/** A mono 16-bit sound file. */
function writeWav(name: string, parts: readonly Float32Array[], gain: number): void {
  const samples = parts.reduce((n, p) => n + p.length, 0);
  const wav = Buffer.alloc(44 + 2 * samples);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + 2 * samples, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(2 * RATE, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(2 * samples, 40);
  let at = 44;
  for (const part of parts) for (const v of part) at = wav.writeInt16LE(Math.round(v * gain * 32767), at);
  writeFileSync(join(work, name), wav);
}
// A quiet room for the simulated microphone.
writeWav('room.wav', [Float32Array.from({ length: 20 * RATE }, () => Math.random() * 2 - 1)], 0.004);

const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${join(work, 'profile')}`, '--force-color-profile=srgb', '--hide-scrollbars', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${join(work, 'room.wav')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let ws!: WebSocket;
for (let i = 0; i < 50; i++) {
  await sleep(200);
  try {
    const pages = (await (await fetch('http://127.0.0.1:9333/json')).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
    ws = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
    break;
  } catch {
    // Chrome is still starting.
  }
}
let next = 1;
const waiting = new Map<number, (v: any) => void>();
ws.onmessage = (event) => {
  const m = JSON.parse(String(event.data));
  waiting.get(m.id)?.(m.result ?? m);
  waiting.delete(m.id);
};
const send = (method: string, params: object = {}): Promise<any> =>
  new Promise((ok) => {
    waiting.set(next, ok);
    ws.send(JSON.stringify({ id: next++, method, params }));
  });
const run = async (expression: string): Promise<any> => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
const shoot = async (path: string, clip?: { y: number; height: number }): Promise<void> => {
  const { data } = await send('Page.captureScreenshot', { format: path.endsWith('.png') ? 'png' : 'jpeg', ...(path.endsWith('.png') ? {} : { quality: 92 }), ...(clip ? { captureBeyondViewport: true, clip: { x: 0, width: WIDTH, scale: 1, ...clip } } : {}) });
  writeFileSync(path, Buffer.from(data, 'base64'));
};
const open = async (url: string, wait: number): Promise<void> => {
  await send('Page.navigate', { url: `http://127.0.0.1:5183${url}` });
  await sleep(wait);
};
const ffmpeg = (...args: string[]): void => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { cwd: work, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${r.stderr}`);
};

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1.5, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });

// ── The meter, waiting for the tap ────────────────────────────────────────
const click = (words: string): Promise<any> => run(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(words)}))?.click()`);
await open('/#/test', 2500);
const link = (await run(`document.querySelector('.test-steps__meter a').hash`)) as string;
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 2, mobile: true });
await open(`/?phone${link}`, 1200);
await click('Check the microphone');
await sleep(7500);
await click('Start the meter');
await click('Record anyway');
await sleep(2500);
await run(`document.querySelector('.hm-step--active').scrollIntoView({ block: 'start' })`);
await sleep(400);
await shoot(join(work, 'phone.png'));
await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1.5, mobile: false });

// ── Cards ─────────────────────────────────────────────────────────────────
for (const card of ['intro', 'problem', 'evidence', 'measure', 'end']) {
  await open('/?blank', 50);
  await open(`/media/cards.html#${card}`, 400);
  await shoot(join(work, `${card}.png`));
}

// ── The replay, photographed at every frame ───────────────────────────────
await open('/', 1500);
await run(`(() => {
  const style = document.createElement('style');
  style.textContent = \`
    .player { position: fixed; inset: 0; z-index: 90; background: radial-gradient(1200px 700px at 85% -10%, #1b2140 0%, #080b16 60%); max-width: none; padding: 70px 110px 0; gap: 8px; }
    .player__lanes { gap: 60px; } .player__name { font-size: 26px; } .player__canvas { aspect-ratio: auto; height: 500px; width: 500px; margin: 0 auto; }
    .player__readout { flex-direction: row; justify-content: space-between; width: 500px; margin: 4px auto 0; } .player__name { width: 500px; margin: 0 auto 6px; }
    .player__speed { font-size: 30px; } .player__tone { font-size: 24px; }
    .player__controls, .player__note { display: none; } .player__legend { position: fixed; left: 110px; bottom: 16px; font-size: 18px; }
    #head, #foot { z-index: 91; } #head { position: fixed; left: 110px; right: 110px; top: 18px; display: flex; justify-content: space-between; align-items: baseline; font-size: 30px; font-weight: 700; }
    #head span { font-size: 20px; font-weight: 400; color: #f2d49b; } #foot { position: fixed; right: 110px; bottom: 14px; font-size: 18px; color: #aeb7cc; }
  \`;
  document.head.append(style);
  document.body.insertAdjacentHTML('beforeend', '<div id="head"><div>The same print, the same path</div><span></span></div><div id="foot">Motor tones worked out from the plan. Not a recording.</div>');
  window.at = (t) => { const s = document.querySelector('.player__seek'); s.max = '99'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, String(t)); s.dispatchEvent(new Event('input', { bubbles: true })); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
})()`);
const bytes = readFileSync(join(dist, 'samples/clip.bin'));
const pair = decodeClip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
const passes = [
  { side: 'before' as const, label: '♪ You hear: as sliced', seconds: Math.ceil(pair.before.duration) },
  { side: 'after' as const, label: '♪ You hear: Night', seconds: 13 },
];
let frame = 0;
const sound: Float32Array[] = [];
for (const pass of passes) {
  await run(`document.querySelector('#head span').textContent = ${JSON.stringify(pass.label)}`);
  for (let i = 0; i < pass.seconds * FPS; i++) {
    await run(`at(${(i / FPS).toFixed(3)})`);
    await shoot(join(work, 'frames', `${String(frame++).padStart(5, '0')}.jpg`));
  }
  const part = new Float32Array(pass.seconds * RATE);
  part.set(motorSound(pair[pass.side], RATE).slice(0, part.length));
  sound.push(part);
}
writeWav('motors.wav', sound, 0.5);

// ── The result page, one tall picture to pan over ─────────────────────────
// A new address, not only a new hash, so that the page starts afresh.
await open('/?result#/quiet', 1200);
await run(`document.querySelector('.sample-button').click()`);
await sleep(3500);
const { top, height } = (await run(`(() => { const r = document.querySelector('.headline').getBoundingClientRect(); return { top: r.top + scrollY - 30, height: document.querySelector('.replay__layer').getBoundingClientRect().top - r.top }; })()`)) as { top: number; height: number };
await shoot(join(work, 'result.png'), { y: top, height: Math.max(HEIGHT + 200, height) });
await send('Browser.close');
server.close();
await sleep(500);

// ── Put together ──────────────────────────────────────────────────────────
const out = ['-r', String(FPS), '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '1', '-b:a', '96k'];
const quiet = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono'];
const still = (name: string, seconds: number): void =>
  ffmpeg('-loop', '1', '-t', String(seconds), '-i', `${name}.png`, ...quiet, '-shortest', '-vf', `scale=${WIDTH}:${HEIGHT}:flags=lanczos,fade=t=in:d=0.3,fade=t=out:st=${seconds - 0.3}:d=0.3`, ...out, `${name}.mp4`);
still('intro', 3);
still('problem', 6);
ffmpeg('-framerate', String(FPS), '-i', 'frames/%05d.jpg', '-i', 'motors.wav', '-shortest', '-vf', `scale=${WIDTH}:${HEIGHT}:flags=lanczos`, ...out, 'replay.mp4');
const font = "fontfile='C\\:/Windows/Fonts/segoeuib.ttf'";
writeFileSync(join(work, 'caption.txt'), 'Drop a sliced file, and see what quiet costs before you print');
ffmpeg('-loop', '1', '-t', '10', '-i', 'result.png', ...quiet, '-shortest', '-vf', `scale=${WIDTH}:-1:flags=lanczos,crop=${WIDTH}:${HEIGHT}:0:'(ih-${HEIGHT})*min(1,max(0,(t-2.5)/5.5))',drawbox=x=0:y=ih-62:w=iw:h=62:color=black@0.75:t=fill,drawtext=${font}:textfile=caption.txt:fontsize=28:fontcolor=white:x=(w-text_w)/2:y=h-46,fade=t=in:d=0.3,fade=t=out:st=9.7:d=0.3`, ...out, 'result.mp4');
still('evidence', 6);
still('measure', 8);
still('end', 5);
const parts = ['intro', 'problem', 'replay', 'result', 'evidence', 'measure', 'end'];
ffmpeg(...parts.flatMap((p) => ['-i', `${p}.mp4`]), '-filter_complex', `${parts.map((_, i) => `[${i}:v]setsar=1[v${i}];`).join('')}${parts.map((_, i) => `[v${i}][${i}:a]`).join('')}concat=n=${parts.length}:v=1:a=1[v][a]`, '-map', '[v]', '-map', '[a]', '-r', String(FPS), '-c:v', 'libx264', '-crf', '27', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', '-b:a', '80k', '-movflags', '+faststart', 'hush-demo.mp4');
// The first pass only, small enough for a forum post, where a GIF plays by itself.
ffmpeg('-framerate', String(FPS), '-i', 'frames/%05d.jpg', '-t', '16', '-vf', 'fps=12,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none', 'replay.gif');
for (const file of ['hush-demo.mp4', 'replay.gif']) {
  copyFileSync(join(work, file), join(here, file));
  console.log(`${file}: ${(statSync(join(here, file)).size / 1e6).toFixed(2)} MB`);
}
process.exit(0);
