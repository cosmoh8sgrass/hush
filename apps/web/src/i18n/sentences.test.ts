import { describe, expect, it } from 'vitest';
import { de as deCommon } from './common/de';
import { en as enCommon } from './common/en';
import { zh as zhCommon } from './common/zh';
import { de as deStart } from './de';
import { en as enStart } from './en';
import { de as deFollow } from './follow/de';
import { en as enFollow } from './follow/en';
import { zh as zhFollow } from './follow/zh';
import { de as deTest } from './test/de';
import { en as enTest } from './test/en';
import { zh as zhTest } from './test/zh';
import { de as deTool } from './tool/de';
import { en as enTool } from './tool/en';
import { zh as zhTool } from './tool/zh';
import { zh as zhStart } from './zh';

const english = { start: enStart, common: enCommon, tool: enTool, follow: enFollow, test: enTest };
const languages = [
  ['de', { start: deStart, common: deCommon, tool: deTool, follow: deFollow, test: deTest }],
  ['zh', { start: zhStart, common: zhCommon, tool: zhTool, follow: zhFollow, test: zhTest }],
] as const;

/** The same in both languages, and rightly so. */
const NO_WORDS = ['common.levels.atMost', 'tool.timing.between.2'];
const SAME = {
  de: [...NO_WORDS, 'common.levels.and', 'common.levels.normal', 'common.notice.good', 'start.footer.downloads', 'start.replay.player.pause', 'tool.extras.title', 'tool.meter.block'],
  zh: NO_WORDS,
};
/** Numbers, dates and times, which have a test of their own. */
const FORMATS = /^(common\.format\.|start\.number$)/;

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !('$$typeof' in value);
/** A sentence as it is written down. For one with numbers in it, that is the text of its function. */
const written = (sentence: unknown): string => (typeof sentence === 'function' ? String(sentence) : JSON.stringify(sentence));

/** The places where the two say the very same. */
function same(one: unknown, other: unknown, path = ''): string[] {
  if (isPlain(one) && isPlain(other)) return Object.keys(one).flatMap((key) => same(one[key], other[key], path === '' ? key : `${path}.${key}`));
  return written(one) === written(other) ? [path] : [];
}
const all = (value: unknown): string[] => (isPlain(value) ? Object.values(value).flatMap(all) : [written(value)]);

describe.each(languages)('the texts in %s', (language, texts) => {
  it('are no copies of the English ones', () => {
    expect(same(english, texts).filter((path) => !FORMATS.test(path)).sort()).toEqual([...SAME[language]].sort());
  });
  it('have no long dash between two thoughts', () => {
    expect(all(texts).filter((text) => /—/.test(text))).toEqual([]);
  });
});
