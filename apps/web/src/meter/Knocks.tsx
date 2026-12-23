import type { KnockComparison } from '@u1-hush/acoustics';
import { knockSentences } from './kindwords';

/** Knocks a minute, normal against quiet. */
export function Knocks({ knocks }: { knocks: KnockComparison }) {
  const { normal, quiet } = knocks;
  return (
    <section className="hm-knocks">
      <h3>Knocks</h3>
      <dl className="hm-knocks__pair">
        <div>
          <dt>Normal</dt>
          <dd>
            <strong className="hm-num">{normal.perMinute.toFixed(1)}</strong> a minute
          </dd>
        </div>
        <div>
          <dt>Quiet</dt>
          <dd>
            <strong className="hm-num">{quiet.perMinute.toFixed(1)}</strong> a minute
          </dd>
        </div>
      </dl>
      {knockSentences(knocks).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </section>
  );
}
