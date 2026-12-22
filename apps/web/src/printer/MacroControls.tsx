import { useEffect, useRef, useState } from 'react';
import { PrinterError, runCommand } from '@u1-hush/printer';
import { PrinterAddress } from './PrinterAddress';
import { usePrinter } from './usePrinter';

/** The commands of the macro pack this page offers. Wording follows firmware/README.md. */
const COMMANDS: Array<{ script: string; label: string }> = [
  { script: 'HUSH LEVEL=evening', label: 'Evening' },
  { script: 'HUSH LEVEL=night', label: 'Night' },
  { script: 'HUSH LEVEL=silent', label: 'Silent' },
  { script: 'HUSH_OFF', label: 'Quiet mode off' },
  { script: 'HUSH_STATUS', label: 'Status' },
];

type Answer =
  | { status: 'idle' }
  | { status: 'sending'; script: string }
  | { status: 'answered'; script: string; lines: string[] }
  | { status: 'failed'; script: string; message: string };

/**
 * Local mode only: buttons for the live macro pack. They stay disabled until a connection
 * test has shown that the printer has the macros, because a printer without them answers
 * every one with "Unknown command".
 */
export function MacroControls() {
  const printer = usePrinter();
  const [answer, setAnswer] = useState<Answer>({ status: 'idle' });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const { connection } = printer;
  const ready = connection.status === 'ok' && connection.info.state === 'ready' && connection.info.macros;
  const why =
    connection.status === 'ok'
      ? connection.info.state !== 'ready'
        ? 'The buttons work once Klipper is ready.'
        : connection.info.macros
          ? null
          : 'The buttons need the Hush macro pack, and this printer does not have it. The install steps are in the macro pack notes above.'
      : 'Test the connection first. The buttons work once the printer answers and has the Hush macro pack.';

  const send = async (script: string): Promise<void> => {
    if (connection.status !== 'ok') return;
    setAnswer({ status: 'sending', script });
    let next: Answer;
    try {
      next = { status: 'answered', script, lines: await runCommand(connection.base, script) };
    } catch (error) {
      next = { status: 'failed', script, message: error instanceof PrinterError || error instanceof Error ? error.message : String(error) };
    }
    if (live.current) setAnswer(next);
  };

  return (
    <div className="macro-controls">
      <PrinterAddress />
      <div className="macro-controls__group" role="group" aria-labelledby="macro-buttons-title" aria-describedby="macro-buttons-why">
        <p id="macro-buttons-title" className="field__label">
          Send to the printer
        </p>
        <div className="macro-controls__buttons">
          {COMMANDS.map((command) => (
            <button
              key={command.script}
              type="button"
              className="button button--small"
              disabled={!ready || answer.status === 'sending'}
              onClick={() => void send(command.script)}
            >
              {command.label}
              <span className="sr-only">: sends {command.script}</span>
            </button>
          ))}
        </div>
        <p id="macro-buttons-why" className="muted small">
          {why ??
            'A level button sends HUSH with that level. Quiet mode comes on from the first layer of the running print, or of the next print if nothing is printing.'}
        </p>
      </div>
      <div className="macro-controls__answer" role="status">
        {answer.status === 'sending' ? <p className="muted">Sent {answer.script}. Waiting for the printer.</p> : null}
        {answer.status === 'failed' ? (
          <p className="send__failed">
            {answer.script}: {answer.message}
          </p>
        ) : null}
        {answer.status === 'answered' ? (
          <>
            <p className="muted small">
              The printer's answer to <code>{answer.script}</code>:
            </p>
            <pre className="console-answer">{answer.lines.length > 0 ? answer.lines.join('\n') : 'Done. The printer printed nothing back.'}</pre>
          </>
        ) : null}
      </div>
    </div>
  );
}
