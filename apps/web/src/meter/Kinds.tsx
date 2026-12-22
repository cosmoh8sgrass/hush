import type { KindSplit, SoundKind } from '@u1-hush/acoustics';
import { KINDS, KIND_NAME, KIND_WHAT, toneSentence, whatIsLeft } from './kindwords';
import { signed } from './words';

const percent = (share: number): string => `${Math.round(100 * share)} %`;
/** Under this share a kind is too little of the sound for its change to mean anything. */
const TOO_LITTLE = 0.05;
/** A narrower piece has no room for its number. */
const LABEL_FROM = 0.12;

/** What the sound was made of, in normal and in quiet printing. */
export function Kinds({ normal, quiet }: { normal: KindSplit; quiet: KindSplit }) {
  const tone = toneSentence(normal.tone, quiet.tone);
  const change = (kind: SoundKind): string => {
    if (Math.min(normal.shares[kind], quiet.shares[kind]) < TOO_LITTLE) return '';
    const db = signed(quiet.leqDb - normal.leqDb + 10 * Math.log10(quiet.shares[kind] / normal.shares[kind]), 0);
    return db === '0' ? ', as loud as before' : `, ${db} dB`;
  };
  return (
    <section className="hm-kinds">
      <h3>What kind of sound it was</h3>
      <div aria-hidden="true">
        {[{ name: 'Normal', split: normal }, { name: 'Quiet', split: quiet }].map(({ name, split }) => (
          <div key={name} className="hm-kinds__row">
            <span>{name}</span>
            <div className="hm-kinds__bar">
              {KINDS.map((kind) => (
                <i key={kind} className={`hm-kinds__part hm-kinds__part--${kind}`} style={{ flexGrow: split.shares[kind] }}>
                  {split.shares[kind] >= LABEL_FROM ? percent(split.shares[kind]) : ''}
                </i>
              ))}
            </div>
          </div>
        ))}
      </div>
      <dl className="hm-kinds__list">
        {KINDS.map((kind) => (
          <div key={kind}>
            <dt>
              <span className={`hm-kinds__swatch hm-kinds__part--${kind}`} aria-hidden="true" />
              {KIND_NAME[kind]}
            </dt>
            <dd>
              Normal {percent(normal.shares[kind])}, quiet {percent(quiet.shares[kind])}
              {change(kind)}. <span className="hm-kinds__what">{KIND_WHAT[kind]}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p>{whatIsLeft(quiet)}</p>
      {tone ? <p>{tone}</p> : null}
      <details className="disclosure">
        <summary>What this cannot tell apart</summary>
        <ul className="hm-notes">
          <li>The shares are estimates without an interval. On made-up printers they were within about 10 points.</li>
          <li>Steady sound can be a fan, a fridge or the street. It can also be a motor that hardly ever stopped, so take it as the most the fans can be.</li>
          <li>Movement is the motors and everything they shake. The phone does not know whether a motor, a belt or a panel made it.</li>
          <li>A knock can be a Z-hop, a tool being docked, or a door. A very short fast move can count as one too.</li>
        </ul>
      </details>
    </section>
  );
}
