import { useMemo, useState } from 'react';
import type { LayerTrace } from '../engine';
import { useWords } from '../i18n/tool';
import { editWords, type EditKind } from '../lib/edits';

const ROWS = 60;

/** Every line Hush changed in one layer, next to the line as sliced. */
export function ChangedLines({ trace, layer }: { trace: LayerTrace; layer: number }) {
  const words = useWords();
  const { lines: t, format } = words;
  const [kind, setKind] = useState<EditKind | null>(null);
  const [all, setAll] = useState(false);
  const edits = useMemo(() => trace.edits.map((edit) => ({ ...edit, ...editWords(edit, words) })), [trace, words]);
  const counts = useMemo(() => {
    const found = new Map<EditKind, number>();
    for (const edit of edits) found.set(edit.kind, (found.get(edit.kind) ?? 0) + 1);
    return [...found].sort((a, b) => b[1] - a[1]);
  }, [edits]);
  // Another layer may have none of the kind that was picked.
  const picked = counts.some(([each]) => each === kind) ? kind : null;
  const shown = picked ? edits.filter((edit) => edit.kind === picked) : edits;

  return (
    <>
      <p className="muted small">
        {t.about(format.number(edits.length), format.number(trace.lines), layer + 1)}
      </p>
      <div className="lines__kinds" role="group" aria-label={t.show}>
        <button type="button" className="chip" aria-pressed={picked === null} onClick={() => setKind(null)}>
          {t.all(format.number(edits.length))}
        </button>
        {counts.map(([each, count]) => (
          <button key={each} type="button" className="chip" aria-pressed={picked === each} onClick={() => setKind(each)}>
            {t.kinds[each]} {format.number(count)}
          </button>
        ))}
      </div>
      <div className="table-scroll lines__scroll" tabIndex={0} role="region" aria-label={t.label}>
        <table className="data-table lines">
          <thead>
            <tr>
              <th scope="col" className="num">
                {t.line}
              </th>
              <th scope="col">{t.sliced}</th>
              <th scope="col">{t.quiet}</th>
              <th scope="col">{t.words}</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, all ? undefined : ROWS).map((edit) => (
              <tr key={edit.line}>
                <td className="num muted">{edit.line}</td>
                {edit.sliced === null ? (
                  <td className="muted lines__none">{t.notThere}</td>
                ) : (
                  <td>
                    <code>{edit.sliced}</code>
                  </td>
                )}
                <td>
                  <code>{edit.quiet}</code>
                </td>
                <td>{edit.words}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!all && shown.length > ROWS ? (
        <button type="button" className="button button--small" onClick={() => setAll(true)}>
          {t.showAll(format.number(shown.length))}
        </button>
      ) : null}
    </>
  );
}
