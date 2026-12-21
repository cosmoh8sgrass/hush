import type { HushErrorCode } from './types.js';

/** A file Hush refuses to process. `code` is stable; `message` is a plain sentence for the user. */
export class HushError extends Error {
  readonly code: HushErrorCode;
  constructor(code: HushErrorCode, message: string) {
    super(message);
    this.name = 'HushError';
    this.code = code;
  }
}
