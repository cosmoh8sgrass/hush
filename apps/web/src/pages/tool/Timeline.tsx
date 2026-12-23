import type { Preview, QuietWindow } from '@u1-hush/core';
import { useId, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { Handle } from '../../components/Handle';
import { OWN_LIMITS } from '@u1-hush/core';
import type { EngineOptions } from '../../engine';
import { fitAxis, keepDay, moveJoinedEdge, nearOccurrences, shareAt, snap, stepOf, timeAt, type Axis } from '../../lib/axis';
import { useWords, type ToolWords } from '../../i18n/tool';
import { clockMinutes, clockValue, usesTwelveHours } from '../../lib/format';
import { useWidth } from '../../lib/hooks';
import { levelKey, levelName, levelNameIn, QUIET_LEVELS } from '../../lib/levels';
import { clockTicks } from '../../lib/scale';
import { skyOver } from '../../lib/sky';
import { placeLabels, windowOccurrences } from '../../lib/timeline';
import type { LevelPreviews } from './answer';
import type { LevelPick } from './form';

const MINUTE = 60_000;
/** Pixels kept free for the start handle, and for a finish time after the longest bar. */
const LEFT = 26;
const RIGHT = 74;
const MOON_AT = 30;
const SUN_AT = 12 * 60;
const LABEL_WIDTH = 68;
/** Half a moon with its glow. The narrow clock of a phone shows neither moon nor sun. */
const MOON_ROOM = 18;
const ORBS_FROM = 420;

interface Span {
  start: number;
  end: number;
}

interface TimelineProps {
  /** What each level would do. A level that is still being worked out has no entry. */
  previews: LevelPreviews;
  /** The level the owner picked. Their own limits get a lane while they are picked. */
  level: LevelPick;
  /** What the quiet file does. It differs from what `previews` says of `level` when its limits are loosened to be in time. */
  preview: Preview | null;
  /** Length of the print as sliced, in seconds. Known before the previews. */
  sliced: number | null;
  options: EngineOptions;
  now: number;
  startsNow: boolean;
  /** Start is pressed now and the printer stands still until the print starts. */
  waiting: boolean;
  /** Empty when the whole print is quiet. */
  windows: readonly QuietWindow[];
  held: boolean;
  onHold: (held: boolean) => void;
  onLevel: (level: LevelPick) => void;
  /** Null for "now". */
  onStart: (at: number | null) => void;
  /** The hours of every window. Null for one that never comes round. */
  onWindows: (hours: Array<Pick<QuietWindow, 'start' | 'end'> | null>) => void;
  onFinishBy: (at: number) => void;
}

/**
 * The print on a clock, as sliced and at every level, under the sky of those hours. Its start, the
 * quiet hours and the finish-by time can be dragged. While something is dragged the axis stands
 * still, so the handle stays under the finger; it fits itself to the print again after that.
 */
export function Timeline({ previews, level, preview, sliced, options, now, startsNow, waiting, windows, held, onHold, onLevel, onStart, onWindows, onFinishBy }: TimelineProps) {
  const words = useWords();
  const { timeline: t, levels, open, format } = words;
  const name = useId();
  const [ref, width] = useWidth<HTMLDivElement>();
  const { startAt = now, utcOffsetMinutes: offset = 0, finishBy, abTest } = options;
  const end = (seconds: number): number => startAt + seconds * 1000;
  const lanes: LevelPick[] = level === OWN_LIMITS ? [...QUIET_LEVELS, OWN_LIMITS] : [...QUIET_LEVELS];

  const fitted = useMemo<{ axis: Axis; spans: Array<Span | null> }>(() => {
    const ends = [sliced === null ? startAt + 60 * MINUTE : end(sliced)];
    for (const lane of Object.values(previews)) ends.push(end(lane.after));
    if (finishBy !== undefined) ends.push(finishBy);
    const room = Math.max(width, 320);
    const from = waiting ? Math.min(now, startAt) : startAt;
    return {
      axis: fitAxis({ startAt: from, ends, windows, utcOffsetMinutes: offset, left: LEFT / room, right: RIGHT / room }),
      spans: nearOccurrences(windows, from, ends, offset),
    };
  }, [previews, sliced, waiting ? now : null, startAt, offset, finishBy, windows, width]);
  const frozen = useRef(fitted);
  if (!held) frozen.current = fitted;
  const { axis, spans } = frozen.current;
  const step = stepOf(axis);

  const left = (at: number): string => `${shareAt(axis, at) * 100}%`;
  const wide = (from: number, to: number): string => `${(shareAt(axis, to) - shareAt(axis, from)) * 100}%`;
  const pixels = (from: number, to: number): number => (shareAt(axis, to) - shareAt(axis, from)) * width;
  const clock = (at: number): string => format.clock(at, offset);

  const grab = (): void => {
    if (!held) onHold(true);
  };
  const release = (): void => onHold(false);
  const start = (at: number): void => {
    const to = snap(at, step, offset);
    onStart(to <= now ? null : to);
  };
  const edge = (index: number, which: 'start' | 'end', at: number): void => {
    const from = spans[index]?.[which];
    if (from === undefined) return;
    const to = snap(at, step, offset);
    // Hours that belong to days of the week stay with the day they start on.
    const starts = spans.some((span, i) => span?.start === from && windows[i]?.days);
    const moved = moveJoinedEdge(spans, index, which, starts ? keepDay(to, from, step, offset) : to, step);
    // Kept with the frozen axis, so the handles stay on the night they were on.
    frozen.current = { axis, spans: moved };
    onWindows(moved.map((span) => span && { start: clockValue(span.start, offset), end: clockValue(span.end, offset) }));
  };
  const latest = (at: number): void => onFinishBy(Math.max(startAt + step * MINUTE, snap(at, step, offset)));

  const nights = useMemo(() => windowOccurrences(windows, axis.from, axis.to, offset), [windows, axis, offset]);
  const sky = useMemo(() => skyOver(axis, offset), [axis, offset]);
  // A label needs half its width on either side of its place.
  const ticks = clockTicks(axis.from, axis.to, offset, Math.max(2, Math.floor(width / 76))).filter(({ at, midnight }) => {
    const x = shareAt(axis, at) * width;
    const half = midnight ? 38 : 20;
    return x >= half && x <= width - half;
  });
  const orbs = width < ORBS_FROM ? [] : orbsOn(axis, offset);

  const bars = preview ? barsOf(preview) : [];
  const labels = placeLabels(
    [
      ...(waiting && now < startAt ? [{ at: now, note: t.pressStart }] : []),
      { at: startAt, note: startsNow ? t.now : waiting ? t.begins : t.start },
      ...(preview?.pauses ?? []).map((pause) => ({ at: end(pause.at), note: t.pauses })),
      ...bars.flatMap((bar, i) => (i > 0 && bars[i - 1]!.level !== bar.level ? [{ at: end(bar.start), note: t.layer(bar.firstLayer + 1) }] : [])),
    ].map((item) => ({ item, anchor: shareAt(axis, item.at) * width, width: LABEL_WIDTH })),
    Math.max(width, LABEL_WIDTH),
    1,
    4,
  );

  return (
    <div className={`timeline${held ? ' is-held' : ''}`} style={{ '--count': lanes.length + 1 } as CSSProperties}>
      <fieldset className="timeline__names">
        <legend className="sr-only">{open.howQuiet}</legend>
        <span className="timeline__name">{t.sliced}</span>
        {lanes.map((id) => (
          <label key={id} className={`timeline__name${id === level ? ' is-used' : ''}`}>
            <input className="sr-only" type="radio" name={name} checked={id === level} onChange={() => onLevel(id)} />
            <span className={`timeline__dot level-fill--${id}`} aria-hidden="true" />
            {id === OWN_LIMITS ? t.own : levelName(id)}
          </label>
        ))}
      </fieldset>
      <div ref={ref} className="timeline__track" role="group" aria-label={t.label}>
      <div className="timeline__sky" style={{ background: sky }} aria-hidden="true" />
      {nights.map((night) => {
        const from = Math.max(night.start, axis.from);
        const to = Math.min(night.end, axis.to);
        const moon = orbs.find((orb) => orb.moon && orb.at > from && orb.at < to);
        // The words go beside the moon, on its wider side, and shrink to what fits there.
        const before = moon ? pixels(from, moon.at) : 0;
        const after = pixels(moon ? moon.at : from, to);
        const room = Math.max(before, after) - (moon ? MOON_ROOM : 0);
        const place = !moon ? undefined : after >= before ? { paddingLeft: pixels(night.start, moon.at) + MOON_ROOM, paddingRight: 0 } : { paddingLeft: 0, paddingRight: pixels(moon.at, night.end) + MOON_ROOM };
        const name = windows.some((window) => window.level) ? levelNameIn(levels, night.window.level ?? level) : t.quietHours;
        return (
          <div key={night.start} className="timeline__night" style={{ left: left(night.start), width: wide(night.start, night.end) }} aria-hidden="true">
            <span style={place}>{room > (usesTwelveHours() ? 250 : 210) ? t.fromTo(name, clock(night.start), clock(night.end)) : room > 120 ? name : room > 64 ? t.quiet : ''}</span>
          </div>
        );
      })}

      {orbs.map(({ at, moon }) => (
        <span key={at} className={moon ? 'timeline__moon' : 'timeline__sun'} style={{ left: left(at) }} aria-hidden="true" />
      ))}

      <div className="timeline__ticks" aria-hidden="true">
        {ticks.map(({ at, midnight }) => (
          <span key={at} style={{ left: left(at) }}>
            {midnight ? format.day(at, offset) : format.clockTick(at, offset)}
          </span>
        ))}
      </div>

      <Lane finish={sliced === null ? null : clock(end(sliced))} at={sliced === null ? '' : left(end(sliced))} from={left(startAt)}>
        {sliced === null ? null : <span className="timeline__bar" style={{ left: left(startAt), width: wide(startAt, end(sliced)) }} />}
      </Lane>
      {lanes.map((id) => {
        const lane = id === level && preview ? preview : previews[id];
        return (
          <Lane
            key={id}
            used={id === level}
            finish={lane ? clock(end(lane.after)) : null}
            at={lane ? left(end(lane.after)) : ''}
            from={left(startAt)}
            onPick={() => onLevel(id)}
          >
            {id === level && waiting && now < startAt ? (
              <span className="timeline__still" style={{ left: left(now), width: wide(now, startAt) }}>
                {pixels(now, startAt) > 190 ? <span>{t.standsStill(format.duration((startAt - now) / 1000))}</span> : null}
              </span>
            ) : null}
            {(id === level ? (lane?.pauses ?? []) : []).map((pause) => (
              <span key={pause.at} className="timeline__pause" style={{ left: left(end(pause.at)) }} title={t.pausesAt(pause.layer + 1)} />
            ))}
            {(lane ? barsOf(lane) : []).map((bar) => (
              <span
                key={`${bar.level}-${bar.firstLayer}`}
                className={`timeline__bar${bar.quiet ? ` timeline__bar--quiet level-fill--${levelKey(bar.level)}` : ''}`}
                style={{ left: left(end(bar.start)), width: `max(2px, calc(${wide(end(bar.start), end(bar.end))} - 2px))` }}
                title={describe(bar, startAt, offset, words)}
              />
            ))}
          </Lane>
        );
      })}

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
            label={t.finishBy}
            text={format.clockWithDay(finishBy, startAt, offset)}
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
                label={which === 'start' ? t.hoursBegin : t.hoursEnd}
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
        label={t.startsAt}
        text={startsNow ? t.nowAt(clock(startAt)) : format.clockWithDay(startAt, now, offset)}
        onDrag={(share) => (grab(), start(timeAt(axis, share)))}
        onStep={(steps) => start(startAt + steps * step * MINUTE)}
        onDone={release}
      />
      </div>
    </div>
  );
}

interface LaneProps {
  used?: boolean;
  /** Null while it is being worked out. */
  finish: string | null;
  /** Where the bars end. */
  at: string;
  from: string;
  onPick?: () => void;
  children: ReactNode;
}

function Lane({ used = false, finish, at, from, onPick, children }: LaneProps) {
  return (
    <div className={`timeline__lane${used ? ' is-used' : ''}${onPick ? ' timeline__lane--level' : ''}`} onClick={onPick}>
      {finish === null ? (
        <span className="timeline__bar timeline__bar--waiting" style={{ left: from, right: RIGHT }} />
      ) : (
        <>
          {children}
          <span className="timeline__end" style={{ left: at }}>
            {finish}
          </span>
        </>
      )}
    </div>
  );
}

interface Bar extends Span {
  quiet: boolean;
  level: string;
  /** -1 for the start-up before the first layer. */
  firstLayer: number;
  lastLayer: number;
}

/** The stretches of the print, with the start-up routine and the end of the file joined on. */
function barsOf(preview: Preview): Bar[] {
  const bars: Bar[] = preview.stretches.map((stretch) => ({ ...stretch }));
  const first = bars[0];
  const startUp = { quiet: false, level: 'normal', firstLayer: -1, lastLayer: -1, start: 0 };
  if (!first) return [{ ...startUp, end: preview.after }];
  bars[bars.length - 1]!.end = preview.after;
  if (first.quiet) bars.unshift({ ...startUp, end: first.start });
  else first.start = 0;
  return bars;
}

function describe(bar: Bar, startAt: number, offset: number, { timeline: t, levels, format }: ToolWords): string {
  const what = bar.firstLayer < 0 ? t.startUp : t.layers(bar.quiet ? levelNameIn(levels, bar.level) : t.sliced, bar.firstLayer + 1, bar.lastLayer + 1);
  const time = (seconds: number): string => format.clockWithDay(startAt + seconds * 1000, startAt, offset);
  return t.stretch(what, time(bar.start), time(bar.end), format.duration(bar.end - bar.start));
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
