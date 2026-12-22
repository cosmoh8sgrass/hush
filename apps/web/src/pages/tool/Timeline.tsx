import type { Preview, QuietWindow } from '@u1-hush/core';
import { useMemo, useRef } from 'react';
import { Handle } from '../../components/Handle';
import type { EngineOptions } from '../../engine';
import { fitAxis, moveEdge, nextOccurrence, shareAt, snap, stepOf, timeAt, type Axis } from '../../lib/axis';
import { clockMinutes, formatClock, formatClockWithDay, formatDay, formatDuration } from '../../lib/format';
import { useWidth } from '../../lib/hooks';
import { LEVEL_LOOK } from '../../lib/levels';
import { clockTicks } from '../../lib/scale';
import { skyOver } from '../../lib/sky';
import { placeLabels, windowOccurrences } from '../../lib/timeline';

const MINUTE = 60_000;
/** Pixels kept free for the start handle, and for a finish time after the longest bar. */
const LEFT = 26;
const RIGHT = 74;
const MOON_AT = 30;
const SUN_AT = 12 * 60;
const LABEL_WIDTH = 68;

interface Span {
  start: number;
  end: number;
}

interface TimelineProps {
  /** Null while the level is still being worked out. */
  preview: Preview | null;
  /** Length of the print as sliced, in seconds. Known before the preview. */
  sliced: number | null;
  options: EngineOptions;
  now: number;
  startsNow: boolean;
  /** Empty when the whole print is quiet. */
  windows: readonly QuietWindow[];
  held: boolean;
  onHold: (held: boolean) => void;
  /** Null for "now". */
  onStart: (at: number | null) => void;
  onWindow: (index: number, window: QuietWindow) => void;
  onFinishBy: (at: number) => void;
}

/**
 * The print on a clock: as sliced above, with Hush below, under the sky of those hours. Its start,
 * the quiet hours and the finish-by time can be dragged. While something is dragged the axis stands
 * still, so the handle stays under the finger; it fits itself to the print again after that.
 */
export function Timeline({ preview, sliced, options, now, startsNow, windows, held, onHold, onStart, onWindow, onFinishBy }: TimelineProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { startAt = now, utcOffsetMinutes: offset = 0, finishBy, abTest } = options;
  const end = (seconds: number): number => startAt + seconds * 1000;

  const fitted = useMemo<{ axis: Axis; spans: Array<Span | null> }>(() => {
    const ends = [sliced === null ? startAt + 60 * MINUTE : end(sliced)];
    if (preview) ends.push(end(preview.after));
    if (finishBy !== undefined) ends.push(finishBy);
    const room = Math.max(width, 320);
    return {
      axis: fitAxis({ startAt, ends, windows, utcOffsetMinutes: offset, left: LEFT / room, right: RIGHT / room }),
      spans: windows.map((window) => nextOccurrence(window, startAt, offset)),
    };
  }, [preview, sliced, startAt, offset, finishBy, windows, width]);
  const frozen = useRef(fitted);
  if (!held) frozen.current = fitted;
  const { axis, spans } = frozen.current;
  const step = stepOf(axis);

  const left = (at: number): string => `${shareAt(axis, at) * 100}%`;
  const wide = (from: number, to: number): string => `${(shareAt(axis, to) - shareAt(axis, from)) * 100}%`;
  const pixels = (from: number, to: number): number => (shareAt(axis, to) - shareAt(axis, from)) * width;
  const clock = (at: number): string => formatClock(at, offset);

  const grab = (): void => {
    if (!held) onHold(true);
  };
  const release = (): void => onHold(false);
  const start = (at: number): void => {
    const to = snap(at, step, offset);
    onStart(to <= now ? null : to);
  };
  const edge = (index: number, which: 'start' | 'end', at: number): void => {
    const span = spans[index];
    if (!span) return;
    const moved = moveEdge(span, which, snap(at, step, offset), step);
    // Kept with the frozen axis, so the handles stay on the night they were on.
    spans[index] = moved;
    onWindow(index, { start: clock(moved.start), end: clock(moved.end) });
  };
  const latest = (at: number): void => onFinishBy(Math.max(startAt + step * MINUTE, snap(at, step, offset)));

  const nights = useMemo(() => windowOccurrences(windows, axis.from, axis.to, offset), [windows, axis, offset]);
  const sky = useMemo(() => skyOver(axis, offset), [axis, offset]);
  const ticks = clockTicks(axis.from, axis.to, offset, Math.max(2, Math.floor(width / 76)));
  const orbs = orbsOn(axis, offset);

  const level = preview ? LEVEL_LOOK[preview.level].name : '';
  const bars = preview ? barsOf(preview) : [];
  const labels = placeLabels(
    [
      { at: startAt, note: startsNow ? 'now' : 'start' },
      ...bars.flatMap((bar, i) => (i > 0 && bars[i - 1]!.quiet !== bar.quiet ? [{ at: end(bar.start), note: `layer ${bar.firstLayer + 1}` }] : [])),
    ].map((item) => ({ item, anchor: shareAt(axis, item.at) * width, width: LABEL_WIDTH })),
    Math.max(width, LABEL_WIDTH),
    1,
    4,
  );

  return (
    <div ref={ref} className={`timeline${held ? ' is-held' : ''}`} role="group" aria-label="The print on a clock">
      <div className="timeline__sky" style={{ background: sky }} aria-hidden="true">
        {orbs.map(({ at, moon }) => (
          <span key={at} className={moon ? 'timeline__moon' : 'timeline__sun'} style={{ left: left(at) }} />
        ))}
      </div>
      {nights.map((night) => {
        const room = pixels(Math.max(night.start, axis.from), Math.min(night.end, axis.to));
        return (
          <div key={night.start} className="timeline__night" style={{ left: left(night.start), width: wide(night.start, night.end) }} aria-hidden="true">
            <span>{room > 210 ? `Quiet hours ${night.window.start} to ${night.window.end}` : room > 120 ? 'Quiet hours' : room > 64 ? 'Quiet' : ''}</span>
          </div>
        );
      })}

      <div className="timeline__ticks" aria-hidden="true">
        {ticks.map(({ at, midnight }) => (
          <span key={at} style={{ left: left(at) }}>
            {midnight ? formatDay(at, offset) : clock(at)}
          </span>
        ))}
      </div>

      <div className="timeline__lane timeline__lane--sliced">
        {sliced === null ? (
          <span className="timeline__bar timeline__bar--waiting" style={{ left: left(startAt), right: RIGHT }} />
        ) : (
          <>
            <span className="timeline__bar" style={{ left: left(startAt), width: wide(startAt, end(sliced)) }}>
              {pixels(startAt, end(sliced)) > 100 ? <span>As sliced</span> : null}
            </span>
            <span className="timeline__end" style={{ left: left(end(sliced)) }}>
              {clock(end(sliced))}
            </span>
          </>
        )}
      </div>
      <div className="timeline__lane timeline__lane--hush">
        {preview === null ? (
          <span className="timeline__bar timeline__bar--waiting" style={{ left: left(startAt), right: RIGHT }} />
        ) : (
          <>
            {bars.map((bar) => {
              const text = `${level} · ${formatDuration(bar.end - bar.start)}`;
              const room = pixels(end(bar.start), end(bar.end)) - 28;
              return (
                <span
                  key={`${bar.quiet}-${bar.firstLayer}`}
                  className={`timeline__bar${bar.quiet ? ` timeline__bar--quiet level-fill--${preview.level}` : ''}`}
                  style={{ left: left(end(bar.start)), width: `max(2px, calc(${wide(end(bar.start), end(bar.end))} - 2px))` }}
                  title={describe(bar, level, startAt, offset)}
                >
                  {bar.quiet && room > level.length * 9 ? <span>{room > text.length * 8.2 ? text : level}</span> : null}
                </span>
              );
            })}
            <span className="timeline__end timeline__end--hush" style={{ left: left(end(preview.after)) }}>
              {clock(end(preview.after))}
            </span>
          </>
        )}
      </div>

      <div className="timeline__marks" aria-hidden="true">
        {width > 0
          ? labels.map(({ item, x }) => (
              <span key={`${item.at}-${item.note}`} style={{ left: x, width: LABEL_WIDTH }}>
                <strong>{clock(item.at)}</strong>
                {item.note}
              </span>
            ))
          : null}
      </div>

      {finishBy !== undefined && !abTest ? (
        <>
          <span className="timeline__deadline" style={{ left: left(finishBy) }} aria-hidden="true" />
          <Handle
            className="handle--deadline"
            at={shareAt(axis, finishBy)}
            label="Finish by"
            text={formatClockWithDay(finishBy, startAt, offset)}
            onDrag={(share) => (grab(), latest(timeAt(axis, share)))}
            onStep={(steps) => latest(finishBy + steps * step * MINUTE)}
            onDone={release}
          />
        </>
      ) : null}
      {spans.map((span, i) =>
        span === null
          ? null
          : (['start', 'end'] as const).map((which) => (
              <Handle
                key={`${i}-${which}`}
                className="handle--night"
                at={shareAt(axis, span[which])}
                label={`Quiet hours ${which === 'start' ? 'begin' : 'end'}`}
                text={clock(span[which])}
                onDrag={(share) => (grab(), edge(i, which, timeAt(axis, share)))}
                onStep={(steps) => edge(i, which, span[which] + steps * step * MINUTE)}
                onDone={release}
              />
            )),
      )}
      <Handle
        className="handle--start"
        at={shareAt(axis, startAt)}
        label="Print starts"
        text={startsNow ? `now, ${clock(startAt)}` : formatClockWithDay(startAt, now, offset)}
        onDrag={(share) => (grab(), start(timeAt(axis, share)))}
        onStep={(steps) => start(startAt + steps * step * MINUTE)}
        onDone={release}
      />
    </div>
  );
}

interface Bar extends Span {
  quiet: boolean;
  /** -1 for the start-up before the first layer. */
  firstLayer: number;
  lastLayer: number;
}

/** The stretches of the print, with the start-up routine and the end of the file joined on. */
function barsOf(preview: Preview): Bar[] {
  const bars: Bar[] = preview.stretches.map((stretch) => ({ ...stretch }));
  const first = bars[0];
  if (!first) return [{ quiet: false, firstLayer: -1, lastLayer: -1, start: 0, end: preview.after }];
  bars[bars.length - 1]!.end = preview.after;
  if (first.quiet) bars.unshift({ quiet: false, firstLayer: -1, lastLayer: -1, start: 0, end: first.start });
  else first.start = 0;
  return bars;
}

function describe(bar: Bar, level: string, startAt: number, offset: number): string {
  const what = bar.firstLayer < 0 ? 'Start-up: heating and homing' : `${bar.quiet ? `${level} mode` : 'As sliced'}, layers ${bar.firstLayer + 1} to ${bar.lastLayer + 1}`;
  const time = (seconds: number): string => formatClockWithDay(startAt + seconds * 1000, startAt, offset);
  return `${what}, ${time(bar.start)} to ${time(bar.end)} (${formatDuration(bar.end - bar.start)})`;
}

/** The moon shortly after midnight and the sun at noon, on every day the axis shows. */
function orbsOn(axis: Axis, offset: number): Array<{ at: number; moon: boolean }> {
  const orbs: Array<{ at: number; moon: boolean }> = [];
  for (const [minute, moon] of [[MOON_AT, true], [SUN_AT, false]] as const) {
    const wait = (minute - clockMinutes(axis.from, offset) + 1440) % 1440;
    for (let at = axis.from + wait * MINUTE; at < axis.to; at += 1440 * MINUTE) orbs.push({ at, moon });
  }
  return orbs;
}
