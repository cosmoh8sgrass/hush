import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import { SAMPLE_PRINTS } from '../tool/samples';
import meter from './product/meter.webp';

const LIE = { horizon: 0.86, front: 1.04, tall: [0.08, 0.2] } as const;

export function Measure() {
  const { measure: t } = useTexts();
  const langOf = useLinkLanguage();
  return (
    <section className="band" aria-labelledby="measure-title">
      <div className="wrap">
        <div className="measure on-night">
          <Landscape level="night" sky="dusk" hills={7} lie={LIE} />
          <div className="measure__text">
            <h2 id="measure-title">{t.title}</h2>
            <p>{t.text}</p>
            <p className="measure__needs">{t.needs(SAMPLE_PRINTS[1]!.grams)}</p>
            <a className="button button--light button--large" href={`#${PATHS.test}`} hrefLang={langOf(`#${PATHS.test}`)}>
              {t.get} <ArrowRightIcon size={18} />
            </a>
          </div>
          <div className="phone phone--cut">
            <img src={meter} width={390} height={844} alt={t.picture} loading="lazy" decoding="async" />
          </div>
        </div>
      </div>
    </section>
  );
}
