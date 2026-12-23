import { createInterface } from 'node:readline/promises';
import { printable } from './terminal.js';

/** Whether somebody sits at a terminal and can answer. */
export const canAsk = (): boolean => process.stdin.isTTY === true && process.stdout.isTTY === true;

/** A question with yes or no for an answer. Anything but a yes is a no, and so is a terminal nobody sits at. */
export async function confirm(question: string): Promise<boolean> {
  if (!canAsk()) return false;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await terminal.question(`${printable(question)} [y/N] `)).trim());
  } finally {
    terminal.close();
  }
}
