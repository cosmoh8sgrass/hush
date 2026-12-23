import type { ReactNode } from 'react';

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
  return (
    <>
      <p className="muted">
        Nobody has printed a Hush file on a real U1 yet. These steps come from Snapmaker's printer software and from what
        owners and Snapmaker staff say on the Snapmaker forum.
      </p>
      <ol className="print-steps">
        <li>
          <strong>Have the quiet file as plain G-code.</strong> The printer lists only plain <code>.gcode</code> files.{' '}
          {plainFile}
        </li>
        <li>
          <strong>Open the printer in a browser.</strong> On a computer on the same home network, type the printer's
          address into the address bar. The printer's own web page opens. It is called Fluidd.
        </li>
        <li>
          <strong>Upload the quiet file there.</strong> Do not start the print from Fluidd.
        </li>
        <li>
          <strong>Start the print on the printer's touchscreen.</strong> This matters when a print uses more than one
          colour. Started on the touchscreen, the printer matches your loaded filaments to the toolheads. Started from
          Fluidd, it does not: it uses the toolheads as they are numbered in the file.{' '}
          <a href={MAPPING_TOPIC_URL} rel="noreferrer">
            Snapmaker staff confirmed this on the forum
          </a>
          .
        </li>
        {waits !== null ? (
          <li>
            <strong>Press start as soon as you can, then go to bed.</strong> The printer stands still with its heaters off
            for {waits}, counted from when you press start, and shows how long is left. Cancel works all the time.
          </li>
        ) : timed ? (
          <li>
            <strong>Start close to the time you gave.</strong> The quiet stretches were placed from that start time. If
            you start much later, run the file through Hush again.
          </li>
        ) : null}
      </ol>
    </>
  );
}
