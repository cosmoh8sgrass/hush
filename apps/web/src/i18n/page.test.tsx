import { readFileSync } from 'node:fs';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DeskWork } from '../engine/desk';
import type { DeskRequest } from '../engine/protocol';
import { openSmallPage, type SmallElement } from './small-page';

const page = openSmallPage('#/quiet');
vi.setSystemTime(new Date(2026, 11, 23, 21, 40));

/** The real engine, on this thread. Counts the desks, so that it shows when a print is read again. */
let desks = 0;
class EngineHere {
  onmessage: (event: { data: unknown }) => void = () => {};
  private readonly desk: DeskWork | null;
  private working = false;
  constructor(at: URL) {
    const main = at.pathname.endsWith('/worker.ts');
    if (main) desks++;
    this.desk = main ? new DeskWork((data) => this.onmessage({ data }), [], () => this.wake()) : null;
  }
  async postMessage(asked: DeskRequest): Promise<void> {
    if (asked.type === 'open') await this.desk?.open(asked.file);
    else this.desk?.take(asked);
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
const NAME = /^(Hush|Evening|Night|Silent|([\d.,]+ )?mm(\/s²?)?|GitHub|https:\S+|[\d.,]+\s(B|KB|MB)|[\w.-]+\.gcode(\.3mf)?|Hush .+ 0\.20mm Standard|Snapmaker Orca|OrcaSlicer)$/;
/** German words that are the same in English. */
const SAME = ['Extras', 'Normal', 'Block'];

// Read before the clock of a test runs: a busy computer takes its time over them.
const { App } = await import('../App');
await Promise.all([import('../pages/Tool'), import('./de'), import('./zh'), import('./common/de'), import('./common/zh'), import('./tool/de'), import('./tool/zh')]);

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
      const now = page.textContent;
      const settled = now === before && page.all('button').some((button) => button.getAttribute('data-fresh') === 'true');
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
  input.happens('click');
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
    pick('Silent');
    pick('Chamber light off');
    await planned();
    expect(names()).toContain('quad-4t-pla.gcode.3mf');
    await saysAllOfIt();
    expect(page.textContent).toContain('Silent mode all the way');
    expect(page.textContent).toContain('What was changed');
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
});
