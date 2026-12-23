import { useState } from 'react';
import type { QuietLevelId } from '../../engine/types';
import { useTexts } from '../../i18n/language';
import { useClock } from '../../lib/hooks';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { planNight } from '../../lib/night';
import data from '../../scene/ridges.json';

/** The strip runs from 18:00 to 15:00 the next day, in minutes from its left end. */
const FIRST_HOUR = 18;
const SPAN = 21 * 60;
const QUIET = { from: 4 * 60, to: 13 * 60 };
const TICKS = [0, 4, 8, 13, 17, 21];

const share = (minutes: number): string => `${(minutes / SPAN) * 100}%`;

/** A sketch of one night that the reader can change. The arithmetic is `planNight`. */
export function HoursDemo() {
  const { hours: t, sliced, duration, percent } = useTexts();
  const asClock = useClock();
  const clock = (minutes: number): string => asClock(Math.round(minutes) + FIRST_HOUR * 60);
  const [start, setStart] = useState(150);
  const [hours, setHours] = useState(9);
  const [level, setLevel] = useState<QuietLevelId>('night');

  const length = hours * 60;
  const slowdown = data.slowdown[level];
  const plan = planNight(start, length, QUIET, slowdown);
  const added = plan.finish - (start + length);
  const parts = plan.quiet
    ? [
        { key: 'before', from: start, to: plan.quiet.from, quiet: false },
        { key: 'quiet', from: plan.quiet.from, to: plan.quiet.to, quiet: true },
        { key: 'after', from: plan.quiet.to, to: plan.finish, quiet: false },
      ].filter((p) => p.to - p.from > 0.5)
    : [{ key: 'before', from: start, to: plan.finish, quiet: false }];

  return (
    <div className="hours">
      <div className="hours__sky on-night" aria-hidden="true">
        <span className="hours__moon" />
        <span className="hours__window" style={{ left: share(QUIET.from), width: share(QUIET.to - QUIET.from) }}>
          <span>{t.quietHours}</span>
        </span>
        <div className="hours__lane hours__lane--sliced">
          <span className="hours__bar" style={{ left: share(start), width: share(length) }}>
            <span>{sliced}</span>
          </span>
          <span className="hours__end" style={{ left: share(start + length) }}>
            {clock(start + length)}
          </span>
        </div>
        <div className="hours__lane hours__lane--hush">
          {parts.map((p) => (
            <span
              key={p.key}
              className={`hours__bar${p.quiet ? ` hours__bar--quiet level-fill--${level}` : ''}`}
              style={{ left: share(p.from), width: `calc(${share(p.to - p.from)} - 2px)` }}
            >
              {p.quiet ? <span>{LEVEL_LOOK[level].name}</span> : null}
            </span>
          ))}
          <span className="hours__end" style={{ left: share(plan.finish) }}>
            {clock(plan.finish)}
          </span>
        </div>
        <div className="hours__ticks">
          {TICKS.map((h) => (
            <span key={h} style={{ left: share(h * 60) }}>
              {clock(h * 60)}
            </span>
          ))}
        </div>
      </div>

      <div className="hours__controls">
        <label className="hours__slider">
          <span>
            {t.starts} <strong className="mono">{clock(start)}</strong>
          </span>
          <input type="range" min={0} max={360} step={15} value={start} aria-valuetext={clock(start)} onChange={(e) => setStart(Number(e.currentTarget.value))} />
        </label>
        <label className="hours__slider">
          <span>
            {t.takes} <strong className="mono">{duration(length * 60)}</strong>
          </span>
          <input type="range" min={2} max={12} step={0.5} value={hours} aria-valuetext={duration(length * 60)} onChange={(e) => setHours(Number(e.currentTarget.value))} />
        </label>
        <fieldset className="segments">
          <legend className="sr-only">{t.level}</legend>
          {QUIET_LEVELS.map((id) => (
            <label key={id}>
              <input className="sr-only" type="radio" name="hours-level" checked={level === id} onChange={() => setLevel(id)} />
              <span>{LEVEL_LOOK[id].name}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <p className="hours__answer" role="status">
        {plan.quiet ? t.answer(clock(plan.quiet.from), clock(plan.quiet.to), clock(plan.finish), <strong>{t.later(duration(added * 60))}</strong>) : t.nothing(clock(plan.finish))}
      </p>
      <p className="hours__note">{t.note(percent(slowdown * 100), LEVEL_LOOK[level].name)}</p>
    </div>
  );
}
