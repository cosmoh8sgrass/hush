import { useSyncExternalStore } from 'react';
import { PrinterError, printerBase, printerInfo, type PrinterInfo } from '@u1-hush/printer';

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
let state: PrinterState = { address: readStored(), connection: { status: 'idle' } };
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
  update({ address, connection: { status: 'idle' } });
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
    connection = { status: 'failed', message: error instanceof PrinterError ? error.message : String(error) };
  }
  // A newer check or a changed address wins over a slow answer.
  if (mine === latestCheck) update({ ...state, connection });
}

export interface Printer extends PrinterState {
  setAddress: (address: string) => void;
  check: () => Promise<void>;
}

export function usePrinter(): Printer {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  return { ...snapshot, setAddress, check };
}
