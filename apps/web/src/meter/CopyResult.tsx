import { CopyIcon } from '../components/icons';
import { useCopy } from '../lib/hooks';
import { ALL_RESULTS_URL, RESULT_FORM_URL } from './send';

/** The text on the clipboard, all of it on the page first, and the way to the project's form. */
export function CopyResult({ text, level, form }: { text: string; level: string | null; form: boolean }) {
  const [state, copy] = useCopy();
  return (
    <section className="hm-send">
      <button type="button" className="button button--primary button--large hm-wide" onClick={() => copy(text)}>
        <CopyIcon size={18} /> Copy result
      </button>
      <p className="hm-copy-state" role="status">
        {state === 'copied' ? 'Copied. Nothing was sent: paste it where you want it.' : state === 'failed' ? 'This browser did not allow copying. Open the text below and select it.' : ''}
      </p>
      <details className="disclosure">
        <summary>What it copies</summary>
        <pre className="hm-send__text">{text}</pre>
        <p className="small muted">Text only, no audio.</p>
      </details>
      {form ? (
        <details className="disclosure">
          <summary>Send it to the project</summary>
          <ol className="hm-send__steps">
            <li>Tap <strong>Copy result</strong> above.</li>
            <li>
              Open the{' '}
              <a href={RESULT_FORM_URL} target="_blank" rel="noreferrer">
                result form on GitHub
              </a>
              . It opens empty and needs a GitHub account.
            </li>
            <li>
              Paste into <strong>Result from the meter</strong>, and choose {level ? <strong>{level}</strong> : 'the level you printed with'} under <strong>Level</strong>. The other fields can
              stay empty: what you said above is in the text.
            </li>
          </ol>
          <p>
            A minute later the project answers with what your code says and what{' '}
            <a href={ALL_RESULTS_URL} target="_blank" rel="noreferrer">
              others measured
            </a>
            .
          </p>
          <p className="small muted">This page sends nothing. The result becomes public when you submit the form. "Cannot tell" and "no clear difference" help as much as a big number.</p>
        </details>
      ) : null}
    </section>
  );
}
