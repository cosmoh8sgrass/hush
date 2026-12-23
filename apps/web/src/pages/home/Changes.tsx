import { LEVELS, STOCK } from '@u1-hush/core';
import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { DOCK_FAST_MOVE_SPEED, SLICED_XY_ACCEL } from '../../lib/physics';
import { PATHS } from '../../lib/route';

const NIGHT = LEVELS.night;

const CHANGES = [
  { key: 'travel', from: STOCK.maxVelocity, to: NIGHT.travelSpeed, unit: 'mm/s' },
  { key: 'accel', from: SLICED_XY_ACCEL, to: NIGHT.accel, unit: 'mm/s²' },
  { key: 'bed', from: STOCK.maxZAccel, to: NIGHT.zAccel, unit: 'mm/s²' },
  { key: 'dock', from: DOCK_FAST_MOVE_SPEED, to: NIGHT.dockSpeed, unit: 'mm/s' },
] as const;

export function Changes() {
  const { changes: t, number } = useTexts();
  const langOf = useLinkLanguage();
  return (
    <section className="band" aria-labelledby="changes-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="changes-title">{t.title}</h2>
          <p>{t.lede}</p>
        </div>
        <ul className="changes">
          {CHANGES.map((c) => {
            const to = c.to ?? c.from;
            const words = t[c.key];
            return (
              <li key={c.key}>
                <h3>{words.title}</h3>
                <p className="changes__heard">{words.heard}</p>
                <p className="changes__numbers">
                  <span className="sr-only">{t.fromTo(words.what, number(c.from), `${number(to)} ${c.unit}`)}</span>
                  <span aria-hidden="true">
                    {number(to)} <small>{c.unit}</small>
                  </span>
                </p>
                <div className="changes__bars" aria-hidden="true">
                  <span className="changes__bar changes__bar--from" />
                  <span className="changes__bar level-fill--night" style={{ width: `${(to / c.from) * 100}%` }} />
                </div>
                <p className="changes__from" aria-hidden="true">
                  {t.from(words.what, number(c.from))}
                </p>
              </li>
            );
          })}
        </ul>
        <p>
          <a className="more" href={`#${PATHS.how}`} hrefLang={langOf(`#${PATHS.how}`)}>
            {t.more} <ArrowRightIcon size={16} />
          </a>
        </p>
      </div>
    </section>
  );
}
