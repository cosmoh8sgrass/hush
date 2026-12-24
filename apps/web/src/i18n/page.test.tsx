import { resolveObjectURL } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { openPrintFile, unhush } from '@u1-hush/core';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DeskWork } from '../engine/desk';
import type { DeskRequest } from '../engine/protocol';
import { followLink } from '../lib/route';
import { goTo, openSmallPage, type SmallElement } from './small-page';

const page = openSmallPage('#/quiet');
vi.setSystemTime(new Date(2026, 11, 23, 21, 40));

/** The real engine, on this thread. Counts the desks, so that it shows when a print is read again. */
let desks = 0;
/** Layers for the replay that are asked for and not there yet. */
let layersToCome = 0;
class EngineHere {
  onmessage: (event: { data: unknown }) => void = () => {};
  private readonly desk: DeskWork | null;
  private working = false;
  constructor(at: URL) {
    const main = at.pathname.endsWith('/worker.ts');
    if (main) desks++;
    this.desk = main
      ? new DeskWork((data) => {
          if (data.type === 'traced') layersToCome--;
          this.onmessage({ data });
        }, [], () => this.wake())
      : null;
  }
  async postMessage(asked: DeskRequest): Promise<void> {
    if (asked.type === 'open') await this.desk?.open(asked.file);
    else {
      if (asked.type === 'trace') {
        layersToCome++;
        // Late, as on a slow computer: until it is there, the replay shows the level before.
        await new Promise((done) => setTimeout(done, 1200));
      }
      this.desk?.take(asked);
    }
    this.wake();
  }
  terminate(): void {}
  private wake(): void {
    if (this.working || !this.desk) return;
    this.working = true;
    const step = async (): Promise<void> => {
      this.working = (await this.desk?.step()) ?? false;
      if (this.working) setImmediate(step);
    };
    setImmediate(step);
  }
}
vi.stubGlobal('Worker', EngineHere);
let openWith: (launch: { files: { getFile: () => Promise<File> }[] }) => void = () => {};
vi.stubGlobal('launchQueue', { setConsumer: (consumer: typeof openWith) => (openWith = consumer) });

/** Everything on the page that can be read or heard, apart from what says itself that it is English. */
function texts(element: SmallElement = page): string[] {
  const own = ['aria-label', 'title', 'alt', 'placeholder', 'aria-valuetext'].flatMap((name) => element.getAttribute(name) ?? []);
  return [
    ...own,
    ...element.childNodes.flatMap((child) => {
      if (child.nodeType === 3) return [child.data.trim()];
      const inner = child as SmallElement;
      return inner.getAttribute('lang') === 'en' || ['CODE', 'PRE', 'SELECT'].includes(inner.tagName) ? [] : texts(inner);
    }),
  ].filter((text) => /\p{L}{2}/u.test(text));
}
/** Names that are the same in every language. */
const NAME = /^(Hush|owl|Evening|Night|Silent|([\d.,]+ )?mm(\/s²?)?|GitHub|https:\S+|[\d.,]+\s(B|KB|MB)|[\w.-]+\.gcode(\.3mf)?|Hush .+ 0\.20mm Standard|Snapmaker Orca|OrcaSlicer)$/;
/** German words that are the same in English. */
const SAME = ['Extras', 'Normal', 'Block'];

// Read before the clock of a test runs: a busy computer takes its time over them.
const { App } = await import('../App');
await Promise.all([
  ...[import('../pages/Tool'), import('../pages/Follow'), import('../pages/Test'), import('./de'), import('./zh'), import('./common/de'), import('./common/zh')],
  ...[import('./tool/de'), import('./tool/zh'), import('./follow/de'), import('./follow/zh'), import('./test/de'), import('./test/zh')],
]);

const until = (done: () => void): Promise<void> => vi.waitFor(done, { timeout: 25_000, interval: 50 });
const print = (name: string, change: (gcode: Buffer) => Buffer = (gcode) => gcode): Promise<void> => {
  const file = new File([new Uint8Array(change(readFileSync(new URL(`../../../../fixtures/corpus/${name}`, import.meta.url))))], name);
  openWith({ files: [{ getFile: async () => file }] });
  return until(() => expect(page.textContent).toContain(name));
};
/** The quiet file is made, and what comes after it (the replay, the starts through the day) is on the page too. */
async function planned(): Promise<void> {
  let before = '';
  await vi.waitFor(
    () => {
      const done = page.all('button').some((button) => button.getAttribute('data-fresh') === 'true') && !page.all('section').some((part) => part.getAttribute('aria-busy') === 'true');
      const now = done ? page.textContent : '';
      const settled = done && now === before;
      before = now;
      expect(settled).toBe(true);
    },
    { timeout: 50_000, interval: 500 },
  );
}
/** Clicks the choice or the switch that has these words. */
const pick = (words: string): void => {
  const label = page.all('label').find((label) => label.textContent.startsWith(words));
  const id = label?.getAttribute('for');
  const input = id ? page.all('input').find((input) => input.getAttribute('id') === id) : label?.all('input')[0];
  if (!input) throw new Error(`Nothing to pick says ${words}`);
  input.checked = input.type === 'radio' || !input.checked;
  // Drawn before anything waits: the engine is on this thread here, and a long step of it would hold the page back.
  flushSync(() => input.happens('click'));
};
const press = (words: string): void => {
  const button = page.all('button').find((button) => button.textContent.trim() === words);
  if (!button) throw new Error(`No button says ${words}`);
  flushSync(() => button.happens('click'));
};
async function speak(language: 'en' | 'de' | 'zh'): Promise<void> {
  const [select] = page.all('select') as [SmallElement];
  select.value = language;
  select.happens('change');
  await until(() => expect(document.documentElement.lang).toBe({ en: 'en', de: 'de', zh: 'zh-Hans' }[language]));
}

/** Switches through the languages at the header. Everything the page says has to follow, and nothing else may change. */
async function saysAllOfIt(): Promise<void> {
  const settings = (): unknown[] => page.all('input').map(({ type, checked, value }) => [type, type === 'checkbox' || type === 'radio' ? checked : value]);
  const [english, chosen, files, read] = [new Set(texts()), settings(), names(), desks];
  const there: unknown[] = [];
  for (const language of ['de', 'zh'] as const) {
    await speak(language);
    const left = texts().filter((text) => !NAME.test(text) && (language === 'zh' ? !/\p{Script=Han}/u.test(text) : english.has(text) && !SAME.includes(text)));
    there.push({ language, stillEnglish: [...new Set(left)], settings: settings(), files: names(), read: desks });
  }
  await speak('en');
  expect(there).toEqual(['de', 'zh'].map((language) => ({ language, stillEnglish: [], settings: chosen, files, read })));
  expect(texts().filter((text) => /\p{Script=Han}/u.test(text))).toEqual([]);
}
const names = (): string[] => page.all('p').map((p) => p.textContent).filter((text) => text.endsWith('.gcode') || text.endsWith('.3mf'));

describe('the page that quiets a file, in every language', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    createRoot(page as unknown as HTMLElement).render(<App />);
    await until(() => expect([page.all('h1')[0]?.textContent, desks]).toEqual(['Quiet a file', 1]));
  });

  it('before there is a file', saysAllOfIt);

  it('keeps the loaded file, what was worked out and the settings', async () => {
    await print('quad-4t-pla.gcode.3mf');
    await planned();
    // The firmware's own planner makes it 1,021.6 s with every wait for a nozzle taken out.
    expect(page.textContent).toContain('Up to 17 minutes later if your nozzles heat faster');
    pick('Silent');
    pick('Chamber light off');
    await planned();
    expect(layersToCome).toBe(0);
    expect(names()).toContain('quad-4t-pla.gcode.3mf');
    await saysAllOfIt();
    expect(page.textContent).toContain('Silent mode all the way');
    expect(page.textContent).toContain('What was changed');
  });

  it('saves what the printer lists, and the whole package only when asked', async () => {
    const saved = new Map<string, Promise<ArrayBuffer>>();
    const onSave = (event: unknown): void => {
      const { download, href } = (event as { target: { download?: string; href: string } }).target;
      if (download) saved.set(download, resolveObjectURL(href)!.arrayBuffer());
    };
    page.addEventListener('click', onSave);
    press('Download the quiet file');
    await until(() => expect([...saved.keys()]).toEqual(['quad-4t-pla_hush.gcode']));
    press('Save the whole .gcode.3mf too');
    await until(() => expect([...saved.keys()]).toEqual(['quad-4t-pla_hush.gcode', 'quad-4t-pla_hush.gcode.3mf']));
    page.removeEventListener('click', onSave);

    const [plain, whole] = await Promise.all([...saved.values()].map(async (bytes) => Buffer.from(await bytes)));
    expect(plain!.equals(openPrintFile(whole!, 'whole.gcode.3mf').plates[0]!.gcode)).toBe(true);
    expect(readFileSync(new URL('../../../../fixtures/corpus/quad-4t-pla.gcode', import.meta.url)).equals(unhush(plain!))).toBe(true);
  });

  it('quiet hours, a later start, a time to keep to and own limits', async () => {
    pick('Only in quiet hours');
    pick('Later');
    pick('Own limits');
    pick('Keep to a time');
    await planned();
    expect(page.textContent).toContain('Drag the white bars');
    await saysAllOfIt();
  });

  it('the A/B test', async () => {
    pick('Keep to a time');
    pick('A/B test');
    await planned();
    pick('Try all three');
    await planned();
    await saysAllOfIt();
  });

  it('a file that Hush refuses', async () => {
    await print('box-1t-pla.gcode', (gcode) => Buffer.from(gcode.toString().replaceAll('Snapmaker U1', 'Acme MK4')));
    await until(() => expect(page.textContent).toContain('not for a Snapmaker U1'));
    await saysAllOfIt();
  });

  it('the page that follows a print, before it, through it and after it', async () => {
    const START = Date.now();
    // The A/B test of the four-colour print at three levels, as the engine plans it.
    const plan = 'hp2~128e~38o~normal,silent,night,evening~79e_1vi.n0.3-1xg.q1.5-1bs.n0.7-sc.q2.9-1bi.n0.a-1eu.q3.c-1bi.n0.e-1ju.q2.g-1bi.n0.i-1ek.q3.k-1b8.n0.m-xm.q1.o-1bi.n0.p-1ea.q3.r-1bi.n0.t-ws.q1.v-1bs.n0.w-r8.q2.y-1s6.n0.z-316.q1.11-104.n0.13-1h2.q2.14';
    goTo('#/follow');
    await until(() => expect(page.textContent).toContain('Make a print quiet first.'));
    await saysAllOfIt();
    goTo(new URL(followLink(location.href, { name: 'owl', plan, startAt: START })).hash);
    for (const [minutes, headline] of [[-30, 'Not started yet.'], [5, 'Full speed until'], [22, 'Quiet until'], [400, 'Done at']] as const) {
      vi.setSystemTime(START + minutes * 60_000);
      await until(() => expect(page.textContent).toContain(headline));
      await saysAllOfIt();
    }
    vi.setSystemTime(START);
  });

  it('the test prints', async () => {
    vi.stubGlobal('fetch', async (path: string) => new Response(readFileSync(new URL(`../../public/${path}`, import.meta.url))));
    goTo('#/test');
    for (const print of ['Four colours', 'All three levels', 'One colour']) {
      await until(() => expect(page.textContent).toContain('Have a U1? Measure it.'));
      pick(print);
      await until(() => expect(page.textContent).toContain('Making the file'));
      await until(() => expect(page.textContent).toContain('Download the test print'));
      await saysAllOfIt();
    }
  });
});
