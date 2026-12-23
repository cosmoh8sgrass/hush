import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { TRACE_KIND, type MotionTrace } from '@u1-hush/sim';
import { formatNumber } from '../lib/format';
import type { TracePair } from './clip';
import { boundsOf, headAt, motorSound, motorToneAt, moveCount, moveIndexAt, segmentOf, type Bounds } from './motion';
import '../styles/player.css';

/** Top of the colour scale: the fastest a stock U1 profile travels, mm/s. */
const TOP_SPEED = 500;
/** High enough for the highest tone a U1 motor makes at 500 mm/s on a diagonal, 3.5 kHz. */
const SOUND_RATE = 16000;
/** The finished race stays on screen this long before it starts over, seconds. */
const HOLD_SECONDS = 1.5;
/** `lava/printer.cfg` `xy_park_position` of the four toolheads, mm. */
const DOCK_X = [35, 102.7, 170.2, 237.7];
const DOCK_Y = 332.2;
/** Moves this far back go to the docks: the bed is 270 mm deep. */
const BEHIND_BED_Y = 300;

type Side = 'before' | 'after';
const SIDES: readonly Side[] = ['before', 'after'];

/** The player's own words: the start page has them in other languages too. */
export const PLAYER_WORDS = {
  sliced: 'As sliced',
  finished: 'finished',
  motor: 'motor',
  path: (side: string, seconds: string, speed: string) => `${side}: the path takes ${seconds} seconds, at up to ${speed} mm/s.`,
  hear: 'Hear the motors',
  off: 'Off',
  play: 'Play',
  pause: 'Pause',
  position: 'Position, in seconds',
  travel: 'Thin lines: travel',
  notRecorded: 'Not a recording.',
  /** A number with one digit after the point. */
  tenths: (value: number): string => value.toFixed(1),
  note: "The tones are worked out from the planned motor steps and play equally loud on both sides: pitch and rhythm are the plan's, loudness is not.",
};

interface MotionPlayerProps {
  pair: TracePair;
  words?: typeof PLAYER_WORDS;
  /** Name of the quiet level, e.g. "Night". */
  afterLabel: string;
  /** Colour key of the level (`level-fill--…`). */
  afterKey: string;
  /** Starts, and starts over, by itself while it is on screen. Never for a reader who asked for less motion. */
  loop?: boolean;
}

interface Ramp {
  low: number[];
  mid: number[];
  high: number[];
}

function rgb(hex: string): number[] {
  const n = parseInt(hex.trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rampColour(ramp: Ramp, speed: number): string {
  const share = Math.min(1, Math.max(0, speed / TOP_SPEED)) * 2;
  const [a, b, u] = share < 1 ? [ramp.low, ramp.mid, share] : [ramp.mid, ramp.high, share - 1];
  return `rgb(${a.map((v, i) => Math.round(v + ((b[i] as number) - v) * u)).join(' ')})`;
}

/** The square of the machine both sides show: everything the head visits, docks included when it goes there. */
function viewOf(trace: MotionTrace): Bounds & { docks: boolean } {
  const b = boundsOf(trace);
  const docks = b.maxY > BEHIND_BED_Y;
  if (docks) {
    b.minX = Math.min(b.minX, (DOCK_X[0] as number) - 22);
    b.maxX = Math.max(b.maxX, (DOCK_X[3] as number) + 22);
    b.maxY = DOCK_Y + 14;
  }
  const pad = 0.04 * Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY) + 2 * pad;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return { minX: cx - size / 2, maxX: cx + size / 2, minY: cy - size / 2, maxY: cy + size / 2, docks };
}

/** Draws one side. Finished moves stay on a second canvas, so a frame costs one head and the moves since the last one. */
class Lane {
  private readonly trail = document.createElement('canvas');
  private drawn = 0;
  private size = 0;
  private theme = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly trace: MotionTrace,
    private readonly view: Bounds & { docks: boolean },
  ) {}

  draw(t: number): void {
    const style = getComputedStyle(this.canvas);
    const pick = (name: string): string => style.getPropertyValue(name);
    const ramp: Ramp = { low: rgb(pick('--speed-low')), mid: rgb(pick('--speed-mid')), high: rgb(pick('--speed-high')) };
    const size = Math.round(this.canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    const theme = pick('--speed-high') + pick('--surface');
    const now = moveIndexAt(this.trace, t);
    if (size !== this.size || theme !== this.theme || now < this.drawn) {
      this.size = this.canvas.width = this.canvas.height = this.trail.width = this.trail.height = size;
      this.theme = theme;
      this.drawn = 0;
    }
    if (size === 0) return;
    // One scale for the whole layer and both sides: a view that zoomed would make fast moves look slower.
    const scale = size / (this.view.maxX - this.view.minX);
    const dot = this.pen();
    const trail = this.trail.getContext('2d')!;
    trail.lineCap = 'round';
    for (; this.drawn < now; this.drawn++) this.stroke(trail, this.drawn, null, ramp, scale, dot);

    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, size, size);
    g.drawImage(this.trail, 0, 0);
    const head = headAt(this.trace, t);
    if (now >= 0) this.stroke(g, now, head, ramp, scale, dot);
    // Over the lines: every tool change runs through a dock and would strike out its number.
    if (this.view.docks) this.drawDocks(g, pick('--axis'), pick('--bg-tint'), pick('--text-2'), pick('--font-sans'));
    const [x, y] = [(head.x - this.view.minX) * scale, (this.view.maxY - head.y) * scale];
    g.beginPath();
    g.arc(x, y, 5 * dot, 0, 2 * Math.PI);
    g.fillStyle = pick('--text');
    g.strokeStyle = pick('--surface');
    g.lineWidth = 2 * dot;
    g.fill();
    g.stroke();
  }

  /** Canvas pixels per drawing unit: a CSS pixel on a small canvas, up to two on a large one. */
  private pen(): number {
    const width = Math.max(1, this.canvas.clientWidth);
    return (this.size / width) * Math.min(2, Math.max(1, width / 240));
  }

  private stroke(g: CanvasRenderingContext2D, index: number, end: { x: number; y: number } | null, ramp: Ramp, scale: number, dot: number): void {
    const s = segmentOf(this.trace, index);
    if (s.kind === TRACE_KIND.filament) return;
    g.beginPath();
    g.moveTo((s.x0 - this.view.minX) * scale, (this.view.maxY - s.y0) * scale);
    g.lineTo(((end ? end.x : s.x1) - this.view.minX) * scale, (this.view.maxY - (end ? end.y : s.y1)) * scale);
    g.strokeStyle = rampColour(ramp, s.speed);
    g.lineCap = 'round';
    // Travel is drawn thinner: it leaves nothing on the part.
    g.lineWidth = (s.kind === TRACE_KIND.extrude ? 2 : 1) * dot;
    g.stroke();
  }

  private drawDocks(g: CanvasRenderingContext2D, line: string, fill: string, text: string, font: string): void {
    const scale = this.size / (this.view.maxX - this.view.minX);
    const dot = this.pen();
    g.strokeStyle = line;
    g.lineWidth = dot;
    g.font = `${11 * dot}px ${font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    DOCK_X.forEach((dock, i) => {
      const x = (dock - this.view.minX) * scale;
      const y = (this.view.maxY - DOCK_Y) * scale;
      g.beginPath();
      g.roundRect(x - 11 * dot, y - 8 * dot, 22 * dot, 16 * dot, 3 * dot);
      g.fillStyle = fill;
      g.fill();
      g.stroke();
      g.fillStyle = text;
      g.fillText(String(i + 1), x, y);
    });
  }
}

/**
 * The same moves twice, side by side, in real time: as sliced and as Hush rewrote them. The
 * sound is made from the planned motor steps, one side at a time.
 */
export function MotionPlayer({ pair, words = PLAYER_WORDS, afterLabel, afterKey, loop = false }: MotionPlayerProps) {
  const name = useId();
  const total = Math.max(pair.before.duration, pair.after.duration);
  const view = useMemo(() => viewOf(pair.before), [pair]);
  const root = useRef<HTMLDivElement | null>(null);
  const canvases = useRef<Record<Side, HTMLCanvasElement | null>>({ before: null, after: null });
  const readouts = useRef<Record<Side, HTMLParagraphElement | null>>({ before: null, after: null });
  const lanes = useRef<Record<Side, Lane> | null>(null);
  const slider = useRef<HTMLInputElement | null>(null);
  const position = useRef(0);
  const audio = useRef<{ context: AudioContext; source: AudioBufferSourceNode | null } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [sound, setSound] = useState<Side | 'off'>('off');
  const labels: Record<Side, string> = { before: words.sliced, after: afterLabel };

  const show = useCallback((): void => {
    const t = position.current;
    for (const side of SIDES) {
      const trace = pair[side];
      const at = Math.min(t, trace.duration);
      lanes.current?.[side].draw(at);
      const out = readouts.current[side];
      if (!out) continue;
      const done = t >= trace.duration;
      const speed = done ? 0 : headAt(trace, at).speed;
      const [value, note] = [out.children[0], out.children[1]];
      if (value) value.textContent = done ? `${words.tenths(trace.duration)} s` : `${Math.round(speed)} mm/s`;
      if (note) note.textContent = done ? words.finished : `${words.motor} ${words.tenths(motorToneAt(trace, at) / 1000)} kHz`;
    }
    if (slider.current) slider.current.value = String(t);
  }, [pair, words]);

  useEffect(() => {
    const { before, after } = canvases.current;
    if (!before || !after) return;
    lanes.current = { before: new Lane(before, pair.before, view), after: new Lane(after, pair.after, view) };
    // A player that waits for a click shows the finished layer: an empty square says nothing.
    position.current = loop && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : total;
    show();
    const redraw = new ResizeObserver(show);
    redraw.observe(before);
    return () => redraw.disconnect();
  }, [pair, view, show, loop, total]);

  const silence = useCallback((): void => {
    audio.current?.source?.stop();
    if (audio.current) audio.current.source = null;
  }, []);
  useEffect(
    () => () => {
      silence();
      void audio.current?.context.close();
      audio.current = null;
    },
    [silence],
  );

  // The clock: the audio's own while there is sound, so picture and sound cannot drift apart.
  useEffect(() => {
    if (!playing) return;
    const from = position.current;
    const began = performance.now();
    let elapsed = (): number => (performance.now() - began) / 1000;
    const running = audio.current;
    if (sound !== 'off' && running && from < pair[sound].duration) {
      const { context } = running;
      const samples = motorSound(pair[sound], SOUND_RATE);
      const buffer = context.createBuffer(1, samples.length, SOUND_RATE);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const at = context.currentTime + 0.05;
      source.start(at, from);
      running.source = source;
      elapsed = () => Math.max(0, context.currentTime - at - (context.outputLatency || 0));
    }
    let frame = requestAnimationFrame(function tick() {
      position.current = Math.min(total, from + elapsed());
      show();
      if (from + elapsed() < total + (loop ? HOLD_SECONDS : 0)) frame = requestAnimationFrame(tick);
      else if (loop && sound === 'off') {
        position.current = 0;
        setPlaying(false);
        requestAnimationFrame(() => setPlaying(true));
      } else setPlaying(false);
    });
    return () => {
      cancelAnimationFrame(frame);
      silence();
    };
  }, [playing, sound, pair, total, loop, show, silence]);

  // On the start page it runs while it can be seen, until the reader takes over the controls.
  const [handsOff, setHandsOff] = useState(loop);
  useEffect(() => {
    if (!handsOff || !root.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const seen = new IntersectionObserver(([entry]) => setPlaying(entry?.isIntersecting ?? false), { threshold: 0.4 });
    seen.observe(root.current);
    return () => seen.disconnect();
  }, [handsOff]);

  const toggle = (): void => {
    setHandsOff(false);
    if (!playing && position.current >= total) position.current = 0;
    setPlaying(!playing);
  };
  const listen = (side: Side | 'off'): void => {
    setHandsOff(false);
    if (side !== 'off') {
      // Browsers allow sound only from a context made in a click.
      audio.current ??= { context: new AudioContext(), source: null };
      void audio.current.context.resume();
      position.current = 0;
      setPlaying(true);
    }
    setSound(side);
  };
  const seek = (t: number): void => {
    setHandsOff(false);
    setPlaying(false);
    position.current = t;
    show();
  };

  const topOf = (trace: MotionTrace): number => {
    let top = 0;
    for (let i = 0; i < moveCount(trace); i++) {
      const s = segmentOf(trace, i);
      if (s.kind !== TRACE_KIND.filament) top = Math.max(top, s.speed);
    }
    return top;
  };

  return (
    <div className="player" ref={root}>
      <div className="player__lanes">
        {SIDES.map((side) => (
          <div key={side} className="player__lane">
            <p className="player__name">
              <span className={`legend__swatch level-fill--${side === 'before' ? 'normal' : afterKey}`} aria-hidden="true" /> {labels[side]}
            </p>
            <canvas
              ref={(element) => {
                canvases.current[side] = element;
              }}
              className="player__canvas"
              role="img"
              aria-label={words.path(labels[side], words.tenths(pair[side].duration), formatNumber(topOf(pair[side])))}
            />
            <p
              className="player__readout mono"
              aria-hidden="true"
              ref={(element) => {
                readouts.current[side] = element;
              }}
            >
              <span className="player__speed">0 mm/s</span>
              <span className="player__tone">
                {words.motor} {words.tenths(0)} kHz
              </span>
            </p>
          </div>
        ))}
      </div>
      <div className="player__side">
        <fieldset className="player__sound">
          <legend>{words.hear}</legend>
          <div className="segments">
            {(['off', ...SIDES] as const).map((side) => (
              <label key={side}>
                <input className="sr-only" type="radio" name={name} checked={sound === side} onChange={() => listen(side)} />
                <span>{side === 'off' ? words.off : labels[side]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="player__controls">
          <button type="button" className="button button--small player__play" onClick={toggle}>
            {playing ? words.pause : words.play}
          </button>
          <input
            ref={slider}
            className="player__seek"
            type="range"
            min={0}
            max={total}
            step={0.05}
            defaultValue={0}
            aria-label={words.position}
            onChange={(event) => seek(Number(event.currentTarget.value))}
          />
        </div>
        <div className="player__legend">
          <span>0</span>
          <span className="player__ramp" aria-hidden="true" />
          <span>{TOP_SPEED} mm/s</span>
          <span className="player__legend-note">{words.travel}</span>
        </div>
        <p className="player__note">
          <strong>{words.notRecorded}</strong> {words.note}
        </p>
      </div>
    </div>
  );
}
