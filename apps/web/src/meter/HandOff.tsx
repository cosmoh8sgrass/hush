import { QrCode } from '../components/QrCode';
import { CopyIcon } from '../components/icons';
import { useCopy } from '../lib/hooks';
import { nightLink } from './modes';
import '../styles/handoff.css';

/** Takes a finished file's schedule to the phone by the bed. */
export function NightHandOff({ encodedPlan }: { encodedPlan: string }) {
  const link = nightLink(location.href, encodedPlan);
  const [copyState, copy] = useCopy();
  return (
    <details className="panel hm-handoff">
      <summary>Log the night with a phone by your bed</summary>
      <div className="handoff">
        <div className="handoff__text">
          <p>
            Open this link on the phone. It writes down how loud the night is, and shows in the morning when it was loudest and which layer
            was printing then. Levels only, no audio, and they stay on the phone.
          </p>
          <div className="result__actions">
            <button type="button" className="button button--small" onClick={() => copy(link)}>
              <CopyIcon size={16} /> Copy link
            </button>
            <span role="status" className="muted small">
              {copyState === 'copied' ? 'Link copied.' : copyState === 'failed' ? 'Copying is blocked in this browser.' : ''}
            </span>
          </div>
        </div>
        <div className="handoff__code">
          <QrCode text={link} label="Link to the night log with this print's schedule" />
        </div>
      </div>
    </details>
  );
}
