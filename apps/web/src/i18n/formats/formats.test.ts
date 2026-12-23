import { expect, it } from 'vitest';
import { de } from './de';
import { zh } from './zh';

it('German numbers and lengths of time, one and many', () => {
  expect([de.number(16093), de.decimal(86.44, 1), de.compact(7500), de.percent(-3.25), de.bytes(1.1 * 1024 ** 2)]).toEqual(['16.093', '86,4', '7,5k', '3,3\u00a0%', '1,1\u00a0MB']);
  expect([de.duration(45), de.duration(60), de.duration(3 * 3600 + 5 * 60)]).toEqual(['45\u00a0Sek.', '1\u00a0Min.', '3\u00a0Std. 5\u00a0Min.']);
  expect([de.durationWords(10), de.durationWords(60), de.durationWords(3660), de.durationWords(7200)]).toEqual(['weniger als eine Minute', '1 Minute', '1 Stunde und 1 Minute', '2 Stunden']);
  expect([de.list(['A', 'B', 'C']), de.days([0, 1, 2, 3, 4]), de.days([5, 6]), de.days([2])]).toEqual(['A, B und C', 'Mo bis Fr', 'Sa und So', 'Mi']);
});

it('Chinese numbers and lengths of time', () => {
  expect([zh.number(16093), zh.decimal(86.44, 1), zh.percent(-3.25)]).toEqual(['16,093', '86.4', '3.3%']);
  expect([zh.duration(45), zh.duration(60), zh.duration(3 * 3600 + 5 * 60)]).toEqual(['45 秒', '1 分钟', '3 小时 5 分钟']);
  expect([zh.list(['A', 'B', 'C']), zh.days([0, 1, 2, 3, 4]), zh.days([5, 6])]).toEqual(['A、B和C', '周一到周五', '周六和周日']);
});

it('a day is named only when it is another one', () => {
  const evening = Date.UTC(2026, 11, 23, 21);
  const morning = Date.UTC(2026, 11, 24, 7);
  expect([de, zh].map((format) => /[Dd]ez|12月/.test(format.clockWithDay(evening, evening, 0)))).toEqual([false, false]);
  expect(de.clockWithDay(morning, evening, 0)).toMatch(/ am Do, 24\. Dezember$/);
  expect(zh.clockWithDay(morning, evening, 0)).toMatch(/^12月24日周四 /);
});
