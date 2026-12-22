import { useMemo, useState } from 'react';
import type { LayerTrace } from '../engine';
import { EDIT_NAMES, editWords, type EditKind } from '../lib/edits';
import { formatNumber } from '../lib/format';

const ROWS = 60;

/** Every line Hush changed in one layer, next to the line as sliced. */
export function ChangedLines({ trace, layer }: { trace: LayerTrace; layer: number }) {
  const [kind, setKind] = useState<EditKind | null>(null);
  const [all, setAll] = useState(false);
  const edits = useMemo(() => trace.edits.map((edit) => ({ ...edit, ...editWords(edit) })), [trace]);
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
        {formatNumber(edits.length)} of the {formatNumber(trace.lines)} lines of layer {layer + 1}. Where the nozzle goes, how much it extrudes and how hot it is stay exactly as sliced. In the file every changed
        line keeps its sliced values at its end, which is how Undo gives your file back byte for byte.
      </p>
      <div className="lines__kinds" role="group" aria-label="Show">
        <button type="button" className="chip" aria-pressed={picked === null} onClick={() => setKind(null)}>
          All {formatNumber(edits.length)}
        </button>
        {counts.map(([each, count]) => (
          <button key={each} type="button" className="chip" aria-pressed={picked === each} onClick={() => setKind(each)}>
            {EDIT_NAMES[each]} {formatNumber(count)}
          </button>
        ))}
      </div>
      <div className="table-scroll lines__scroll" tabIndex={0} role="region" aria-label="Changed lines">
        <table className="data-table lines">
          <thead>
            <tr>
              <th scope="col" className="num">
                Line
              </th>
              <th scope="col">As sliced</th>
              <th scope="col">In the quiet file</th>
              <th scope="col">In words</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, all ? undefined : ROWS).map((edit) => (
              <tr key={edit.line}>
                <td className="num muted">{edit.line}</td>
                {edit.sliced === null ? (
                  <td className="muted lines__none">Not there</td>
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
          Show all {formatNumber(shown.length)}
        </button>
      ) : null}
    </>
  );
}
