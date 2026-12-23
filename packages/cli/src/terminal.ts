import { COLOURS, RESET } from './qr.js';

const OWN: ReadonlySet<string> = new Set([COLOURS, RESET]);

/** A colour, or one character that a terminal obeys. Line breaks stay, as Windows writes them too. */
const CONTROL = /\u001b\[[\d;]*m|(?!\r\n)[\0-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * The text without what would command the terminal: names in a print, in a folder or from the printer may be a
 * stranger's, and an escape sequence in one could fill the clipboard or hide a line. Only Hush's own colours stay.
 */
export const printable = (text: string): string => text.replace(CONTROL, (code) => (OWN.has(code) ? code : '?'));

export function printOut(text: string): void {
  process.stdout.write(printable(text));
}

export function printError(text: string): void {
  process.stderr.write(printable(text));
}
