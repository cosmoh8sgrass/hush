import { basename } from 'node:path';
import { HUSH_VERSION, joltsOf } from '@u1-hush/core';
import type { HushReport } from '@u1-hush/core';
import { EXPOSURE_BINS } from '@u1-hush/sim';
import type { Done, Failed } from './commands/quiet.js';
import { clock, duration, height, percent, whole } from './format.js';
import type { Job, PlateOutcome } from './job.js';
import { escapeHtml as h, page } from './page.js';
import { PREDICTED, levelName, limits, modeText, notesOf } from './report.js';

/** The page `--report` writes: one file with everything in it, to keep, send or print. */

const CSS = `
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:20px 0;padding:0}
.facts div{background:var(--bg-tint);border:1px solid var(--border);border-radius:var(--radius-small);padding:12px 14px}
.facts dt{color:var(--text-2);font-size:.875rem}
.facts dd{margin:2px 0 0;font-size:1.35rem;font-weight:600;line-height:1.25}
.facts small{display:block;color:var(--text-2);font-size:.875rem;font-weight:400}
h3{font-size:1rem;margin:28px 0 6px}
section+section{border-top:1px solid var(--border);margin-top:40px;padding-top:8px}
ul{margin:6px 0;padding-left:20px}
li{margin:4px 0}
.wide{overflow-x:auto}
.number{text-align:right;white-space:nowrap}
.key{display:flex;flex-wrap:wrap;gap:4px 20px;margin:6px 0 10px;padding:0;list-style:none;font-size:.875rem;color:var(--text-2)}
.key li{margin:0}
.swatch{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.normal{background:var(--level-normal)}
.evening{background:var(--level-evening)}
.night{background:var(--level-night)}
.silent{background:var(--level-silent)}
.own{background:var(--level-own)}
.hush{background:var(--accent)}
.speeds{border-collapse:separate;border-spacing:0}
.speeds th,.speeds td{border:0;padding:6px 0}
.speeds th{width:1%;white-space:nowrap;font-weight:400;color:var(--text);padding-right:14px;vertical-align:middle}
.bar{display:flex;align-items:center;gap:8px;height:16px;border-left:1px solid var(--axis);font-size:.8125rem}
.bar+.bar{margin-top:2px}
.bar i{display:block;height:14px;border-radius:0 4px 4px 0;flex:none}
.bar span{white-space:nowrap}
.bar span:first-child{margin-left:6px}
.strip{display:flex;gap:2px;height:20px;margin:8px 0 4px}
.strip i{display:block;border-radius:4px;min-width:2px}
.ends{display:flex;justify-content:space-between;font-size:.875rem;color:var(--text-2)}
footer{margin-top:40px;padding-top:12px;border-top:1px solid var(--border);color:var(--text-2);font-size:.875rem}
@media print{
  :root{font-size:10.5pt}
  body{background:none}
  main{max-width:none;padding:0}
  .facts div{background:none}
  section,h2,h3{break-after:avoid}
  section{break-after:auto}
  tr,.facts,.strip,li{break-inside:avoid}
  .normal,.evening,.night,.silent,.own,.hush{print-color-adjust:exact;-webkit-print-color-adjust:exact}
}
`;

/** Upper ends of the rows of the chart, mm/s. All of them are edges of the simulator's own bins. */
const ROWS = [100, 200, 300, 400, Infinity];

/** Seconds of motion in each row's range of speeds. */
export function secondsPerRow(secondsAtVelocity: readonly number[]): number[] {
  return ROWS.map((upper, i) => {
    const lower = i === 0 ? 0 : (ROWS[i - 1] as number);
    return secondsAtVelocity.reduce((sum, seconds, bin) => {
      const edge = bin === secondsAtVelocity.length - 1 ? Infinity : (EXPOSURE_BINS.velocity[bin] as number);
      return edge > lower && edge <= upper ? sum + seconds : sum;
    }, 0);
  });
}

function levelClass(id: string): string {
  return ['normal', 'evening', 'night', 'silent'].includes(id) ? id : 'own';
}

const swatch = (id: string): string => `<span class="swatch ${levelClass(id)}"></span>`;

function speedChart(report: HushReport): string {
  const before = secondsPerRow(report.before.stats.secondsAtVelocity);
  const after = secondsPerRow(report.after.stats.secondsAtVelocity);
  const longest = Math.max(...before, ...after);
  if (!(longest > 0)) return '';
  const bar = (seconds: number, kind: string, what: string): string => {
    const text = seconds < 0.5 ? 'none' : duration(seconds);
    // The longest bar leaves room for its own label.
    const size = seconds < 0.5 ? '' : `<i class="${kind}" style="width:calc((100% - 6rem)*${(seconds / longest).toFixed(4)})"></i>`;
    return `<div class="bar" title="${what}: ${text}">${size}<span>${text}</span></div>`;
  };
  const rows = ROWS.map((upper, i) => {
    const lower = i === 0 ? 0 : (ROWS[i - 1] as number);
    const range = i === 0 ? `up to ${upper}` : upper === Infinity ? `above ${lower}` : `${lower} to ${upper}`;
    return `<tr><th scope="row">${range}</th><td>${bar(before[i] as number, 'normal', 'As sliced')}${bar(after[i] as number, 'hush', 'With Hush')}</td></tr>`;
  });
  return `<h3>How long the head moves at each speed, in mm/s</h3>
<ul class="key"><li>${swatch('normal')}As sliced (upper bar)</li><li><span class="swatch hush"></span>With Hush (lower bar)</li></ul>
<table class="speeds"><tbody>${rows.join('')}</tbody></table>`;
}

/** The print from start to finish as one strip, when it is not the same all the way. */
function strip(report: HushReport): string {
  if (report.switches.length === 0) return '';
  // The start routine comes before the first layer and stays as it is, whatever the hours say.
  const spans = [{ level: 'normal', seconds: report.layers[0]?.startTime ?? 0 }];
  let at = spans[0]?.seconds as number;
  const until = (level: string, end: number): void => {
    const last = spans.at(-1) as (typeof spans)[number];
    if (last.level === level) last.seconds += end - at;
    else spans.push({ level, seconds: end - at });
    at = end;
  };
  for (const s of report.switches) until(s.from, s.atSeconds);
  until(report.switches.at(-1)?.to as string, report.after.time);
  const used = [...new Set(spans.map((span) => span.level))];
  const offset = report.utcOffsetMinutes;
  return `<h3>From start to finish</h3>
<ul class="key">${used.map((id) => `<li>${swatch(id)}${h(id === 'normal' ? 'As sliced' : levelName(report, id))}</li>`).join('')}</ul>
<div class="strip" role="img" aria-label="${h(spans.map((span) => `${levelName(report, span.level)} for ${duration(span.seconds)}`).join(', then '))}">${spans
    .map((span) => `<i class="${levelClass(span.level)}" style="flex:${Math.max(span.seconds, 0).toFixed(0)} 1 0" title="${h(levelName(report, span.level))}: ${duration(span.seconds)}"></i>`)
    .join('')}</div>
<div class="ends"><span>${clock(report.startAt, report.startAt, offset)}</span><span>${clock(report.after.finishAt, report.startAt, offset)}</span></div>`;
}

function switchTable(report: HushReport): string {
  if (report.switches.length === 0) return '';
  const rows = report.switches.map(
    (s) =>
      `<tr><td>${clock(s.atClock, report.startAt, report.utcOffsetMinutes)}</td><td class="number">${s.layer + 1}</td><td class="number">${height(s.z)}</td><td>${swatch(s.to)}${h(levelName(report, s.from))} to ${h(levelName(report, s.to))}</td></tr>`,
  );
  return `<h3>Switches</h3>
<div class="wide"><table><thead><tr><th>Time</th><th class="number">Layer</th><th class="number">Height</th><th>Change</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function peaks(report: HushReport): string {
  if (report.quietControlled === null) return '';
  const { before, after } = report.quietControlled;
  const row = (what: string, was: number, now: number, unit: string): string => `<tr><td>${what}</td><td class="number">${whole(was)} ${unit}</td><td class="number">${whole(now)} ${unit}</td></tr>`;
  return `<h3>Highest values in the quiet layers</h3>
<div class="wide"><table><thead><tr><th>Moves Hush controls</th><th class="number">As sliced</th><th class="number">With Hush</th></tr></thead><tbody>
${row('Speed', before.peakVelocity, after.peakVelocity, 'mm/s')}
${row('Acceleration', before.peakAccel, after.peakAccel, 'mm/s²')}
${row('Z acceleration', before.zPeakAccel, after.zPeakAccel, 'mm/s²')}
</tbody></table></div>`;
}

function nextTime({ joltSources, advice }: PlateOutcome): string {
  if (advice.length === 0) return '';
  const items = (kind: 'printer' | 'process'): string => advice.filter(({ preset }) => preset === kind).map(({ where, setting, value, why }) => `<li>${h(where)}: <b>${h(setting)}, ${h(value)}</b>. ${h(why)}</li>`).join('');
  const bed = items('printer') === '' ? '' : `<h3>A quieter bed next time</h3>
<ul>${items('printer')}</ul>`;
  if (items('process') === '') return bed;
  const all = joltSources.reduce((sum, { count }) => sum + count, 0);
  const rows = joltSources.slice(0, 4).map(({ name, count }) => `<tr><td>${h(name)}</td><td class="number">${whole(count)}</td><td class="number">${percent((100 * count) / all)}</td></tr>`);
  return `${bed}<h3>Fewer jolts next time</h3>
<div class="wide"><table><thead><tr><th>Where the sliced print jolts</th><th class="number">Jolts</th><th class="number">Share</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<p>In the slicer's process settings:</p>
<ul>${items('process')}</ul>`;
}

function plateBody(outcome: PlateOutcome, job: Job): string {
  const { report } = outcome;
  const offset = report.utcOffsetMinutes;
  const at = (ms: number): string => clock(ms, report.startAt, offset);
  const added = report.timeAddedSeconds;
  const cost = Math.abs(added) < 0.5 ? 'the same as sliced' : `${duration(added)} ${added > 0 ? 'longer' : 'shorter'} (${added > 0 ? '+' : '-'}${percent(report.timeAddedPercent)})`;
  const jolts = joltsOf(report);
  const facts: Array<[string, string, string]> = outcome.changed
    ? [
        ['Print time', duration(report.after.time), cost],
        ['Start', at(report.startAt), job.wait !== null ? `by itself, ${duration(job.wait.seconds)} after you press start` : job.startIsNow ? 'when this was made' : 'as planned'],
        ['Finish', at(report.after.finishAt), `as sliced ${at(report.before.finishAt)}`],
        ['Quiet for', duration(report.quietSeconds), `${report.layers.filter((layer) => layer.level !== 'normal').length} of ${report.layers.length} layers`],
        ...(jolts.before > 0 ? [['Jolts', jolts.after === 0 ? 'none' : whole(jolts.after), `${whole(jolts.before)} as sliced: hard starts and stops`] as [string, string, string]] : []),
      ]
    : [
        ['Print time', duration(report.before.time), 'as sliced'],
        ['Finish', at(report.before.finishAt), `if it starts at ${at(report.startAt)}`],
      ];
  const parts = [
    `<p class="quiet">${h(outcome.changed ? modeText(report, job.quietHours) : 'Nothing needed changing: every layer prints as sliced.')}</p>`,
    `<dl class="facts">${facts.map(([name, value, more]) => `<div><dt>${name}</dt><dd>${h(value)}<small>${h(more)}</small></dd></div>`).join('')}</dl>`,
  ];
  if (outcome.changed) {
    parts.push(strip(report), speedChart(report), switchTable(report));
    parts.push(
      `<h3>Limits</h3>`,
      ...report.policies.map((policy) => `<p>${swatch(policy.id)}<b>${h(policy.label)}</b>: ${h(limits(report, policy).join(', '))}.</p>`),
      `<p>${report.protectSurface ? 'Outer walls keep their sliced speed and acceleration.' : 'Outer walls are slowed too.'}</p>`,
      peaks(report),
    );
    if (report.aboveCaps.length > 0) {
      parts.push(
        '<h3>Still above these limits</h3>',
        `<ul>${report.aboveCaps.map((item) => `<li>${h(item.note)} ${whole(item.moves)} moves, ${duration(item.seconds)} in all, up to ${whole(item.peakVelocity)} mm/s and ${whole(item.peakAccel)} mm/s².</li>`).join('')}</ul>`,
      );
    }
  }
  const notes = notesOf(report);
  if (notes.length > 0) parts.push('<h3>Good to know</h3>', `<ul>${notes.map((note) => `<li>${h(note)}</li>`).join('')}</ul>`);
  parts.push(nextTime(outcome));
  return parts.filter((part) => part !== '').join('\n');
}

function overview(results: ReadonlyArray<Done | Failed>): string {
  const rows = results.flatMap((result) => {
    const name = basename(result.input);
    if ('error' in result) {
      const reason = result.error.startsWith(`${name}: `) ? result.error.slice(name.length + 2) : result.error;
      return [`<tr><td>${h(name)}</td><td colspan="4">Refused. ${h(reason)}</td></tr>`];
    }
    return result.outcomes.map(({ name: plate, report, changed }) => {
      const at = clock(report.after.finishAt, report.startAt, report.utcOffsetMinutes);
      const added = changed ? `${duration(report.timeAddedSeconds)} (${report.timeAddedSeconds < 0 ? '-' : '+'}${percent(report.timeAddedPercent)})` : 'not changed';
      return `<tr><td>${h(result.outcomes.length > 1 ? `${name}, ${plate}` : name)}</td><td class="number">${duration(report.before.time)}</td><td class="number">${duration(report.after.time)}</td><td class="number">${added}</td><td class="number">${at}</td></tr>`;
    });
  });
  return `<div class="wide"><table><thead><tr><th>File</th><th class="number">As sliced</th><th class="number">With Hush</th><th class="number">Added</th><th class="number">Finish</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

export function reportPage(results: ReadonlyArray<Done | Failed>, job: Job): string {
  const done = results.filter((result): result is Done => !('error' in result));
  const single = results.length === 1 ? done[0] : undefined;
  const body: string[] = [];
  const title = single === undefined ? `Quiet plan for ${results.length} prints` : `Quiet plan for ${basename(single.input)}`;
  body.push(`<h1>${h(title)}</h1>`);
  if (single === undefined) body.push(overview(results));
  for (const file of done) {
    for (const outcome of file.outcomes) {
      const names = [...(single === undefined ? [basename(file.input)] : []), ...(file.outcomes.length > 1 ? [outcome.name] : [])];
      body.push(`<section>${names.length === 0 ? '' : `<h2>${h(names.join(', '))}</h2>`}\n${plateBody(outcome, job)}\n</section>`);
    }
  }
  const settings = [...(job.as === null ? [] : [`as "${job.as}"`]), ...Object.entries(job.fromSettings).map(([name, value]) => `${name} ${value}`)];
  const now = Date.now();
  body.push(`<footer>
${settings.length === 0 ? '' : `<p>From the owner's settings: ${h(settings.join(', '))}.</p>\n`}<p>${PREDICTED} They say how the machine moves, not how loud it is.</p>
<p>Made by Hush ${h(HUSH_VERSION)} on ${new Date(now).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} at ${clock(now, now, -new Date(now).getTimezoneOffset())}.</p>
</footer>`);
  return page(title, body.join('\n'), CSS);
}
