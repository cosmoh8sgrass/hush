import { proofLines, type FileProof } from '@u1-hush/core';
import { useEffect, useState } from 'react';
import { CheckIcon, WarningIcon } from '../../components/icons';
import { proveRun, type PlateOutcome } from '../../engine';
import { formatDuration } from '../../lib/format';

/** Above this it takes a while, so the owner says when. */
const CHECKED_UNASKED = 32 * 1024 * 1024;
/** Nothing is checked while a level is still being chosen. */
const SETTLED_MS = 700;

type State = { status: 'asked' } | { status: 'idle' } | { status: 'done'; proof: FileProof } | { status: 'failed'; message: string };

/** The quiet file held against the sliced one, line by line, by code that had no part in making it. */
export function Proof({ sliced, outcome }: { sliced: Blob; outcome: PlateOutcome }) {
  const large = outcome.gcode.size > CHECKED_UNASKED;
  const [state, setState] = useState<State>({ status: large ? 'idle' : 'asked' });
  const waiting = state.status === 'asked';

  useEffect(() => setState({ status: large ? 'idle' : 'asked' }), [outcome, large]);
  useEffect(() => {
    if (!waiting) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      proveRun(sliced, outcome, stop.signal).then(
        (proof) => setState({ status: 'done', proof }),
        (error: unknown) => {
          if (!stop.signal.aborted) setState({ status: 'failed', message: error instanceof Error ? error.message : String(error) });
        },
      );
    }, SETTLED_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [waiting, sliced, outcome]);

  return (
    <section className="panel proof" aria-labelledby="proof-title">
      <h3 id="proof-title">Still your print</h3>
      <p className="muted small">The quiet file is held against your sliced one, line by line, by a part of Hush that shares no code with the part that made it.</p>
      <div role="status">
        {state.status === 'asked' ? <p>Checking every line.</p> : null}
        {state.status === 'failed' ? <p>It could not be checked: {state.message}</p> : null}
        {state.status === 'done' && !state.proof.ok ? (
          <div className="proof__broken">
            <p>
              <WarningIcon size={18} /> Do not print this file. Something in it is not as it should be:
            </p>
            <ul>
              {(state.proof.violations.length > 0 ? state.proof.violations.slice(0, 5).map(({ message }) => message) : ['Undo does not give your sliced file back.']).map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {state.status === 'done' && state.proof.ok ? (
          <ul className="plain-list proof__list">
            {proofLines(state.proof, formatDuration).map((line) => {
              const [head, ...rest] = line.split(/(?<=[:,]) /);
              return (
                <li key={line}>
                  <CheckIcon size={16} />
                  <span>
                    <strong>{head}</strong> {rest.join(' ')}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {state.status === 'idle' ? (
        <button type="button" className="button" onClick={() => setState({ status: 'asked' })}>
          Check it now
        </button>
      ) : null}
    </section>
  );
}
