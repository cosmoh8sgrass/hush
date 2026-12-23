import type { LevelsResult } from '@u1-hush/acoustics';
import { levelKey, levelName } from '../lib/levels';
import { levelsHeadline, levelsSentences } from './levelwords';
import { interval, signed } from './words';

/** Which level is enough, from one print that tried them in turn. */
export function LevelsView({ result }: { result: LevelsResult }) {
  const { levels, enough } = result;
  // One scale for all, from no difference to the far end of the widest interval.
  const most = Math.max(3, ...levels.map(({ ci95 }) => Math.max(0 - ci95[0], ci95[1])));
  const share = (db: number): number => (100 * Math.max(0, 0 - db)) / most;
  return (
    <>
      <div className="hm-figure">
        <p className="hm-figure__label">Three levels in one print</p>
        <p className="hm-night__headline">{levelsHeadline(result)}</p>
      </div>
      {levelsSentences(result).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <table className="hm-bars hm-levels">
        <caption>Quieter than normal printing by</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Level</th>
            <th scope="col">Quiet minus normal</th>
            <th scope="col">95 % interval</th>
          </tr>
        </thead>
        <tbody>
          {levels.map(({ level, db, ci95 }, i) => {
            const [low, high] = interval(ci95);
            return (
              <tr key={level} className={i === enough ? 'hm-levels--enough' : undefined}>
                <th scope="row">{levelName(level)}</th>
                <td className="hm-levels__value">
                  <span className="hm-levels__scale" aria-hidden="true">
                    <span className={`hm-levels__bar level-fill--${levelKey(level)}`} style={{ width: `${share(db)}%` }} />
                    <span className="hm-levels__reach" style={{ left: `${share(ci95[1])}%`, width: `${share(ci95[0]) - share(ci95[1])}%` }} />
                  </span>
                  <span className="hm-num">{signed(db)} dB</span>
                </td>
                <td className="hm-bars__note hm-num">
                  {low} to {high}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">The thin line is the 95 % interval. 3 dB less is half the sound power; about 10 dB less sounds roughly half as loud.</p>
    </>
  );
}
