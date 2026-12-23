import type { FileProof } from '@u1-hush/core';
import { useEffect, useState } from 'react';
import { CheckIcon, WarningIcon } from '../../components/icons';
import { proveRun, type PlateOutcome } from '../../engine';
import { ErrorText } from '../../i18n/ErrorText';
import { useWords } from '../../i18n/tool';

/** Above this it takes a while, so the owner says when. */
const CHECKED_UNASKED = 32 * 1024 * 1024;
/** Nothing is checked while a level is still being chosen. */
const SETTLED_MS = 700;

type State = { status: 'asked' } | { status: 'idle' } | { status: 'done'; proof: FileProof } | { status: 'failed'; error: unknown };

/** The quiet file held against the sliced one, line by line, by code that had no part in making it. */
export function Proof({ sliced, outcome }: { sliced: Blob; outcome: PlateOutcome }) {
  const { proof: t, format } = useWords();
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
          if (!stop.signal.aborted) setState({ status: 'failed', error });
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
      <h3 id="proof-title">{t.title}</h3>
      <p className="muted small">{t.lede}</p>
      <div role="status">
        {state.status === 'asked' ? <p>{t.checking}</p> : null}
        {state.status === 'failed' ? 
          <p>
            {t.failed} <ErrorText error={state.error} />
          </p>
         : null}
        {state.status === 'done' && !state.proof.ok ? (
          <div className="proof__broken">
            <p>
              <WarningIcon size={18} /> {t.broken}
            </p>
            <ul>
              {state.proof.violations.length === 0 ? <li>{t.noUndo}</li> : null}
              {state.proof.violations.slice(0, 5).map(({ code, message }) => (
                <li key={message}>
                  {t.violations[code]} <span lang="en">{message}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {state.status === 'done' && state.proof.ok ? (
          <ul className="plain-list proof__list">
            {t.lines(state.proof, format.duration).map(([head, rest]) => (
              <li key={head}>
                <CheckIcon size={16} />
                <span>
                  <strong>{head}</strong>
                  {format.gap}
                  {rest}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {state.status === 'idle' ? (
        <button type="button" className="button" onClick={() => setState({ status: 'asked' })}>
          {t.check}
        </button>
      ) : null}
    </section>
  );
}
