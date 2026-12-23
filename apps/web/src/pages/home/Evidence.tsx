import { useEffect, useRef, useState } from 'react';
import { REPO_URL } from '../../components/Chrome';
import { ArrowRightIcon } from '../../components/icons';
import { EVIDENCE } from '../../lib/evidence';
import { formatNumber } from '../../lib/format';

/** Three levels by three ways of timing a print: one row each. */
const ROWS = 9;

/** One square per run. They fill in once, from the left, when they come into view. */
export function Evidence() {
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
          <h2 id="evidence-title">Checked move by move in Snapmaker's own firmware code</h2>
          <p>
            Every square is one quiet file, planned by the U1's firmware on a PC. It accepted all of them, and no quiet layer had a move over its cap. The part a PC cannot check is
            the sound.
          </p>
        </div>
        <div
          ref={field}
          className={`runs${seen ? ' runs--seen' : ''}`}
          role="img"
          aria-label={`${EVIDENCE.wider.accepted} of ${EVIDENCE.wider.runs} runs accepted`}
        >
          {Array.from({ length: EVIDENCE.wider.runs }, (_, i) => (
            <span key={i} className={`runs__run runs__run--${Math.floor((i % ROWS) / 3)}`} style={{ transitionDelay: `${Math.floor(i / ROWS) * 14 + (i % ROWS) * 9}ms` }} />
          ))}
        </div>
        <dl className="figures">
          <div>
            <dd>
              {EVIDENCE.wider.accepted} <span>of {EVIDENCE.wider.runs}</span>
            </dd>
            <dt>quiet files accepted, from {EVIDENCE.wider.files} sliced files at three levels</dt>
          </div>
          <div>
            <dd>{formatNumber(EVIDENCE.wider.movesChecked)}</dd>
            <dt>moves in quiet layers compared with the level's caps</dt>
          </div>
          <div>
            <dd>{EVIDENCE.wider.capViolations}</dd>
            <dt>moves over a cap</dt>
          </div>
        </dl>
        <p>
          <a className="more" href={`${REPO_URL}/blob/main/verify/EVIDENCE.md`} rel="noreferrer">
            Read the evidence and run it yourself <ArrowRightIcon size={16} />
          </a>
        </p>
      </div>
    </section>
  );
}
