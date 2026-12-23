import type { ReactNode } from 'react';
import { useCommon } from '../i18n/common';

/** Snapmaker staff confirm here that a print started from Fluidd gets no filament-to-toolhead mapping. */
export const MAPPING_TOPIC_URL =
  'https://forum.snapmaker.com/t/implement-filament-auto-mapping-for-prints-initiated-from-fluidd/43291';

interface PrintStepsProps {
  /** Said under the first step: how to get a plain G-code file from where the reader is. */
  plainFile: ReactNode;
  /** True when the plan depends on the start time, so the reader is reminded to keep to it. */
  timed: boolean;
  /** Said instead when the file holds the printer until its start: how long. */
  waits?: string | null;
}

/**
 * The one route onto the printer that could be confirmed without a printer: Snapmaker's
 * Moonraker source for the upload and the file list (only `.gcode` is listed), and the
 * forum for where to press start. Nothing is added here that those two do not say.
 */
export function PrintSteps({ plainFile, timed, waits = null }: PrintStepsProps) {
  const { printSteps: t } = useCommon();
  return (
    <>
      <p className="muted">{t.untested}</p>
      <ol className="print-steps">
        <li>{t.plain(plainFile)}</li>
        <li>{t.open}</li>
        <li>{t.upload}</li>
        <li>
          {t.start((words) => (
            <a href={MAPPING_TOPIC_URL} rel="noreferrer">
              {words}
            </a>
          ))}
        </li>
        {waits !== null ? <li>{t.waits(waits)}</li> : timed ? <li>{t.timed}</li> : null}
      </ol>
    </>
  );
}
