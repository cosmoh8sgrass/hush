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
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodeClip } from '../../apps/web/src/player/clip';
import { motorSound } from '../../apps/web/src/player/motion';
import { argument, dist, here, openStage } from './stage';

const work = resolve(argument('--work') ?? 'video-work');
mkdirSync(join(work, 'frames'), { recursive: true });

const FPS = 25;
const WIDTH = 1280;
const HEIGHT = 720;
const RATE = 16000;
const INTRO_SECONDS = 5;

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

const ffmpeg = (...args: string[]): void => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { cwd: work, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${r.stderr}`);
};
const frameName = (set: string, i: number): string => join(work, 'frames', `${set}-${String(i).padStart(5, '0')}.jpg`);

const stage = await openStage(work, 'room.wav');
const { run, sleep, until, open, click, shoot } = stage;
const desktop = { width: WIDTH, height: HEIGHT, scale: 1.5 };

// ── The meter, waiting for the tap ────────────────────────────────────────
await stage.view(desktop);
await open('/#/test', 2500);
await until(`document.querySelector('.test-steps__meter a')`, 'the test print has its link');
const link = (await run(`document.querySelector('.test-steps__meter a').hash`)) as string;
await stage.view({ width: 390, height: 844, scale: 2, mobile: true });
await open(`/${link}`, 1200);
await click('Check the microphone');
await sleep(7500);
await click('Start the meter');
await sleep(2500);
await run(`document.querySelector('.hm-step--active').scrollIntoView({ block: 'start' })`);
await sleep(400);
await shoot(join(work, 'phone.png'));

// ── Cards ─────────────────────────────────────────────────────────────────
await stage.view(desktop);
for (const card of ['problem', 'printer', 'evidence', 'measure', 'end']) {
  await open(`/repo/docs/media/cards.html#${card}`, 500);
  await shoot(join(work, `${card}.png`));
}
await open('/repo/docs/media/cards.html#caption', 300);
await shoot(join(work, 'caption.png'), { y: 0, height: 76 });
await open('/repo/docs/media/cards.html#intro', 500);
for (let i = 0; i < INTRO_SECONDS * FPS; i++) {
  await run(`intro(${i / FPS})`);
  await shoot(frameName('intro', i));
}

// ── The replay, photographed at every frame ───────────────────────────────
await open('/', 1500);
await run(`(() => {
  const style = document.createElement('style');
  style.textContent = \`
    /* The page does not draw what is off the screen, and holds what is fixed inside it. */
    * { content-visibility: visible !important; }
    .player { position: fixed; inset: 0; z-index: 90; display: block; background: #080c26; padding: 84px 110px 0; }
    .player__lanes { grid-template-columns: 500px 500px; justify-content: space-between; }
    .player__name { font-size: 24px; } .player__speed { font-size: 28px; } .player__tone { font-size: 20px; }
    .player__side { display: contents; } .player__sound, .player__controls, .player__note { display: none; }
    .player__legend { position: fixed; left: 110px; bottom: 18px; font-size: 18px; } .player__ramp { flex: 0 0 90px; } .player__legend-note { flex-basis: auto; margin-left: 14px; }
    #head, #foot { position: fixed; z-index: 91; left: 110px; right: 110px; }
    #head { top: 22px; display: flex; justify-content: space-between; align-items: baseline; font-size: 34px; font-weight: 500; letter-spacing: -0.035em; }
    #head span { font-size: 24px; color: #ffe9bd; letter-spacing: -0.02em; } #foot { bottom: 18px; text-align: right; font-size: 18px; color: #b4bbe2; }
  \`;
  document.head.append(style);
  document.body.insertAdjacentHTML('beforeend', '<div class="on-night"><div id="head"><div>The same print, the same path</div><span></span></div><div id="foot">Motor tones worked out from the plan. Not a recording.</div></div>');
  window.at = (t) => { const s = document.querySelector('.player__seek'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, String(t)); s.dispatchEvent(new Event('input', { bubbles: true })); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
  document.querySelector('.player__seek').step = 'any';
  if (!document.elementFromPoint(640, 360)?.closest('.player')) throw new Error('The player does not fill the screen.');
})()`);
const bytes = readFileSync(join(dist, 'samples/clip.bin'));
const pair = decodeClip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
const passes = [
  { side: 'before' as const, label: 'You hear: as sliced', seconds: Math.ceil(pair.before.duration) },
  { side: 'after' as const, label: 'You hear: Night', seconds: 13 },
];
let frame = 0;
const sound: Float32Array[] = [];
for (const pass of passes) {
  await run(`document.querySelector('#head span').textContent = ${JSON.stringify(pass.label)}`);
  for (let i = 0; i < pass.seconds * FPS; i++) {
    await run(`at(${(i / FPS).toFixed(3)})`);
    await shoot(frameName('replay', frame++));
  }
  const part = new Float32Array(pass.seconds * RATE);
  part.set(motorSound(pair[pass.side], RATE).slice(0, part.length));
  sound.push(part);
}
writeWav('motors.wav', sound, 0.5);

// ── The tool, used the way an owner would ─────────────────────────────────
await stage.stopClock('21:18');
await stage.view({ width: 1536, height: 864, scale: 1.25 });
await open('/#/quiet', 1200);
await stage.openSample();
await run(`(() => {
  const style = document.createElement('style');
  style.textContent = '.site-header { display: none; } .tonight__inner { padding-top: 20px !important; } #pointer { position: fixed; pointer-events: none; z-index: 99; left: 0; top: 0; width: 30px; filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.5)); }';
  document.head.append(style);
  document.body.insertAdjacentHTML('beforeend', '<svg id="pointer" viewBox="0 0 24 24"><path d="M4 2l15 11.5-6.6.9 3.7 7-3 1.5-3.6-7.1L4 20z" fill="#fff" stroke="#070b36" stroke-width="1.4"/></svg>');
})()`);
const middleOf = (selector: string): Promise<[number, number]> =>
  run(`(() => { const r = ${selector}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
let pointer: [number, number] = [980, 640];
let toolFrame = 0;
const film = async (seconds: number, held: boolean, to = pointer): Promise<void> => {
  const from = pointer;
  const frames = Math.round(seconds * FPS);
  for (let i = 1; i <= frames; i++) {
    const t = i / frames;
    const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    pointer = [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased];
    if (to !== from) await stage.mouse('move', ...pointer, held);
    await run(`new Promise((r) => { document.querySelector('#pointer').style.transform = 'translate(${pointer[0] - 5}px, ${pointer[1] - 3}px)'; requestAnimationFrame(() => requestAnimationFrame(r)); })`);
    await shoot(frameName('tool', toolFrame++));
  }
};
const press = async (): Promise<void> => {
  await stage.mouse('down', ...pointer);
  await stage.mouse('up', ...pointer);
};
await film(1.6, false);
await film(0.8, false, await middleOf(`[...document.querySelectorAll('.timing button, .timing label')].find((e) => e.textContent.includes('Only in quiet hours'))`));
await press();
await film(1.6, false);
await film(0.8, false, await middleOf(`document.querySelector('.handle--night .handle__grip')`));
await stage.mouse('down', ...pointer);
await film(1.5, true, [pointer[0] + 118, pointer[1]]);
await film(1.8, true, [pointer[0] - 150, pointer[1]]);
await stage.mouse('up', ...pointer);
await film(0.9, false);
await film(0.8, false, await middleOf(`[...document.querySelectorAll('.timeline__name')].find((e) => e.textContent.includes('Silent'))`));
await press();
await film(1.4, false);
await film(0.8, false, await middleOf(`document.querySelector('.tonight__get button')`));
await stage.close();

// ── Put together ──────────────────────────────────────────────────────────
const out = ['-r', String(FPS), '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '1', '-b:a', '96k'];
const quiet = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono'];
const fades = (seconds: number): string => `fade=t=in:d=0.3,fade=t=out:st=${seconds - 0.3}:d=0.3`;
const still = (name: string, seconds: number): void =>
  ffmpeg('-loop', '1', '-t', String(seconds), '-i', `${name}.png`, ...quiet, '-shortest', '-vf', `scale=${WIDTH}:${HEIGHT}:flags=lanczos,${fades(seconds)}`, ...out, `${name}.mp4`);
ffmpeg('-framerate', String(FPS), '-i', 'frames/intro-%05d.jpg', ...quiet, '-shortest', '-vf', `scale=${WIDTH}:${HEIGHT}:flags=lanczos,fade=t=out:st=${INTRO_SECONDS - 0.3}:d=0.3`, ...out, 'intro.mp4');
still('problem', 6);
ffmpeg('-framerate', String(FPS), '-i', 'frames/replay-%05d.jpg', '-i', 'motors.wav', '-shortest', '-vf', `scale=${WIDTH}:${HEIGHT}:flags=lanczos`, ...out, 'replay.mp4');
const toolSeconds = toolFrame / FPS;
ffmpeg('-framerate', String(FPS), '-i', 'frames/tool-%05d.jpg', '-loop', '1', '-t', String(toolSeconds), '-i', 'caption.png', ...quiet, '-shortest', '-filter_complex', `[0:v]scale=${WIDTH}:-1:flags=lanczos,crop=${WIDTH}:${HEIGHT}:0:0[page];[1:v]scale=${WIDTH}:76:flags=lanczos[words];[page][words]overlay=0:${HEIGHT - 76},${fades(toolSeconds)}[v]`, '-map', '[v]', '-map', '2:a', ...out, 'tool.mp4');
still('printer', 6);
still('evidence', 6);
still('measure', 8);
still('end', 5);
const parts = ['intro', 'problem', 'replay', 'tool', 'printer', 'evidence', 'measure', 'end'];
ffmpeg(...parts.flatMap((p) => ['-i', `${p}.mp4`]), '-filter_complex', `${parts.map((_, i) => `[${i}:v]setsar=1[v${i}];`).join('')}${parts.map((_, i) => `[v${i}][${i}:a]`).join('')}concat=n=${parts.length}:v=1:a=1[v][a]`, '-map', '[v]', '-map', '[a]', '-r', String(FPS), '-c:v', 'libx264', '-crf', '25', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', '-b:a', '80k', '-movflags', '+faststart', 'hush-demo.mp4');
// The first pass only, small enough for a forum post, where a GIF plays by itself.
ffmpeg('-framerate', String(FPS), '-i', 'frames/replay-%05d.jpg', '-t', '16', '-vf', 'fps=12,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none', 'replay.gif');
for (const file of ['hush-demo.mp4', 'replay.gif']) {
  copyFileSync(join(work, file), join(here, file));
  console.log(`${file}: ${(statSync(join(here, file)).size / 1e6).toFixed(2)} MB`);
}
process.exit(0);
