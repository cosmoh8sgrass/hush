import { LEVELS, STOCK } from '@u1-hush/core';
import { useEffect, useState } from 'react';
import { ArrowRightIcon } from '../../components/icons';
import { formatDuration, formatNumber } from '../../lib/format';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import data from '../../scene/ridges.json';
import type { RidgeLevel } from '../../scene/ridges';

const CHOICES: readonly RidgeLevel[] = ['normal', ...QUIET_LEVELS];
/** Long enough to take in the peaks before they come down. */
const SHOW_SLICED_MS = 1600;

const nameOf = (level: RidgeLevel): string => (level === 'normal' ? 'As sliced' : LEVEL_LOOK[level].name);

export function Hero() {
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
        <h1>Night mode for your Snapmaker&nbsp;U1</h1>
        <p className="hero__lede">
          Hush rewrites your sliced file so the printer moves gently while you sleep. You see the time it costs before you print.
        </p>
        <div className="hero__actions">
          <a className="button button--light button--large" href={`#${PATHS.quiet}`}>
            Quiet a file <ArrowRightIcon size={18} />
          </a>
          <a className="button button--glass button--large" href={`#${PATHS.test}`}>
            Have a U1? Measure it
          </a>
        </div>
      </div>

      <div className="dial">
        <fieldset className="segments">
          <legend className="sr-only">Show the print at a level</legend>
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
              <span>{nameOf(choice)}</span>
            </label>
          ))}
        </fieldset>
        <dl className="dial__facts">
          <div>
            <dt>Travels up to</dt>
            <dd>{formatNumber(travel)} mm/s</dd>
          </div>
          <div>
            <dt>Print takes</dt>
            <dd>
              {formatDuration(data.seconds[level])}
              {added > 0 ? <span className="dial__added">+{formatDuration(added)}</span> : null}
            </dd>
          </div>
        </dl>
        <p className="dial__note">Each hill is one layer of a real four-colour print. Its height is the toolhead's planned speed.</p>
      </div>
    </section>
  );
}
