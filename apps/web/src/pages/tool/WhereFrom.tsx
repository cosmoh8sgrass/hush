import { joltSources } from '@u1-hush/core';
import { REPO_URL } from '../../components/Chrome';
import { ArrowRightIcon, DownloadIcon } from '../../components/icons';
import type { PlateOutcome } from '../../engine';
import { useLinkLanguage } from '../../i18n/language';
import { useWords } from '../../i18n/tool';
import { PATHS } from '../../lib/route';
import { keepPicks } from '../two/picks';
import { savePreset } from './presets';

interface WhereFromProps {
  outcome: PlateOutcome;
  /** The file as sliced. */
  sliced: Blob;
  sourceName: string;
}

/** What makes the print jolt, and what to change in the slicer for a calmer next one. */
export function WhereFrom({ outcome, sliced, sourceName }: WhereFromProps) {
  const { from: t, reuse, format } = useWords();
  const langOf = useLinkLanguage();
  const { report, advice, presets } = outcome;
  const sources = joltSources(report.before.stats.hardStartsByFeature);
  const [most] = sources;
  if (!most) return null;
  const hops = Math.round(report.before.stats.zReversals / 2);
  return (
    <div className="result__columns">
      <section className="panel" aria-labelledby="from-title">
        <h3 id="from-title">{t.title}</h3>
        <p className="muted">{t.whole(format.number(report.before.stats.hardStarts))}</p>
        <table className="sources" aria-labelledby="from-title">
          <tbody>
            {sources.map(({ id, count }) => (
              <tr key={id}>
                <th scope="row">{t.sources[id]}</th>
                <td className="sources__bar" aria-hidden="true">
                  <span style={{ width: `${(count / most.count) * 100}%` }} />
                </td>
                <td className="sources__count">{format.number(count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel" aria-labelledby="advice-title">
        <h3 id="advice-title">{t.advice}</h3>
        {advice.length === 0 ? (
          <p>{t.noAdvice}</p>
        ) : (
          <>
            <ul className="advice">
              {advice.map((each) => {
                const { where, setting, value, why } = t.setting(each, hops);
                return (
                  <li key={each.id}>
                    <p>
                      {setting}
                      {format.gap}
                      <strong>{value}</strong>
                    </p>
                    <p className="muted small">{format.join(where, why)}</p>
                  </li>
                );
              })}
            </ul>
            {presets.advised ? (
              <div className="preset">
                <button type="button" className="button button--small" onClick={() => savePreset(presets.advised)}>
                  <DownloadIcon size={16} /> {t.savePreset}
                </button>
                <span className="muted small">
                  {format.join(reuse.presetNote, advice.some(({ preset }) => preset === 'printer') ? t.zHopByHand : '')}
                </span>
              </div>
            ) : null}
            <p className="muted small">
              {t.tried((words) => (
                <a href={`${REPO_URL}/blob/main/docs/SLICE-QUIETER.md`} hrefLang={langOf(REPO_URL)} rel="noreferrer">
                  {words}
                </a>
              ))}
            </p>
          </>
        )}
        <p>
          <a className="more" href={`#${PATHS.twoFiles}`} hrefLang={langOf(`#${PATHS.twoFiles}`)} onClick={() => keepPicks([{ file: new File([sliced], sourceName), plate: outcome.name }, null])}>
            {t.compare} <ArrowRightIcon size={16} />
          </a>
        </p>
      </section>
    </div>
  );
}
