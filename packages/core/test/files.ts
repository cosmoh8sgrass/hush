import { readFileSync } from 'node:fs';

/** A committed print of this project's own. */
export const fixture = (name: string, folder = 'corpus'): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../fixtures/${folder}/${name}`, import.meta.url)));
