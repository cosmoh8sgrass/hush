import { useId } from 'react';
import { usePrinter } from './usePrinter';

/** Shown on everything that talks to a printer, until someone has run it on one. */
export function UntestedTag() {
  return <span className="tag tag--untested">Not yet tested on a printer</span>;
}

function klipperState(state: string, message: string): string {
  if (state === 'ready') return 'Klipper is ready.';
  return `Klipper is not ready (${state}${message ? `: ${message}` : ''}).`;
}

/** The printer's address and a connection test. The address is kept in this browser. */
export function PrinterAddress() {
  const printer = usePrinter();
  const id = useId();
  const { connection } = printer;
  return (
    <form
      className="printer-address"
      onSubmit={(event) => {
        event.preventDefault();
        void printer.check();
      }}
    >
      <label className="field" htmlFor={id}>
        <span className="field__label">Printer address on your network</span>
        <input
          id={id}
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="192.168.1.42"
          value={printer.address}
          aria-describedby={`${id}-status`}
          onChange={(event) => printer.setAddress(event.target.value)}
        />
      </label>
      <button type="submit" className="button" disabled={connection.status === 'checking'}>
        Test connection
      </button>
      <p id={`${id}-status`} className="printer-address__status" role="status">
        {connection.status === 'idle'
          ? 'Kept in this browser only. The same address you use to open the printer in a browser.'
          : connection.status === 'checking'
            ? 'Asking the printer.'
            : connection.status === 'failed'
              ? connection.message
              : `Connected to ${connection.base}. ${klipperState(connection.info.state, connection.info.stateMessage)} ${
                  connection.info.macros ? 'The Hush macros are installed.' : 'The Hush macros are not installed.'
                }`}
      </p>
    </form>
  );
}
