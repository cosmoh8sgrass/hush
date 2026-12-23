import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { TRACE_KIND, type MotionTrace } from '@u1-hush/sim';
import { formatNumber } from '../lib/format';
import { SIDES, type Side, type TracePair } from './clip';
import { inkOf, Lane, TOP_SPEED, viewOf } from './lane';
import { headAt, motorSource, motorToneAt, moveCount, segmentOf } from './motion';
import type { Film } from './movie';
import { SaveVideo } from './SaveVideo';
import { HOLD_SECONDS } from './stretch';
import '../styles/player.css';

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
  /** What a video of it says and is called. Without it there is none to save. */
  video?: Pick<Film, 'words' | 'title' | 'layer' | 'layers'> & { fileName: string };
}

/** The canvas fills its place in the page, and takes the page's colours of the moment. */
function drawOnPage(canvas: HTMLCanvasElement, lane: Lane | undefined, t: number): void {
  const wide = Math.max(1, canvas.clientWidth);
  const size = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
  if (canvas.width !== size) canvas.width = canvas.height = size;
  if (size === 0) return;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, size, size);
  // A CSS pixel on a small canvas, up to two on a large one.
  lane?.draw(g, { width: size, height: size, dot: (size / wide) * Math.min(2, Math.max(1, wide / 240)) }, inkOf(canvas), t);
}

/**
 * The same moves twice, side by side, in real time: as sliced and as Hush rewrote them. The
 * sound is made from the planned motor steps, one side at a time.
 */
export function MotionPlayer({ pair, words = PLAYER_WORDS, afterLabel, afterKey, loop = false, video }: MotionPlayerProps) {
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
      const canvas = canvases.current[side];
      if (canvas) drawOnPage(canvas, lanes.current?.[side], at);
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
    lanes.current = { before: new Lane(pair.before, view), after: new Lane(pair.after, view) };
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
      const source = motorSource(context, pair[sound]);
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
        {video ? (
          <SaveVideo
            words={video.words}
            fileName={video.fileName}
            heard={sound === 'off' ? null : labels[sound]}
            film={() => {
              setPlaying(false);
              const context = audio.current?.context;
              return { ...video, pair, at: position.current, labels, afterKey, sound: sound !== 'off' && context ? { side: sound, context } : null };
            }}
          />
        ) : null}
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
