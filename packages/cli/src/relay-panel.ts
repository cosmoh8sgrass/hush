import { NIGHT_LEVELS, PrinterError, leftLimits, printerNow, resetLimits, switchQuiet } from '@u1-hush/printer';
import type { LeftLimit, NightLevel, PrinterNow } from '@u1-hush/printer';
import { lowWords, printText } from './commands/live.js';
import { whole } from './format.js';
import { escapeHtml, page } from './page.js';

/**
 * The relay's page: the printer now, quiet mode's switch, and what went through. OrcaSlicer opens
 * the address of its print host as its Device tab (2.4.2, PrintHost::get_print_host_webui), so this
 * page is what an owner sees there. The relay asks the printer and writes the HTML; the page only
 * fetches it again, so it also works where a browser may not talk to the printer by itself.
 */

export interface PassedNote {
  at: Date;
  text: string;
}

const NAMES: Record<NightLevel, string> = { evening: 'Evening', night: 'Night', silent: 'Silent', own: 'Own' };
const TITLE = { on: 'Quiet mode is on', armed: 'Quiet mode is waiting', off: 'Quiet mode is off' } as const;
const REFRESH_MS = 5000;

/** What the buttons send. */
export type Press = 'off' | NightLevel | 'hour' | 'reset';
export const isPress = (value: unknown): value is Press => value === 'off' || value === 'hour' || value === 'reset' || NIGHT_LEVELS.some((level) => level === value);

const fact = (name: string, value: string, more = ''): string => `<div><dt>${name}</dt><dd><strong>${value}</strong>${more === '' ? '' : ` <span class="quiet">${more}</span>`}</dd></div>`;

function factsOf({ limits, chamber, coverFan, light }: PrinterNow): string {
  const wanted = (asked: number | undefined, held: number, unit: string): string => (asked !== undefined && asked > held ? `the print asked for ${whole(asked)}&nbsp;${unit}` : '');
  return `<dl>${[
    fact('Top speed', `${whole(limits.velocity)} mm/s`, wanted(limits.asked?.velocity, limits.velocity, 'mm/s')),
    fact('Acceleration', `${whole(limits.accel)} mm/s²`, wanted(limits.asked?.accel, limits.accel, 'mm/s²')),
    chamber === null ? '' : fact('Chamber', `${Math.round(chamber)} °C`),
    coverFan === null ? '' : fact('Top cover fan', coverFan > 0 ? `${Math.round(coverFan * 100)} %` : 'off'),
    light === null ? '' : fact('Chamber light', light ? 'on' : 'off'),
  ].join('')}</dl>`;
}

function nowHtml(now: PrinterNow, low: readonly LeftLimit[], failed: string | null): string {
  const { quiet, reason, print } = now;
  const current = quiet.mode === 'off' ? 'off' : quiet.level;
  const choices = (['off', ...NIGHT_LEVELS.filter((level) => level !== 'own' || quiet.own !== null)] as const)
    .map((choice) => `<button type="button" id="to-${choice}" data-press="${choice}" aria-pressed="${current === choice}">${choice === 'off' ? 'Off' : NAMES[choice]}</button>`)
    .join('');
  return [
    `<p class="title">${TITLE[quiet.mode]}${quiet.mode === 'off' ? '' : `, ${quiet.level === 'own' ? 'at your own limits' : `at ${NAMES[quiet.level]}`}`}</p>`,
    `<p>${quiet.installed ? escapeHtml(reason) : 'Hush is not on this printer yet. Files from the slicer are made quiet all the same. To switch a running print too, set your night hours once: <code>hush night 22:00-07:00</code>'}</p>`,
    quiet.installed ? `<div class="choices" role="group" aria-label="Switch quiet mode">${choices}</div><p><button type="button" id="to-hour" data-press="hour">Quiet for the next hour</button></p>` : '',
    failed === null ? '' : `<p class="failed" role="alert">${escapeHtml(failed)}</p>`,
    low.length === 0
      ? ''
      : `<div class="left"><p><strong>The next print would start slowed down.</strong> The printer still has quiet limits: ${escapeHtml(lowWords(low))}.</p><button type="button" id="to-reset" data-press="reset">Full speed again</button></div>`,
    `<p class="print">${escapeHtml(printText(print))}</p>`,
    print.state === 'printing' || print.state === 'paused' ? `<progress value="${print.progress.toFixed(3)}" aria-label="How far the file is printed"></progress>` : '',
    factsOf(now),
  ].join('\n');
}

const listHtml = (notes: readonly PassedNote[]): string =>
  notes.length === 0
    ? '<p class="quiet">Nothing yet. Slice, then Print or Send as usual.</p>'
    : `<table><tbody>${notes.map(({ at, text }) => `<tr><td>${escapeHtml(at.toTimeString().slice(0, 5))}</td><td>${escapeHtml(text)}</td></tr>`).join('')}</tbody></table>`;

export class RelayPanel {
  /** Limits left behind, for the state of the printer they were read in: the question goes through its console. */
  private low: { key: string; found: LeftLimit[] } = { key: '', found: [] };

  constructor(
    /** The printer's address without a slash at its end. */
    private readonly base: string,
    /** One sentence: how files are made quiet. */
    private readonly how: string,
  ) {}

  page(notes: readonly PassedNote[]): string {
    const { hostname } = new URL(this.base);
    return page(
      'Hush relay',
      `<div class="card" id="now" aria-live="polite"><p class="quiet">Asking the printer.</p></div>
<h2>Passed on to the printer</h2>
<p class="quiet">${escapeHtml(this.how)}</p>
<div id="passed">${listHtml(notes)}</div>
<p class="foot quiet">Hush relay for the printer at ${escapeHtml(this.base.replace(/^https?:\/\//, ''))}. <a href="http://${escapeHtml(hostname)}/" target="_blank" rel="noreferrer">Open the printer's own page</a></p>`,
      CSS,
      SCRIPT,
    );
  }

  /** The parts of the page that change, as the script puts them in. */
  async parts(notes: readonly PassedNote[], failed: string | null = null): Promise<{ now: string; passed: string }> {
    let now: string;
    try {
      const got = await printerNow(this.base);
      now = nowHtml(got, await this.leftIn(got), failed);
    } catch (error) {
      if (!(error instanceof PrinterError)) throw error;
      now = `<p class="title">The printer does not answer</p>\n<p>${escapeHtml(error.message)}</p>`;
    }
    return { now, passed: listHtml(notes) };
  }

  async press(press: Press, notes: readonly PassedNote[]): Promise<{ now: string; passed: string }> {
    let failed: string | null = null;
    try {
      if (press === 'reset') await resetLimits(this.base);
      else await switchQuiet(this.base, press === 'off' ? { on: false } : press === 'hour' ? { on: true, minutes: 60 } : { on: true, level: press });
      this.low.key = '';
    } catch (error) {
      if (!(error instanceof PrinterError)) throw error;
      failed = error.message;
    }
    return this.parts(notes, failed);
  }

  private async leftIn({ print, limits }: PrinterNow): Promise<LeftLimit[]> {
    if (print.state === 'printing' || print.state === 'paused' || print.state === 'busy') return [];
    const key = `${print.state} ${limits.velocity} ${limits.accel}`;
    // No answer here is no news: the panel around it says when the printer is gone.
    if (this.low.key !== key) this.low = { key, found: await leftLimits(this.base).then(({ low }) => low, () => []) };
    return this.low.found;
  }
}

const CSS = `
main{max-width:760px;padding:24px 20px 32px}
.card{padding:22px 24px;border:1px solid var(--border);border-radius:24px;background:var(--surface)}
.card>:first-child{margin-top:0}
.card>:last-child{margin-bottom:0}
.title{font-size:1.4rem;font-weight:600;line-height:1.25;margin:0 0 4px}
.failed{color:var(--danger)}
button{min-height:44px;padding:8px 16px;border:1px solid var(--control-border);border-radius:12px;background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer}
button:hover{border-color:var(--accent)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button[aria-pressed=true]{border-color:transparent;background:var(--button-bg);color:var(--button-ink)}
[aria-busy=true] button{opacity:.6}
.choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:8px;margin:16px 0}
.left{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:16px 0;padding:12px 16px;border-radius:12px;background:var(--warning-surface)}
.left p{flex:1 1 260px;margin:0}
.print{margin:16px 0 0;overflow-wrap:anywhere}
progress{display:block;width:100%;height:6px;margin:10px 0 0;border:0;border-radius:3px;overflow:hidden;background:var(--border);appearance:none}
progress::-webkit-progress-bar{background:var(--border)}
progress::-webkit-progress-value{background:var(--accent)}
progress::-moz-progress-bar{background:var(--accent)}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:14px 24px;margin:18px 0 0;padding-top:16px;border-top:1px solid var(--border)}
dt{color:var(--text-2);font-size:.875rem}
dd{display:flex;flex-direction:column;margin:0}
dd strong{font-weight:500}
dd .quiet,.foot{font-size:.875rem}
.foot{margin-top:24px}
td{overflow-wrap:anywhere}
td:first-child{white-space:nowrap;font-variant-numeric:tabular-nums}
`;

/**
 * Puts in what changed and nothing else, so that the keyboard stays where it was and a screen reader
 * hears only news. Rests while the tab is not looked at: OrcaSlicer keeps its Device tab loaded.
 */
const SCRIPT = `
const box = document.getElementById('now');
const list = document.getElementById('passed');
const shown = { now: '', passed: '' };
let busy = false;
function put(place, name, html) {
  if (shown[name] === html) return;
  shown[name] = html;
  const held = document.activeElement && document.activeElement.id;
  place.innerHTML = html;
  if (held) document.getElementById(held)?.focus();
}
async function ask(press) {
  if (busy) return;
  busy = true;
  if (press) box.setAttribute('aria-busy', 'true');
  try {
    const answer = await fetch('/hush/panel', press
      ? { method: 'POST', headers: { 'X-Hush-Page': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ press }) }
      : { headers: { 'X-Hush-Page': '1' } });
    if (!answer.ok) throw new Error();
    const parts = await answer.json();
    put(box, 'now', parts.now);
    put(list, 'passed', parts.passed);
  } catch {
    put(box, 'now', '<p class="title">The Hush relay has stopped</p><p>Start it again with <code>hush relay</code>. This page then goes on by itself.</p>');
  }
  box.removeAttribute('aria-busy');
  busy = false;
}
box.addEventListener('click', (event) => {
  const button = event.target.closest('[data-press]');
  if (button) ask(button.dataset.press);
});
document.addEventListener('visibilitychange', () => document.hidden || ask());
setInterval(() => document.hidden || ask(), ${REFRESH_MS});
ask();
`;
