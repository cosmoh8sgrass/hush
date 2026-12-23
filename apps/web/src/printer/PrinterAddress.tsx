import { useId, useState } from 'react';
import { usePrinter } from './usePrinter';

/** Shown on everything that talks to a printer, until someone has run it on one. */
export function UntestedTag() {
  return <span className="tag tag--untested">Not yet tested on a printer</span>;
}

function klipperState(state: string, message: string): string {
  if (state === 'ready') return 'Klipper is ready.';
  return `Klipper is not ready (${state}${message ? `: ${message}` : ''}).`;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One button for each of the owner's printers. */
function Chooser() {
  const { saved, address, choose, connection } = usePrinter();
  if (saved === null || saved.length < 2) return null;
  return (
    <div className="now__buttons printer-chooser" role="group" aria-label="Your printers">
      {saved.map((one) => (
        <button
          key={one.name ?? one.address}
          type="button"
          className="button"
          aria-pressed={same(one.address, address)}
          onClick={() => (same(one.address, address) && connection.status === 'ok') || void choose(one.address)}
        >
          {one.name ?? one.address}
        </button>
      ))}
    </div>
  );
}

/** For a printer that answers and is not in the settings yet. */
function KeepPrinter() {
  const { saved, address, connection, save } = usePrinter();
  const [name, setName] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const id = useId();
  if (saved === null || connection.status !== 'ok' || saved.some((one) => same(one.address, address))) return null;
  return (
    <form
      className="printer-address printer-keep"
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(null);
        save(name).then(
          () => setName(''),
          (error: unknown) => setFailed(error instanceof Error ? error.message : String(error)),
        );
      }}
    >
      <label className="field" htmlFor={id}>
        <span className="field__label">Keep it in your Hush settings, under a name{saved.length === 0 ? ' if you have several' : ''}</span>
        <input id={id} type="text" autoComplete="off" spellCheck={false} placeholder="bedroom" maxLength={32} required={saved.length > 0} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <button type="submit" className="button">
        Keep this printer
      </button>
      <p className="printer-address__status" role="status">
        {failed ?? 'The hush command line then knows it too: hush status, hush on, hush send.'}
      </p>
    </form>
  );
}

/** Which printer, and whether it answers. */
export function PrinterAddress() {
  return (
    <>
      <Chooser />
      <AddressForm />
      <KeepPrinter />
    </>
  );
}

/** The printer's address and a connection test. The address is kept in this browser. */
function AddressForm() {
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
