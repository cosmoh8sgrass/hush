import { CopyIcon } from '../../components/icons';
import { useCopy } from '../../lib/hooks';
import { defaultForm, type FormState } from './form';
import type { Patch } from './Options';
import { commandFor, isDefault, settingsLink } from './settings';

/** The settings on the page, for the next print, another device or a friend. */
export function Reuse({ form, patch, fileName }: { form: FormState; patch: Patch; fileName: string }) {
  const [linkState, copyLink] = useCopy();
  const [commandState, copyCommand] = useCopy();
  const command = commandFor(form, fileName);
  const startOver = (): void => {
    const { startMode: _, startValue: __, ...fresh } = defaultForm();
    patch(fresh);
  };
  return (
    <div className="reuse">
      <p>This browser remembers your settings for the next print.</p>
      <div className="reuse__actions">
        <button type="button" className="button button--small" onClick={() => copyLink(settingsLink(location.href, form))}>
          <CopyIcon size={16} /> {linkState === 'copied' ? 'Link copied' : 'Copy a link to them'}
        </button>
        <button type="button" className="button button--quiet button--small" disabled={isDefault(form)} onClick={startOver}>
          Start over
        </button>
      </div>
      <details className="disclosure reuse__command">
        <summary>The same as a command</summary>
        <div className="reuse__line">
          <code>{command}</code>
          <button type="button" className="button button--small" onClick={() => copyCommand(command)}>
            <CopyIcon size={16} /> {commandState === 'copied' ? 'Copied' : 'Copy'}
          </button>
        </div>
      </details>
      <span role="status" className="muted small reuse__problem">
        {linkState === 'failed' || commandState === 'failed' ? 'Copying is blocked in this browser.' : ''}
      </span>
    </div>
  );
}
