import { useId, useState } from 'react';
import { findPrinters, type Search } from './program';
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

type Looking = { state: 'no' } | { state: 'yes' } | { state: 'done'; search: Search } | { state: 'failed'; text: string };

/** Look for a U1 in the network. The one that is there is taken at once; several are for the owner to choose from. */
function FindPrinter() {
  const { saved, address, connection, choose } = usePrinter();
  const [looking, setLooking] = useState<Looking>({ state: 'no' });
  if (saved === null || (connection.status === 'ok' && looking.state === 'no')) return null;
  const look = async (): Promise<void> => {
    if (looking.state === 'yes') return;
    setLooking({ state: 'yes' });
    try {
      const search = await findPrinters();
      setLooking({ state: 'done', search });
      const u1s = search.found.filter(({ u1 }) => u1);
      if (u1s.length === 1 && u1s[0]) await choose(u1s[0].address);
    } catch (error) {
      setLooking({ state: 'failed', text: error instanceof Error ? error.message : String(error) });
    }
  };
  const found = looking.state === 'done' ? looking.search.found : [];
  const words = (): string => {
    if (looking.state === 'no') return "Don't know the address? Hush asks every address in your network, which takes about 3 seconds.";
    if (looking.state === 'yes') return 'Looking in your network.';
    if (looking.state === 'failed') return looking.text;
    const where = looking.search.looked.join(', ');
    if (!found.some(({ u1 }) => u1)) return `No Snapmaker U1 answered in ${where}. Is it on, and in the same network as this computer?${found.length > 0 ? ' These other printers did:' : ''}`;
    return found.length === 1 ? `Found it in ${where}.` : `Found in ${where}:`;
  };
  return (
    <div className="printer-find">
      <button type="button" className="button" aria-disabled={looking.state === 'yes'} onClick={() => void look()}>
        Find my printer
      </button>
      <p className="printer-address__status" role="status">
        {words()}
      </p>
      {found.length === 0 ? null : (
        <ul>
          {found.map((one) => (
            <li key={one.address}>
              <span>
                <strong>{one.u1 ? (one.name ?? 'Snapmaker U1') : 'Another printer with Klipper'}</strong> <span className="muted small mono">{one.address}</span>
              </span>
              {same(one.address, address) ? <span className="tag tag--quiet">In use</span> : (
                <button type="button" className="button button--small" aria-label={`Use the printer at ${one.address}`} onClick={() => void choose(one.address)}>
                  Use this one
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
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
        <span className="field__label">{saved.length === 0 ? 'A name, if you have several printers' : 'A name for this printer'}</span>
        <input id={id} type="text" autoComplete="off" spellCheck={false} placeholder="bedroom" maxLength={32} required={saved.length > 0} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <button type="submit" className="button">
        Keep this printer
      </button>
      <p className="printer-address__status" role="status">
        {failed ?? 'It goes into your Hush settings, where hush status, hush on and hush send find it too.'}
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
      <FindPrinter />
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
