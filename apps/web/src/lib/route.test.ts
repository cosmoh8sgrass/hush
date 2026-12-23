import { decodePlan, encodePlan, type PlanTimeline } from '@u1-hush/acoustics';
import { describe, expect, it } from 'vitest';
import { buildHash, followedFromRoute, followLink, meterLink, parseHash, planFromRoute, SITE_URL } from './route';

describe('parseHash', () => {
  it('reads an empty hash as the home page', () => {
    expect(parseHash('')).toEqual({ path: '/', query: {} });
    expect(parseHash('#')).toEqual({ path: '/', query: {} });
    expect(parseHash('#/')).toEqual({ path: '/', query: {} });
  });

  it('reads a path and ignores a trailing slash', () => {
    expect(parseHash('#/quiet').path).toBe('/quiet');
    expect(parseHash('#/how/').path).toBe('/how');
    expect(parseHash('#meter').path).toBe('/meter');
  });

  it('reads query values after the path', () => {
    expect(parseHash('#/meter?plan=1.0.5k.N8cG8c&x=1')).toEqual({
      path: '/meter',
      query: { plan: '1.0.5k.N8cG8c', x: '1' },
    });
  });

  it('decodes percent escapes but leaves plus signs alone', () => {
    expect(parseHash('#/meter?plan=a%2Fb+c').query['plan']).toBe('a/b+c');
  });

  it('keeps a value that contains an equals sign', () => {
    expect(parseHash('#/meter?plan=abc==').query['plan']).toBe('abc==');
  });

  it('survives a broken escape instead of throwing', () => {
    expect(parseHash('#/meter?plan=%E0%A4%A').query['plan']).toBe('%E0%A4%A');
  });
});

describe('planFromRoute', () => {
  it('returns the plan text on the meter route', () => {
    expect(planFromRoute(parseHash('#/meter?plan=H1-0.2-0K0.18C.08C'))).toBe('H1-0.2-0K0.18C.08C');
  });

  it('returns null without a plan, with an empty plan, or on another route', () => {
    expect(planFromRoute(parseHash('#/meter'))).toBeNull();
    expect(planFromRoute(parseHash('#/meter?plan='))).toBeNull();
    expect(planFromRoute(parseHash('#/quiet?plan=H1-0-0K0'))).toBeNull();
  });
});

describe('followLink', () => {
  const startAt = Date.UTC(2026, 11, 22, 21, 7);

  it('carries the print to another screen', () => {
    const print = { name: 'Zahnräder & co.gcode', plan: 'hp2~8wo~3a~normal,night~a.n0-b.q1', startAt };
    const link = followLink('https://example.test/app/?a=1#/quiet', print);
    expect(link).toMatch(/^https:\/\/example\.test\/app\/#\/follow\?/);
    expect(followedFromRoute(parseHash(link.slice(link.indexOf('#'))))).toEqual(print);
  });

  it('is nothing without a plan or a start', () => {
    for (const hash of ['#/follow', '#/follow?plan=hp2~1~~~', '#/follow?at=abc', '#/follow?plan=x&at=-1']) expect(followedFromRoute(parseHash(hash)), hash).toBeNull();
  });
});

describe('links made on a page that runs at home', () => {
  const print = { name: 'a', plan: 'N8c', startAt: 0 };

  it('go to the public site from an address only this computer can open', () => {
    for (const page of ['http://localhost:7125/#/quiet', 'http://127.0.0.1:4811/', 'http://[::1]:4811/']) {
      expect(meterLink(page, 'N8c')).toBe(`${SITE_URL}#/meter?plan=N8c`);
      expect(followLink(page, print).startsWith(`${SITE_URL}#/follow?`)).toBe(true);
    }
  });

  it('stay in the home network, except for the meter, which needs https to listen', () => {
    expect(followLink('http://192.168.1.20:4811/#/quiet', print).startsWith('http://192.168.1.20:4811/#/follow?')).toBe(true);
    expect(meterLink('http://192.168.1.20:4811/#/quiet', 'N8c')).toBe(`${SITE_URL}#/meter?plan=N8c`);
  });
});

describe('buildHash and meterLink', () => {
  it('round-trips through parseHash', () => {
    const hash = buildHash('/meter', { plan: 'a/b+c d' });
    expect(parseHash(hash)).toEqual({ path: '/meter', query: { plan: 'a/b+c d' } });
  });

  it('builds a link that replaces any existing hash and query', () => {
    expect(meterLink('https://example.test/app/?a=1#/quiet', 'N8c')).toBe(
      'https://example.test/app/#/meter?plan=N8c',
    );
  });

  it('carries the plan the tool writes to the meter page unchanged', () => {
    const plan: PlanTimeline = {
      totalSeconds: 1500,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 720 },
        { quiet: true, level: 'night', start: 720, end: 1020 },
        { quiet: false, level: 'normal', start: 1020, end: 1500 },
      ],
    };
    const link = meterLink('https://example.test/app/#/quiet', encodePlan(plan));
    const carried = planFromRoute(parseHash(link.slice(link.indexOf('#'))));
    expect(decodePlan(carried ?? '')).toEqual(plan);
  });
});
