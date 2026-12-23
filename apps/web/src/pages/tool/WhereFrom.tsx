import { joltSources } from '@u1-hush/core';
import { REPO_URL } from '../../components/Chrome';
import { ArrowRightIcon, DownloadIcon } from '../../components/icons';
import type { PlateOutcome } from '../../engine';
import { formatNumber } from '../../lib/format';
import { PATHS } from '../../lib/route';
import { keepPicks } from '../two/picks';
import { PRESET_NOTE, savePreset } from './presets';

interface WhereFromProps {
  outcome: PlateOutcome;
  /** The file as sliced. */
  sliced: Blob;
  sourceName: string;
}

/** What makes the print jolt, and what to change in the slicer for a calmer next one. */
export function WhereFrom({ outcome, sliced, sourceName }: WhereFromProps) {
  const { report, advice, presets } = outcome;
  const sources = joltSources(report.before.stats.hardStartsByFeature);
  const [most] = sources;
  if (!most) return null;
  return (
    <div className="result__columns">
      <section className="panel" aria-labelledby="from-title">
        <h3 id="from-title">Where the jolts come from</h3>
        <p className="muted">The whole print as sliced: {formatNumber(report.before.stats.hardStarts)} jolts.</p>
        <table className="sources" aria-labelledby="from-title">
          <tbody>
            {sources.map(({ id, name, count }) => (
              <tr key={id}>
                <th scope="row">{name}</th>
                <td className="sources__bar" aria-hidden="true">
                  <span style={{ width: `${(count / most.count) * 100}%` }} />
                </td>
                <td className="sources__count">{formatNumber(count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel" aria-labelledby="advice-title">
        <h3 id="advice-title">Next time you slice it</h3>
        {advice.length === 0 ? (
          <p>This file already has the slicer settings that helped our test prints.</p>
        ) : (
          <>
            <ul className="advice">
              {advice.map(({ id, where, setting, value, why }) => (
                <li key={id}>
                  <p>
                    {setting}: <strong>{value}</strong>
                  </p>
                  <p className="muted small">
                    {where}. {why}
                  </p>
                </li>
              ))}
            </ul>
            {presets.advised ? (
              <div className="preset">
                <button type="button" className="button button--small" onClick={() => savePreset(presets.advised)}>
                  <DownloadIcon size={16} /> Save as a slicer preset
                </button>
                <span className="muted small">
                  {PRESET_NOTE}
                  {advice.some(({ preset }) => preset === 'printer') ? ' Z-Hop is a setting of the printer, so set that one by hand.' : ''}
                </span>
              </div>
            ) : null}
            <p className="muted small">
              On our seven test prints, hops over top surfaces only left the bed 78 to 100 % fewer moves. Concentric and combined infill together left 14 to 72 % fewer
              jolts, and Night took 2 to 18 % less time.{' '}
              <a href={`${REPO_URL}/blob/main/docs/SLICE-QUIETER.md`} rel="noreferrer">
                All the settings we tried
              </a>
            </p>
          </>
        )}
        <p>
          <a className="more" href={`#${PATHS.twoFiles}`} onClick={() => keepPicks([{ file: new File([sliced], sourceName), plate: outcome.name }, null])}>
            Sliced it again? Compare the two files <ArrowRightIcon size={16} />
          </a>
        </p>
      </section>
    </div>
  );
}
