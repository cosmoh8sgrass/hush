import { useSyncExternalStore } from 'react';
import { PrinterError, originProblem, printerBase, printerInfo, type PrinterInfo } from '@u1-hush/printer';
import { LOCAL_MODE } from './local';
import { savePrinter, savedPrinters, type SavedPrinter, type SavedPrinters } from './program';

const STORAGE_KEY = 'hush-printer-address';

export type Connection =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; base: string; info: PrinterInfo }
  | { status: 'failed'; message: string };

interface PrinterState {
  /** As the owner typed it. */
  address: string;
  connection: Connection;
  /** The printers in the owner's settings, or null when the program that keeps them does not serve this page. */
  saved: SavedPrinter[] | null;
}

function readStored(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    // Storage can be blocked. The address then lasts for this visit only.
    return '';
  }
}

// One store for the whole page: the tool and the printer page show the same printer.
let state: PrinterState = { address: readStored(), connection: { status: 'idle' }, saved: null };
const listeners = new Set<() => void>();
let latestCheck = 0;

function update(next: PrinterState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setAddress(address: string): void {
  latestCheck += 1;
  update({ ...state, address, connection: { status: 'idle' } });
  try {
    localStorage.setItem(STORAGE_KEY, address);
  } catch {
    // Kept in memory for this visit.
  }
}

async function check(): Promise<void> {
  const parsed = printerBase(state.address);
  const mine = (latestCheck += 1);
  if (!parsed.ok) {
    update({ ...state, connection: { status: 'failed', message: parsed.error } });
    return;
  }
  update({ ...state, connection: { status: 'checking' } });
  let connection: Connection;
  try {
    connection = { status: 'ok', base: parsed.base, info: await printerInfo(parsed.base) };
  } catch (error) {
    connection = { status: 'failed', message: originProblem(location.origin) ?? (error instanceof PrinterError ? error.message : String(error)) };
  }
  // A newer check or a changed address wins over a slow answer.
  if (mine === latestCheck) update({ ...state, connection });
}

/** Another of the owner's printers: the whole page goes over to it. */
function choose(address: string): Promise<void> {
  setAddress(address);
  return check();
}

function take({ printers, usual }: SavedPrinters): void {
  update({ ...state, saved: printers });
  if (state.address.trim() === '' && usual !== null) setAddress(usual);
}

let arrival: Promise<void> | null = null;

/** Once for each visit: read the owner's printers, then ask the one that was used last whether it is there. */
function arrive(): Promise<void> {
  arrival ??= (LOCAL_MODE ? savedPrinters().then(take, () => undefined) : Promise.resolve()).then(() => {
    if (state.address.trim() !== '' && state.connection.status === 'idle') void check();
  });
  return arrival;
}

const save = async (name: string): Promise<void> => take(await savePrinter(name, state.address.trim()));

export interface Printer extends PrinterState {
  setAddress: (address: string) => void;
  check: () => Promise<void>;
  choose: (address: string) => Promise<void>;
  arrive: () => Promise<void>;
  /** Keep the address in the settings, under a name if there is one. */
  save: (name: string) => Promise<void>;
}

export function usePrinter(): Printer {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  return { ...snapshot, setAddress, check, choose, arrive, save };
}
