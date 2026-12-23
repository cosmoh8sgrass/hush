import { useEffect, useRef, useState } from 'react';
import type { HushRun, PlateOutcome } from '../engine';
import { plateFileName } from '../lib/format';
import { PrinterError, printerBase, uploadGcode } from '@u1-hush/printer';
import { PrinterAddress, UntestedTag } from './PrinterAddress';
import { usePrinter } from './usePrinter';

type Sending =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'sent'; path: string; base: string }
  | { status: 'failed'; message: string };

/**
 * Local mode only: put the quiet file in the printer's print folder. It never starts the
 * print. The printer lists plain G-code only, so a plate of a `.gcode.3mf` is sent as the
 * plain G-code the printer would unpack it to.
 */
export function SendToPrinter({ run, outcome, gcode }: { run: HushRun; outcome: PlateOutcome; gcode: () => Promise<Blob> }) {
  const printer = usePrinter();
  const { arrive } = printer;
  useEffect(() => void arrive(), [arrive]);
  const [sending, setSending] = useState<Sending>({ status: 'idle' });
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const packaged = run.kind === 'gcode3mf';
  const name = packaged ? plateFileName(run.fileName, outcome.name, run.plates.length) : run.fileName;

  const send = async (): Promise<void> => {
    const parsed = printerBase(printer.address);
    if (!parsed.ok) {
      setSending({ status: 'failed', message: parsed.error });
      return;
    }
    setSending({ status: 'sending' });
    let next: Sending;
    try {
      next = { status: 'sent', path: await uploadGcode(parsed.base, await gcode(), name), base: parsed.base };
    } catch (error) {
      next = {
        status: 'failed',
        message: error instanceof PrinterError || error instanceof Error ? error.message : String(error),
      };
    }
    if (live.current) setSending(next);
  };

  return (
    <section className="send" aria-labelledby="send-title">
      <h4 id="send-title">
        Or send it from here <UntestedTag />
      </h4>
      <p className="muted">
        This page runs on your own computer, so it can put the file on the printer for you. It only uploads. It does not
        start the print.
      </p>
      <PrinterAddress />
      <div className="result__actions">
        <button type="button" className="button button--primary" disabled={sending.status === 'sending'} onClick={() => void send()}>
          Send to printer
        </button>
        <span className="muted small">
          Sent as <span className="mono">{name}</span>
          {packaged ? ', the plain G-code of the plate shown.' : '.'}
        </span>
      </div>
      <div role="status">
        {sending.status === 'sending' ? <p className="muted">Sending. A large file can take a few minutes.</p> : null}
        {sending.status === 'failed' ? <p className="send__failed">{sending.message}</p> : null}
        {sending.status === 'sent' ? (
          <p className="send__done">
            Sent. It is on the printer as <span className="mono">{sending.path}</span>. Now start it on the printer's
            touchscreen, not in Fluidd, so the printer matches your filaments to the toolheads.
          </p>
        ) : null}
      </div>
    </section>
  );
}
