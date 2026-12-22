/** Exit codes of the `hush` command. */
export const EXIT = { ok: 0, refused: 1, usage: 2 } as const;

/** The command line itself is wrong: an unknown option, a missing value, options that exclude each other. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * The command line is fine but the job cannot be done: the file is missing, is not a print
 * file, or the printer did not answer. The message is one plain sentence and says what to do next.
 */
export class RefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefusedError';
  }
}

export const ISSUES_URL = 'https://github.com/cosmoh8sgrass/u1-hush/issues';
export const RELEASES_URL = 'https://github.com/cosmoh8sgrass/u1-hush/releases';

/** Why one file of several failed, in one line. The others go on, so a fault in Hush itself is told apart here. */
export function reasonFor(error: unknown): string {
  if (error instanceof RefusedError || error instanceof UsageError) return error.message;
  return `${error instanceof Error ? error.message : String(error)} (this looks like a bug in Hush; please report it at ${ISSUES_URL})`;
}
