import { LEVELS, STOCK } from '@u1-hush/core';
import { useEffect, useState } from 'react';
import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import data from '../../scene/ridges.json';
import type { RidgeLevel } from '../../scene/ridges';

const CHOICES: readonly RidgeLevel[] = ['normal', ...QUIET_LEVELS];
/** Long enough to take in the peaks before they come down. */
const SHOW_SLICED_MS = 1600;

export function Hero() {
  const { hero: t, sliced, number, duration } = useTexts();
  const langOf = useLinkLanguage();
  const [level, setLevel] = useState<RidgeLevel>('normal');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    const timer = setTimeout(() => setLevel('night'), SHOW_SLICED_MS);
    return () => clearTimeout(timer);
  }, [touched]);

  const added = data.seconds[level] - data.seconds.normal;
  const travel = level === 'normal' ? STOCK.maxVelocity : (LEVELS[level].travelSpeed ?? STOCK.maxVelocity);

  return (
    <section className="hero on-night">
      <Landscape level={level} sky="night" light className="scene--drift" />
      <div className="hero__inner">
        <h1>{t.title}</h1>
        <p className="hero__lede">{t.lede}</p>
        {t.english ? <p className="hero__english">{t.english}</p> : null}
        <div className="hero__actions">
          <a className="button button--light button--large" href={`#${PATHS.quiet}`} hrefLang={langOf(`#${PATHS.quiet}`)}>
            {t.quiet} <ArrowRightIcon size={18} />
          </a>
          <a className="button button--glass button--large" href={`#${PATHS.test}`} hrefLang={langOf(`#${PATHS.test}`)}>
            {t.measure}
          </a>
        </div>
      </div>

      <div className="dial">
        <fieldset className="segments">
          <legend className="sr-only">{t.show}</legend>
          {CHOICES.map((choice) => (
            <label key={choice}>
              <input
                className="sr-only"
                type="radio"
                name="hero-level"
                checked={level === choice}
                onChange={() => {
                  setTouched(true);
                  setLevel(choice);
                }}
              />
              <span>{choice === 'normal' ? sliced : LEVEL_LOOK[choice].name}</span>
            </label>
          ))}
        </fieldset>
        <dl className="dial__facts">
          <div>
            <dt>{t.travel}</dt>
            <dd>{number(travel)} mm/s</dd>
          </div>
          <div>
            <dt>{t.takes}</dt>
            <dd>
              {duration(data.seconds[level])}
              {added > 0 ? <span className="dial__added">+{duration(added)}</span> : null}
            </dd>
          </div>
        </dl>
        <p className="dial__note">{t.note}</p>
      </div>
    </section>
  );
}
