import { useEffect, useState } from 'react';
import { Notice } from '../components/Notice';
import { statedConditions } from './conditions';
import { comparedAs, KIND_TITLE, whenText } from './history';
import { deleteMeasurement, listMeasurements, type Measurement } from './store';

const SHOWN_AT_FIRST = 5;

interface EarlierProps {
  /** Whether a result is open above. Once it is closed it may have been added to the list, or described. */
  resultOpen: boolean;
  onShow: (measurement: Measurement) => void;
  /** The earlier of the two first. */
  onCompare: (first: Measurement, second: Measurement) => void;
}

/** The measurements kept on this device: look at one again, hold two against each other, delete. */
export function Earlier({ resultOpen, onShow, onCompare }: EarlierProps) {
  const [all, setAll] = useState<Measurement[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // No storage means nothing was kept, and nothing to list.
    listMeasurements().then(setAll, () => undefined);
  }, [resultOpen]);
  if (all.length === 0) return null;

  const remove = (id: string): void => {
    deleteMeasurement(id).then(
      () => {
        setAll((list) => list.filter((m) => m.id !== id));
        setChosen((ids) => ids.filter((c) => c !== id));
        setDeleting(null);
      },
      () => setFailed(true),
    );
  };
  const groupOf = (id: string) => comparedAs(all.find((m) => m.id === id)!.kind);
  // A third choice takes the place of the older one, and one of another kind of both, so the boxes never have to be cleared first.
  const choose = (id: string): void => setChosen((ids) => (ids.includes(id) ? ids.filter((c) => c !== id) : [...ids.filter((c) => groupOf(c) === groupOf(id)), id].slice(-2)));
  const pair = all.filter((m) => chosen.includes(m.id)).reverse();
  const hasPartner = ({ kind }: Measurement): boolean => comparedAs(kind) !== null && all.filter((m) => comparedAs(m.kind) === comparedAs(kind)).length > 1;
  const comparable = all.some(hasPartner);

  return (
    <section className="panel hm-panel" aria-label="Earlier measurements">
      <h2>Earlier measurements</h2>
      <p className="small muted">
        Kept in this browser only. A browser may delete what a page has stored, so save the data of the ones that matter as files.
        {comparable ? ' Tick two to compare them: a speed check with a speed check, the others with each other.' : ''}
      </p>
      <ul className="hm-earlier">
        {(whole ? all : all.slice(0, SHOWN_AT_FIRST)).map((m) => {
          const name = `${KIND_TITLE[m.kind]}, ${whenText(m.startedAt)}`;
          const said = statedConditions(m.conditions).map((row) => `${row.label}: ${row.value}`);
          return (
            <li key={m.id}>
              <div className="hm-earlier__head">
                {hasPartner(m) ? (
                  <label className="hm-earlier__pick">
                    <input type="checkbox" checked={chosen.includes(m.id)} onChange={() => choose(m.id)} aria-label={`Compare: ${name}`} />
                    <span>{name}</span>
                  </label>
                ) : (
                  <span>{name}</span>
                )}
              </div>
              <strong>{m.headline}</strong>
              {said.length > 0 ? <p className="small muted">{said.join('. ')}</p> : null}
              {deleting === m.id ? (
                <div className="hm-actions" role="group" aria-label="Delete this measurement?">
                  <button type="button" className="button button--small" onClick={() => remove(m.id)}>
                    Delete for good
                  </button>
                  <button type="button" className="button button--quiet button--small" autoFocus onClick={() => setDeleting(null)}>
                    Keep it
                  </button>
                </div>
              ) : (
                <div className="hm-actions">
                  <button type="button" className="button button--small" aria-label={`Show: ${name}`} onClick={() => onShow(m)}>
                    Show
                  </button>
                  <button type="button" className="button button--quiet button--small" aria-label={`Delete: ${name}`} onClick={() => setDeleting(m.id)}>
                    Delete
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="hm-actions">
        {comparable ? (
          <button type="button" className="button button--primary button--large" disabled={pair.length !== 2} onClick={() => onCompare(pair[0]!, pair[1]!)}>
            Compare these two
          </button>
        ) : null}
        {!whole && all.length > SHOWN_AT_FIRST ? (
          <button type="button" className="button button--quiet button--large" onClick={() => setWhole(true)}>
            Show all {all.length}
          </button>
        ) : null}
      </div>
      {failed ? <Notice tone="error">It could not be deleted. Close other tabs with this page and try again.</Notice> : null}
    </section>
  );
}
