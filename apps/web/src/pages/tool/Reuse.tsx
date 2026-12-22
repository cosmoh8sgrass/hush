import type { SlicerPreset } from '@u1-hush/core';
import { CopyIcon, DownloadIcon } from '../../components/icons';
import { useCopy } from '../../lib/hooks';
import { defaultForm, type FormState } from './form';
import type { Patch } from './Options';
import { PRESET_NOTE, savePreset } from './presets';
import { commandFor, isDefault, settingsLink } from './settings';

/** The settings on the page, for the next print, another device or a friend. */
interface ReuseProps {
  form: FormState;
  patch: Patch;
  fileName: string;
  /** The level as a preset for the slicer, once the file has been planned. */
  preset: SlicerPreset | null;
}

export function Reuse({ form, patch, fileName, preset }: ReuseProps) {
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
      {preset ? (
        <details className="disclosure reuse__command">
          <summary>The same as a slicer preset</summary>
          <p>
            <strong>{preset.name}</strong>: the profile of this file with every speed and acceleration held to the level you chose. It slows the whole print, so for quiet
            hours stay with a quiet file.
          </p>
          <div className="preset">
            <button type="button" className="button button--small" onClick={() => savePreset(preset)}>
              <DownloadIcon size={16} /> Save the preset
            </button>
            <span className="muted small">{PRESET_NOTE}</span>
          </div>
        </details>
      ) : null}
      <span role="status" className="muted small reuse__problem">
        {linkState === 'failed' || commandState === 'failed' ? 'Copying is blocked in this browser.' : ''}
      </span>
    </div>
  );
}
