import text from '../../../firmware/hush.cfg' with { type: 'text' };

/** The macro pack this version of Hush ships, as text. Bun carries it inside a release build. */
export const MACRO_PACK: string = text;
