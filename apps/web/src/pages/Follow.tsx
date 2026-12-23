import { useEffect, useMemo, useState } from 'react';
import { decodePlan, type PlanTimeline } from '@u1-hush/acoustics';
import { PageTop } from '../components/PageTop';
import { Switch } from '../components/Switch';
import type { Axis } from '../lib/axis';
import { shareAt } from '../lib/axis';
import { momentOf, startFromFirstLayer, type Moment } from '../lib/follow';
import { useCommon } from '../i18n/common';
import { InCommon } from '../i18n/common/InCommon';
import { en, type FollowTexts } from '../i18n/follow/en';
import { usePart } from '../i18n/language';
import { fromDateTimeInputValue, runtimeUtcOffset, toDateTimeInputValue } from '../lib/format';
import { useNow } from '../lib/hooks';
import { levelKey, levelNameIn } from '../lib/levels';
import { followedFromRoute, PATHS, type Followed, type Route } from '../lib/route';
import { skyOver } from '../lib/sky';
import '../styles/follow.css';

const KEPT = 'hush-followed';

/** The print last followed here, with the start as it was put right. */
function keptPrint(): Followed | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Partial<Followed> | null;
    return kept && typeof kept.plan === 'string' && typeof kept.startAt === 'number' ? { name: String(kept.name ?? ''), plan: kept.plan, startAt: kept.startAt } : null;
  } catch {
    return null;
  }
}

function readPlan(text: string | undefined): PlanTimeline | null {
  try {
    return text ? decodePlan(text) : null;
  } catch {
    return null;
  }
}

const useWords = (): FollowTexts => usePart('follow') ?? en;

/** A print on another screen than the one it was made quiet on: when the noise changes, and when it is done. */
export function FollowPage({ route }: { route: Route }) {
  return (
    <InCommon>
      <Follow route={route} />
    </InCommon>
  );
}

function Follow({ route }: { route: Route }) {
  const t = useWords();
  const linked = useMemo(() => followedFromRoute(route), [route]);
  const [print, setPrint] = useState<Followed | null>(null);
  useEffect(() => {
    const kept = keptPrint();
    // The same link opened again keeps the start that was put right here.
    setPrint(linked && linked.plan !== kept?.plan ? linked : kept);
  }, [linked]);
  useEffect(() => {
    if (!print) return;
    try {
      localStorage.setItem(KEPT, JSON.stringify(print));
    } catch {
      // Private windows may refuse: the print is followed as long as the page is open.
    }
  }, [print]);
  const plan = useMemo(() => readPlan(print?.plan), [print?.plan]);
  if (print && plan) return <Following print={print} plan={plan} onStart={(startAt) => setPrint({ ...print, startAt })} />;
  return <PageTop title={t.title} lede={t.lede((words) => <a href={`#${PATHS.quiet}`}>{words}</a>)} />;
}

function headline(t: FollowTexts, { phase, nextAt, nextLevel, doneAt }: Moment, clock: (at: number) => string, levelName: (id: string) => string): string {
  if (phase === 'done') return t.done(clock(doneAt));
  if (phase === 'before') return t.notStarted;
  if (phase === 'quiet') return nextAt === null ? t.quietToTheEnd : t.quietUntil(clock(nextAt));
  return nextAt === null ? t.fullToTheEnd : t.fullUntil(clock(nextAt), levelName(nextLevel ?? ''));
}

function Following({ print, plan, onStart }: { print: Followed; plan: PlanTimeline; onStart: (startAt: number) => void }) {
  const t = useWords();
  const { format, levels } = useCommon();
  const levelName = (id: string): string => levelNameIn(levels, id);
  const now = useNow(1000);
  const { startAt } = print;
  const offset = runtimeUtcOffset(startAt);
  const clock = (at: number): string => format.clock(at, offset);
  const moment = momentOf(plan, startAt, now);
  const { phase, level, doneAt } = moment;
  const left = (doneAt - now) / 1000;
  return (
    <>
      <PageTop
        title={headline(t, moment, clock, levelName)}
        lede={
          phase === 'done'
            ? t.waiting(print.name || null)
            : phase === 'before'
              ? t.planned(format.clockWithDay(startAt, now, offset), format.clockWithDay(doneAt, startAt, offset))
              : t.left(format.durationWords(left), format.clockWithDay(doneAt, now, offset))
        }
      />
      <div className="page page--narrow follow">
        <section aria-label={t.tonight}>
          <NightBar plan={plan} startAt={startAt} now={now} offset={offset} />
          <dl className="follow__facts">
            <div>
              <dt>{t.print}</dt>
              <dd>{print.name || t.yours}</dd>
            </div>
            <div>
              <dt>{t.now}</dt>
              <dd>
                <span className={`legend__swatch level-fill--${levelKey(level)}`} aria-hidden="true" />{' '}
                {phase === 'done' ? t.states.done : phase === 'before' ? t.states.before : level === 'normal' ? t.states.full : levelName(level)}
              </dd>
            </div>
            {moment.nextAt === null ? null : (
              <div>
                <dt>{moment.nextLevel === 'normal' ? t.fullAgain : t.begins(levelName(moment.nextLevel ?? ''))}</dt>
                <dd>{t.in(format.durationWords((moment.nextAt - now) / 1000))}</dd>
              </div>
            )}
          </dl>
        </section>

        <section className="panel follow__right" aria-labelledby="follow-right">
          <h2 id="follow-right">{t.right}</h2>
          <p>{t.heating}</p>
          <div className="follow__fix">
            <button type="button" className="button button--primary" onClick={() => onStart(startFromFirstLayer(plan, Date.now()))}>
              {t.firstLayer}
            </button>
            <label className="follow__start">
              {t.startedAt}
              <input
                type="datetime-local"
                value={toDateTimeInputValue(startAt)}
                onChange={(event) => {
                  const at = fromDateTimeInputValue(event.currentTarget.value);
                  if (at !== null) onStart(at);
                }}
              />
            </label>
          </div>
          <KeepAwake />
          <p className="muted small">{t.offline}</p>
        </section>
      </div>
    </>
  );
}

/** The print against the sky of its night. */
function NightBar({ plan, startAt, now, offset }: { plan: PlanTimeline; startAt: number; now: number; offset: number }) {
  const { format } = useCommon();
  const length = plan.totalSeconds * 1000;
  const axis: Axis = { from: startAt, to: startAt + length };
  const quiet = plan.segments.filter((segment) => segment.quiet);
  const place = (seconds: number): string => `${(seconds * 1000 * 100) / length}%`;
  const changes = [0, ...plan.segments.filter((segment, i) => i > 0 && segment.quiet !== plan.segments[i - 1]?.quiet).map((segment) => segment.start), plan.totalSeconds];
  // Two times closer than a label is wide would lie on each other.
  const shown = changes.filter((at, i) => i === 0 || i === changes.length - 1 || (at / plan.totalSeconds > 0.16 && at / plan.totalSeconds < 0.84 && at - (changes[i - 1] ?? 0) > plan.totalSeconds * 0.16));
  const share = shareAt(axis, now);
  return (
    <div className="night-bar" aria-hidden="true">
      <div className="night-bar__sky" style={{ background: skyOver(axis, offset) }}>
        {quiet.map((segment) => (
          <span key={segment.start} className={`level-fill--${levelKey(segment.level)}`} style={{ left: place(segment.start), width: place(segment.end - segment.start) }} />
        ))}
        {share >= 0 && share <= 1 ? <i style={{ left: `${share * 100}%` }} /> : null}
      </div>
      <div className="night-bar__times">
        {shown.map((at) => (
          <span key={at} style={{ left: place(at) }}>
            {format.clockTick(startAt + at * 1000, offset)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Next to the bed the page is a clock, which a phone would switch off after a minute. */
function KeepAwake() {
  const t = useWords();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    let lock: WakeLockSentinel | null = null;
    let live = true;
    const ask = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (live) lock = got;
        else void got.release();
      } catch {
        if (live) setOn(false);
      }
    };
    void ask();
    // The browser lets go whenever the page is put away.
    document.addEventListener('visibilitychange', ask);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [on]);
  return 'wakeLock' in navigator ? <Switch checked={on} onChange={setOn} label={t.awake} /> : null;
}
