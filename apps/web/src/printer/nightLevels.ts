import { NIGHT_LEVELS, type NightLevel } from '@u1-hush/printer';
import { LEVEL_LOOK } from '../lib/levels';

export { NIGHT_LEVELS };

/** On a button or on the strip. */
export const nightLevelName = (level: NightLevel): string => (level === 'own' ? 'Own' : LEVEL_LOOK[level].name);

/** In a sentence, after "at". */
export const nightLevelWords = (level: NightLevel): string => (level === 'own' ? 'your own limits' : LEVEL_LOOK[level].name);
