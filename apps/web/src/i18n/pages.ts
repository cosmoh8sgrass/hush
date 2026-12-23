import { PATHS } from '../lib/route';

export type Part = 'common' | 'tool' | 'follow' | 'test';

/** The pages there are in every language, with the parts of the dictionary they need. The others are in English only. */
export const TRANSLATED: Readonly<Record<string, readonly Part[]>> = {
  [PATHS.home]: [],
  [PATHS.quiet]: ['common', 'tool'],
  [PATHS.follow]: ['common', 'follow'],
  [PATHS.test]: ['common', 'test'],
};
export const isTranslated = (path: string): boolean => path in TRANSLATED;
