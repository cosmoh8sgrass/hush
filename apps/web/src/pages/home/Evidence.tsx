import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { EVIDENCE } from '../../lib/evidence';
import { PATHS } from '../../lib/route';

/** Three levels by three ways of timing a print: one row each. */
const ROWS = 9;

/** One square per run. They fill in once, from the left, when they come into view. */
export function Evidence() {
  const { evidence: t, number } = useTexts();
  const langOf = useLinkLanguage();
  const { accepted, runs, files, movesChecked, capViolations } = EVIDENCE.wider;
  const field = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), { threshold: 0.35 });
    watch.observe(field.current!);
    return () => watch.disconnect();
  }, []);

  return (
    <section className="band band--tint" aria-labelledby="evidence-title">
      <div className="wrap evidence">
        <div className="section-head">
          <h2 id="evidence-title">{t.title}</h2>
          <p>{t.lede}</p>
        </div>
        <div
          ref={field}
          className={`runs${seen ? ' runs--seen' : ''}`}
          role="img"
          aria-label={t.picture(accepted, runs)}
        >
          {Array.from({ length: runs }, (_, i) => (
            <span key={i} className={`runs__run runs__run--${Math.floor((i % ROWS) / 3)}`} style={{ transitionDelay: `${Math.floor(i / ROWS) * 14 + (i % ROWS) * 9}ms` }} />
          ))}
        </div>
        <dl className="figures">
          <div>
            <dd>{t.accepted(accepted, runs)}</dd>
            <dt>{t.acceptedWhat(files)}</dt>
          </div>
          <div>
            <dd>{number(movesChecked)}</dd>
            <dt>{t.moves}</dt>
          </div>
          <div>
            <dd>{capViolations}</dd>
            <dt>{t.over}</dt>
          </div>
        </dl>
        <p>
          <a className="more" href={`#${PATHS.proof}`} hrefLang={langOf(`#${PATHS.proof}`)}>
            {t.more} <ArrowRightIcon size={16} />
          </a>
        </p>
      </div>
    </section>
  );
}
