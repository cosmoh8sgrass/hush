/** The replay as a short video for a chat or a forum: drawn on a canvas of its own and recorded while it plays. */
import type { ToolWords } from '../i18n/tool';
import { SITE_URL } from '../lib/route';
import { SIDES, type Side, type TracePair } from './clip';
import { inkOf, Lane, viewOf, type Ink, type Paper } from './lane';
import { headAt, motorSource, partOf } from './motion';
import { isWhole, stretchOf } from './stretch';

export interface Film {
  pair: TracePair;
  /** Where the replay stands, seconds. */
  at: number;
  /** The print's name. */
  title: string;
  /** Counted from 1. */
  layer: number;
  layers: number;
  words: ToolWords['video'];
  labels: Record<Side, string>;
  /** Colour key of the level (`--level-…`). */
  afterKey: string;
  /** The side whose motors are heard, and a context that a click has started. */
  sound: { side: Side; context: AudioContext } | null;
}

const WIDTH = 1280;
const HEIGHT = 720;
const EDGE = 40;
const FRAMES = 30;
/** Thin lines on a dark ground need little: about 3 MB for the whole video. */
const VIDEO_BITS = 2_000_000;
const AUDIO_BITS = 96_000;
const SANS = "'Host Grotesk', sans-serif";
/** The two pictures: their top, their size, and where each begins. */
const TOP = 154;
const PAPER: Paper = { width: 580, height: 442, dot: 2 };
const LEFT: Record<Side, number> = { before: EDGE, after: WIDTH - EDGE - PAPER.width };
const MOON = new Path2D('M20.6 5.2a11 11 0 1 0 6.2 16.9A9.2 9.2 0 0 1 20.6 5.2Z');
const SPEAKER = new Path2D('M3 9.5v5h3.6L11.5 19V5L6.6 9.5ZM14.6 8.6a4.8 4.8 0 0 1 0 6.8l1.3 1.3a6.7 6.7 0 0 0 0-9.4ZM17.4 5.8a8.8 8.8 0 0 1 0 12.4l1.3 1.3a10.6 10.6 0 0 0 0-15Z');

/** `text` with its middle left out until it fits: the start and the end of a file name both tell files apart. */
function fitted(g: CanvasRenderingContext2D, text: string, room: number): string {
  let keep = text.length;
  let short = text;
  while (g.measureText(short).width > room && keep > 8) {
    keep--;
    short = `${text.slice(0, Math.ceil(keep / 2)).trimEnd()}…${text.slice(text.length - Math.floor(keep / 2)).trimStart()}`;
  }
  return short;
}

/** The rounded square of one side, as the current path of `g`. */
function frame(g: CanvasRenderingContext2D): void {
  g.beginPath();
  g.roundRect(0, 0, PAPER.width, PAPER.height, 22);
}

/** All that stays the same from frame to frame. */
function backdrop(film: Film, whole: boolean, ink: Ink, token: (name: string) => string, lanes: Record<Side, Lane>): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, '#080c26');
  sky.addColorStop(1, '#1a2680');
  g.fillStyle = sky;
  g.fillRect(0, 0, WIDTH, HEIGHT);
  g.textBaseline = 'alphabetic';

  g.font = `400 34px ${SANS}`;
  g.fillStyle = '#dfe3ff';
  g.textAlign = 'right';
  // Seven seconds are not what a layer of a minute takes, so the picture says what they are of.
  const { words } = film;
  const part = (whole ? words.layer : words.partOfLayer)(film.layer, film.layers);
  g.fillText(part, WIDTH - EDGE, 60);
  const room = WIDTH - 2 * EDGE - g.measureText(part).width - 40;
  g.textAlign = 'left';
  g.fillStyle = '#ffffff';
  g.font = `600 40px ${SANS}`;
  g.fillText(fitted(g, film.title, room), EDGE, 60);

  for (const side of SIDES) {
    const x = LEFT[side];
    g.fillStyle = token(`--level-${side === 'before' ? 'normal' : film.afterKey}`);
    g.beginPath();
    g.roundRect(x, 107, 26, 26, 6);
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = `550 38px ${SANS}`;
    g.fillText(film.labels[side], x + 38, 134);
    if (film.sound?.side === side) {
      g.save();
      g.translate(x + 38 + g.measureText(film.labels[side]).width + 14, 100);
      g.scale(1.7, 1.7);
      g.fillStyle = '#ffeccb';
      g.fill(SPEAKER);
      g.restore();
    }
    g.save();
    g.translate(x, TOP);
    frame(g);
    g.fillStyle = token('--bg-tint');
    g.fill();
    g.strokeStyle = token('--border');
    g.lineWidth = 2;
    g.stroke();
    g.clip();
    // The path ahead, faint: the first frame is the picture a chat shows, and an empty square says nothing.
    g.globalAlpha = 0.16;
    lanes[side].drawPath(g, PAPER, ink);
    g.restore();
  }

  g.fillStyle = '#ffffff';
  g.font = `400 30px ${SANS}`;
  g.fillText(film.sound ? words.calculatedWithTones : words.calculated, EDGE, 644);
  g.font = `400 28px ${SANS}`;
  g.fillStyle = '#c3cbff';
  g.fillText(new URL(SITE_URL).host, EDGE, 688);
  const legend = EDGE + g.measureText(new URL(SITE_URL).host).width + 56;
  g.fillText(words.slow, legend, 688);
  const bar = legend + g.measureText(words.slow).width + 14;
  const ramp = g.createLinearGradient(bar, 0, bar + 150, 0);
  ink.ramp.forEach((colour, i) => ramp.addColorStop(i / 2, `rgb(${colour.join(' ')})`));
  g.fillText(words.fast, bar + 164, 688);
  g.fillStyle = ramp;
  g.beginPath();
  g.roundRect(bar, 674, 150, 10, 5);
  g.fill();

  g.font = `600 56px ${SANS}`;
  g.textAlign = 'right';
  g.fillStyle = '#ffffff';
  g.fillText('Hush', WIDTH - EDGE, 680);
  const hush = g.measureText('Hush').width;
  g.save();
  g.translate(WIDTH - EDGE - hush - 72, 626);
  g.scale(2.1, 2.1);
  g.fillStyle = '#ffeccb';
  g.fill(MOON);
  g.restore();
  return canvas;
}

/** A clock that can stand still. */
interface Clock {
  now: () => number;
  pause: () => void;
  resume: () => void;
}

function wallClock(): Clock {
  let before = 0;
  let since: number | null = performance.now();
  return {
    now: () => (before + (since === null ? 0 : performance.now() - since)) / 1000,
    pause: () => {
      if (since !== null) before += performance.now() - since;
      since = null;
    },
    resume: () => void (since ??= performance.now()),
  };
}

/** Plays the film once and gives back what was recorded. It takes as long as the film does, and up to a few seconds before. */
export async function record(film: Film, type: string, signal: AbortSignal, onProgress: (seconds: number, of: number) => void): Promise<Blob> {
  await document.fonts.load(`600 40px ${SANS}`);
  signal.throwIfAborted();
  const { pair, sound } = film;
  const stretch = stretchOf(pair, film.at);
  const night = document.querySelector('.on-night') ?? document.documentElement;
  const token = (name: string): string => getComputedStyle(night).getPropertyValue(name).trim();
  const ink = inkOf(night);
  const view = viewOf(partOf(pair.before, stretch.from.before, stretch.to.before), PAPER.width / PAPER.height);
  const lanes = { before: new Lane(pair.before, view), after: new Lane(pair.after, view) };
  const still = backdrop(film, isWhole(pair, stretch), ink, token, lanes);

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  // Firefox captures nothing from a canvas that has no context yet.
  const g = canvas.getContext('2d')!;
  const draw = (elapsed: number): void => {
    const last = stretch.rounds * stretch.seconds - 1e-3;
    const t = Math.min(elapsed, last) % stretch.seconds;
    g.drawImage(still, 0, 0);
    for (const side of SIDES) {
      const length = stretch.to[side] - stretch.from[side];
      const at = stretch.from[side] + Math.min(t, length);
      g.save();
      g.translate(LEFT[side], TOP);
      frame(g);
      g.clip();
      lanes[side].draw(g, PAPER, ink, at);
      g.restore();
      g.font = `500 38px ${SANS}`;
      g.fillStyle = '#ffffff';
      g.textAlign = 'right';
      g.textBaseline = 'alphabetic';
      g.fillText(t >= length ? film.words.done(length) : `${Math.round(headAt(pair[side], at).speed)} mm/s`, LEFT[side] + PAPER.width, 134);
    }
  };
  draw(0);

  // Every drawing is a frame of the video, and it is drawn as often as the video has frames: a
  // screen can ask for 240 a second, which only keeps the encoder busy.
  const stream = canvas.captureStream();
  const out = sound?.context.createMediaStreamDestination();
  out?.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  const options: MediaRecorderOptions = { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS };
  const sources: AudioScheduledSourceNode[] = [];
  let recorder: MediaRecorder | null = null;
  let clock = wallClock();
  let next = 0;
  // A page in the background gets no frames. The video waits for it, sound and all.
  const seen = (): void => {
    if (document.visibilityState === 'hidden') {
      if (recorder?.state === 'recording') recorder.pause();
      clock.pause();
    } else {
      if (recorder?.state === 'paused') recorder.resume();
      clock.resume();
    }
  };
  try {
    if (sound && out) {
      await sound.context.resume();
      // Without a source the track ends where the tones do, and a second round would come too early.
      const nothing = sound.context.createConstantSource();
      nothing.offset.value = 0;
      nothing.connect(out);
      nothing.start();
      sources.push(nothing);
    }
    await encoderReady(stream, options, () => draw(0), signal);
    const parts: Blob[] = [];
    const made = (recorder = new MediaRecorder(stream, options));
    return await new Promise<Blob>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      made.ondataavailable = ({ data }) => void parts.push(data);
      made.onerror = () => reject(new Error('The browser stopped the recording.'));
      made.onstop = () => resolve(new Blob(parts, { type: made.mimeType || type }));
      made.start();
      if (sound && out) {
        const { context, side } = sound;
        const { buffer } = motorSource(context, pair[side]);
        const begin = context.currentTime + 0.2;
        for (let round = 0; round < stretch.rounds; round++) {
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(out);
          source.start(begin + round * stretch.seconds, stretch.from[side], stretch.to[side] - stretch.from[side]);
          sources.push(source);
        }
        // The audio's own clock, so that picture and sound cannot drift apart.
        clock = { now: () => Math.max(0, context.currentTime - begin), pause: () => void context.suspend(), resume: () => void context.resume() };
      } else clock = wallClock();
      document.addEventListener('visibilitychange', seen);
      // Hidden since the click: nothing would tell the recorder.
      seen();
      const length = stretch.rounds * stretch.seconds;
      let drawn = -1;
      next = requestAnimationFrame(function tick() {
        const elapsed = clock.now();
        const number = Math.floor(elapsed * FRAMES);
        if (number !== drawn) {
          drawn = number;
          draw(elapsed);
          onProgress(Math.min(elapsed, length), length);
        }
        if (elapsed < length) next = requestAnimationFrame(tick);
        else made.stop();
      });
    });
  } finally {
    cancelAnimationFrame(next);
    document.removeEventListener('visibilitychange', seen);
    for (const source of sources) source.stop();
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
}

/** Longer than any encoder was seen to need, ms. */
const PATIENCE = 10_000;

/**
 * Chrome looks for its encoders when a page records for the first time. That takes seconds, in
 * which it keeps the sound and drops the pictures, and an mp4 then plays the two apart. So a first
 * recording is thrown away: its `start` comes with the first encoded picture.
 */
async function encoderReady(stream: MediaStream, options: MediaRecorderOptions, draw: () => void, signal: AbortSignal): Promise<void> {
  const trial = new MediaRecorder(stream, options);
  let timer = 0;
  let late = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      trial.onstart = () => resolve();
      trial.onerror = () => reject(new Error('The browser could not begin a recording.'));
      trial.start();
      // It has nothing to encode unless something is drawn.
      timer = window.setInterval(draw, 1000 / FRAMES);
      late = window.setTimeout(resolve, PATIENCE);
    });
  } finally {
    clearInterval(timer);
    clearTimeout(late);
    if (trial.state !== 'inactive') trial.stop();
  }
}
