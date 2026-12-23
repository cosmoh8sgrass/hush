import type { SlicerPreset } from '@u1-hush/core';
import { CopyIcon, DownloadIcon } from '../../components/icons';
import { useWords } from '../../i18n/tool';
import { useCopy } from '../../lib/hooks';
import { defaultForm, type FormState } from './form';
import type { Patch } from './Options';
import { savePreset } from './presets';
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
  const { reuse: t, copy } = useWords();
  const [linkState, copyLink] = useCopy();
  const [commandState, copyCommand] = useCopy();
  const command = commandFor(form, fileName);
  const startOver = (): void => {
    const { startMode: _, startValue: __, ...fresh } = defaultForm();
    patch(fresh);
  };
  return (
    <div className="reuse">
      <p>{t.remembers}</p>
      <div className="reuse__actions">
        <button type="button" className="button button--small" onClick={() => copyLink(settingsLink(location.href, form))}>
          <CopyIcon size={16} /> {linkState === 'copied' ? t.linkCopied : t.link}
        </button>
        <button type="button" className="button button--quiet button--small" disabled={isDefault(form)} onClick={startOver}>
          {t.startOver}
        </button>
      </div>
      <details className="disclosure reuse__command">
        <summary>{t.command}</summary>
        <div className="reuse__line">
          <code>{command}</code>
          <button type="button" className="button button--small" onClick={() => copyCommand(command)}>
            <CopyIcon size={16} /> {commandState === 'copied' ? t.copied : t.copy}
          </button>
        </div>
      </details>
      {preset ? (
        <details className="disclosure reuse__command">
          <summary>{t.preset}</summary>
          <p>{t.presetAbout(<strong>{preset.name}</strong>)}</p>
          <div className="preset">
            <button type="button" className="button button--small" onClick={() => savePreset(preset)}>
              <DownloadIcon size={16} /> {t.savePreset}
            </button>
            <span className="muted small">{t.presetNote}</span>
          </div>
        </details>
      ) : null}
      <span role="status" className="muted small reuse__problem">
        {linkState === 'failed' || commandState === 'failed' ? copy.blocked : ''}
      </span>
    </div>
  );
}
