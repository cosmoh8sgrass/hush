import { ArrowRightIcon, MicIcon } from '../../components/icons';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import { SAMPLE_PRINTS } from '../tool/samples';

const LIE = { horizon: 0.72, front: 1.04, tall: [0.12, 0.24] } as const;
/** Uneven like the real plan, and only a drawing: it has no scale. */
const BLOCKS = [3, 2, 3, 2.4, 2, 3, 2.6, 2];

export function Measure() {
  return (
    <section className="band" aria-labelledby="measure-title">
      <div className="wrap">
        <div className="measure on-night">
          <Landscape level="night" sky="dusk" hills={7} lie={LIE} />
          <div className="measure__text">
            <h2 id="measure-title">Nobody has measured it yet. You could be first.</h2>
            <p>
              Code makes no sound, so there is no decibel figure on this site. If you have a U1, print a ready-made test. It switches between normal and Night on its own, and your
              phone hears the difference.
            </p>
            <p className="measure__needs">One tap, {SAMPLE_PRINTS[1]?.grams} g of PLA, about half an hour.</p>
            <a className="button button--light button--large" href={`#${PATHS.test}`}>
              Get the test print <ArrowRightIcon size={18} />
            </a>
          </div>
          <div className="phone" aria-hidden="true">
            <div className="phone__screen">
              <p className="phone__title">Noise meter</p>
              <span className="phone__mic">
                <MicIcon size={30} />
              </span>
              <p className="phone__state">Listening</p>
              <div className="phone__wave">
                {Array.from({ length: 27 }, (_, i) => (
                  <span key={i} style={{ height: `${14 + 78 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6))}%`, animationDelay: `${(i * 137) % 900}ms` }} />
                ))}
              </div>
              <div className="phone__plan">
                {BLOCKS.map((width, i) => (
                  <span key={i} className={i % 2 ? 'level-fill--night' : 'level-fill--normal'} style={{ flexGrow: width }} />
                ))}
              </div>
              <p className="phone__legend">
                <span className="legend__swatch level-fill--normal" /> Normal <span className="legend__swatch level-fill--night" /> Night
              </p>
              <p className="phone__note">No audio is stored, and nothing is sent anywhere.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
