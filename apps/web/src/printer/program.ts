/**
 * The program that serves this page on the owner's computer, `hush ui`, can do a few things a
 * browser cannot: it keeps the printers in the owner's settings, where the command line finds them
 * too. Any other server of this page answers none of this, and the page works without it.
 */

export interface SavedPrinter {
  /** Null for a printer that is set by its address alone. */
  name: string | null;
  address: string;
}

export interface SavedPrinters {
  printers: SavedPrinter[];
  /** Address of the one to use when none is named. */
  usual: string | null;
}

/** Its message is for the owner. `there` is false when no `hush ui` answers here. */
export class ProgramError extends Error {
  constructor(
    message: string,
    readonly there: boolean,
  ) {
    super(message);
  }
}

async function ask(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  let answer: unknown;
  try {
    // The header is what other sites cannot send: packages/cli/src/own-page.ts.
    response = await fetch(`/hush/${path}`, { method, headers: { 'X-Hush-Page': '1' }, cache: 'no-store', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    answer = await response.json();
  } catch {
    throw new ProgramError('The Hush program on this computer does not answer. Is "hush ui" still running?', false);
  }
  if (!response.ok) throw new ProgramError(String((answer as { error?: unknown }).error ?? response.status), true);
  return answer;
}

export const savedPrinters = async (): Promise<SavedPrinters> => (await ask('GET', 'printers')) as SavedPrinters;

/** Without a name it becomes the usual printer. */
export const savePrinter = async (name: string, address: string): Promise<SavedPrinters> => (await ask('POST', 'printers', { name, address })) as SavedPrinters;
