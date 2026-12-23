import { RefusedError, UsageError } from './errors.js';
import { PRINTER_PREFIX, readSettings } from './settings.js';
import type { Settings } from './settings.js';

/**
 * The owner's printers. One can be set as `printer`; more than one get names, `printer.bedroom`,
 * and a name goes wherever an address does.
 */

export interface KnownPrinter {
  /** Null for the one that is set by its address alone. */
  name: string | null;
  address: string;
}

export const namedPrinters = (settings: Settings): KnownPrinter[] =>
  Object.entries(settings).flatMap(([key, address]) => (key.startsWith(PRINTER_PREFIX) ? [{ name: key.slice(PRINTER_PREFIX.length), address }] : []));

/** Every printer the settings know, each one time. */
export function allPrinters(settings: Settings): KnownPrinter[] {
  const named = namedPrinters(settings);
  const usual = settings['printer'];
  const known = usual === undefined || named.some(({ name, address }) => name === usual.toLowerCase() || address === usual);
  return known ? named : [{ name: null, address: usual }, ...named];
}

const list = (printers: readonly KnownPrinter[]): string => printers.map(({ name, address }) => name ?? address).join(', ');

/** A word that can only be a name, or a host on a network that finds hosts by bare names. */
const isBareWord = (text: string): boolean => /^[a-z][a-z0-9_-]*$/i.test(text) && text.toLowerCase() !== 'localhost';

/** The address for what was typed: a saved name, or the address itself. */
export function addressOf(typed: string, settings: () => Settings = readSettings): string {
  const word = typed.trim();
  if (!isBareWord(word)) return typed;
  const named = namedPrinters(settings());
  const found = named.find(({ name }) => name === word.toLowerCase());
  if (found !== undefined) return found.address;
  if (named.length === 0) return typed;
  throw new UsageError(`"${word}" is not one of your printers (${list(named)}). Add it with: hush config printer.${word.toLowerCase()} <address>. For a host of that name, write http://${word}:7125.`);
}

/** The printer to talk to when none was typed: the usual one, or the only one. */
export function usualPrinter(settings: Settings): string | undefined {
  if (settings['printer'] !== undefined) return addressOf(settings['printer'], () => settings);
  const named = namedPrinters(settings);
  if (named.length > 1) throw new UsageError(`You have ${named.length} printers: ${list(named)}. Say which one, --printer ${named[0]?.name}, or make one the usual: hush config printer ${named[0]?.name}.`);
  return named[0]?.address;
}

/**
 * For a command that reads its own options: the same arguments, with a printer's name replaced by
 * its address, and the usual printer added when none was typed.
 */
export function withPrinter(argv: readonly string[], unless: readonly string[] = []): string[] {
  const at = argv.findIndex((arg) => arg === '--printer' || arg.startsWith('--printer='));
  if (at >= 0) {
    const inline = (argv[at] as string).startsWith('--printer=');
    const typed = inline ? (argv[at] as string).slice('--printer='.length) : argv[at + 1];
    return typed === undefined ? [...argv] : [...argv.slice(0, at), '--printer', addressOf(typed), ...argv.slice(at + (inline ? 1 : 2))];
  }
  if (unless.some((name) => argv.some((arg) => arg === name || arg.startsWith(`${name}=`)))) return [...argv];
  const printer = usualPrinter(readSettings());
  return printer === undefined ? [...argv] : [...argv, '--printer', printer];
}

/** One printer may be off while the others answer, so what went wrong is kept with it. */
export async function askEach<T>(printers: readonly KnownPrinter[], ask: (printer: KnownPrinter) => Promise<T>): Promise<Array<KnownPrinter & ({ answer: T } | { error: string })>> {
  return Promise.all(
    printers.map(async (printer) => {
      try {
        return { ...printer, answer: await ask(printer) };
      } catch (error) {
        if (error instanceof RefusedError || error instanceof UsageError) return { ...printer, error: error.message };
        throw error;
      }
    }),
  );
}
