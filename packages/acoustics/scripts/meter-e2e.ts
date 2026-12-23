/**
 * End-to-end check of the meter page in real Chrome, with a simulated microphone.
 *
 *   pnpm --filter @u1-hush/acoustics e2e:meter -- --out <folder>
 *
 * What it does:
 *  1. builds the web app into <folder>/dist and serves it on http://127.0.0.1:5181;
 *  2. writes two sound files from one short A/B plan: noise whose quiet blocks are
 *     exactly 5 dB below the normal ones, and noise with no difference at all;
 *  3. starts one headless Chrome per file, with the file as the microphone
 *     (--use-fake-device-for-media-stream --use-file-for-fake-audio-capture);
 *  4. opens the meter link with the plan, on a 360 px wide phone screen, and taps
 *     through the whole flow: check, start, "the first layer is starting" when the sound
 *     starts, a second tap at a later layer, automatic end;
 *  5. checks that the page reports the known difference, says "no clear difference" for
 *     the file without one, copies a result whose code reads back to the same figure,
 *     downloads the data and opens it again to the same figure;
 *  6. opens the sample result, in dark and light, and records two short prints
 *     without a plan, which must come out as "cannot tell" (each is under a minute).
 *
 *  7. runs the quick test on a sound that changes over every 42 s, tapping when it does.
 *  8. logs a night of four minutes, dropping the page in the middle.
 *  9. compares, describes, draws and deletes measurements kept from before.
 * 10. lets the phone hear its own speaker, first as it is and then through gain control.
 * 11. runs the speed check on a sound with its real schedule and one speed that rings, without a tap.
 * 12. runs it twice, the second time 5 dB quieter, and lets the page hold the two against each other.
 *
 * `--only quick,sample` runs some of the cases: difference, none, quick, sample, night, earlier, phone, speeds, mat.
 * Screenshots of every step stay in <folder>/shots. Everything else is deleted.
 * Exit code 0 only if every check passed.
 *
 * What it cannot show: how a real phone's browser treats the microphone, how a real
 * printer sounds, or what happens when a phone locks its screen. The plan here has
 * blocks of 8 to 22 s so a run takes minutes; the page analyses such a plan with guards
 * scaled to its blocks (`abOptionsForPlan`), where a real plan of 90 s blocks gets the defaults.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeResult, encodePlan, exportRecording, importRecording, makeTestPlan, planAmbiguity, planProgress, QUICK_STRETCHES, recordingFromCsv, syntheticRecording, type PlanTimeline } from '../src/index.js';
import { CHECKED_SPEEDS, speedCheckFile } from '../../core/src/speedcheck.js';
import { arg, closeBrowser, evaluate, findChrome, hasText, launch, out, PORT, repo, scrollTo, serve, shot, shots, sleep, tap, waitFor, writeWav, type Report } from './meter-browser.js';

const TRUE_DIFFERENCE_DB = -5;
const TOLERANCE_DB = 0.5;
/** Idle noise before the first block. The stream opens at the check, so part of it passes before recording starts. */
const LEAD_SECONDS = 25;
const STRETCH = 1.03;

// ── One case ──────────────────────────────────────────────────────────────

/** The live level the page shows, or -99 before there is one. */
const shownLevel = `parseFloat((document.querySelector('.hm-level__value')?.innerText ?? '-99').replace('\u2212', '-'))`;
const heardPrinting = `${shownLevel} > -35`;
/** Halfway between the normal and the quiet level of the sound files, as the page shows them. */
const BETWEEN_DB = -22.4;

/** The motion sensor of a phone that lies on a shelf, until `phoneTilt` turns it. A computer has none. */
const LYING_PHONE = `
  window.phoneTilt = 0;
  setInterval(() => {
    const a = window.phoneTilt * Math.PI / 180;
    window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 9.8 * Math.sin(a), y: 0, z: 9.8 * Math.cos(a) } }));
  }, 40);`;

/**
 * A phone whose microphone hears its own speaker, in a room with a little noise of its own. The browser says
 * nothing about gain control, as some do. With `phoneSqueezes` there is some, and it evens out loud and quiet.
 */
const HEARS_ITSELF = `
  const Native = window.AudioContext;
  let last = null;
  window.AudioContext = class extends Native {
    constructor(options) {
      super(options);
      last = this;
      this.air = new GainNode(this, { gain: 0.18 });
      this.ear = new MediaStreamAudioDestinationNode(this, { channelCount: 1 });
      const second = this.createBuffer(1, this.sampleRate, this.sampleRate);
      second.getChannelData(0).forEach((_, i, all) => (all[i] = (Math.random() - 0.5) * 0.0006));
      const room = new AudioBufferSourceNode(this, { buffer: second, loop: true });
      const heard = new GainNode(this);
      this.air.connect(heard);
      room.connect(heard);
      room.start();
      const squeeze = new DynamicsCompressorNode(this, { threshold: -45, knee: 0, ratio: 4 });
      if (localStorage.getItem('phone-squeezes')) heard.connect(squeeze).connect(this.ear);
      else heard.connect(this.ear);
    }
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination && this.context.air) connect.call(this, this.context.air);
    return connect.call(this, to, ...rest);
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => last.ear.stream;`;

const RESULT_TEXT = `[...document.querySelectorAll('.hm-figure, .hm-facts > div')].map((d) => d.innerText.replace(/\\n/g, ': ')).join(' | ')`;

async function runCase(chrome: string, name: string, wav: string, url: string, plan: PlanTimeline, stopAfterSeconds: number, expectDifference: boolean): Promise<Report> {
  const b = await launch(chrome, wav, name);
  const { page } = b;
  const res: Report = { name, checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  try {
    if (!expectDifference) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: LYING_PHONE });
    await page.send('Page.navigate', { url });
    await waitFor(page, hasText('Check the microphone'), 'the meter page', 20_000);
    await shot(page, `${name}-1-place`);

    await tap(page, 'Check the microphone');
    await waitFor(page, `${hasText('The microphone works.')} || ${hasText('cannot measure like this yet')}`, 'the microphone check', 30_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-2-checked`, false);
    check(await evaluate<boolean>(page, hasText('The microphone works.')), 'microphone check passed');

    await tap(page, 'Start the meter');
    await waitFor(page, hasText('The first layer is starting'), 'the recording to start', 15_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-3-waiting`, false);
    // What an owner sees, the script hears: the level jumps when the print's sound begins.
    await waitFor(page, heardPrinting, 'the first layer to be heard', 60_000);
    const firstLayerAt = Date.now();
    await tap(page, 'The first layer is starting');
    await sleep(15_000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-4-recording`, false);
    const live = await evaluate<string>(page, `document.querySelector('.hm-facts--live')?.innerText ?? ''`);
    check(/block \d+ of \d+/.test(live), `live view names the block printing now (${live.split('\n').slice(2, 4).join(': ')})`);
    if (!expectDifference) {
      await evaluate(page, 'window.phoneTilt = 12');
      await waitFor(page, hasText('The phone was moved at'), 'the page to notice the moved phone', 10_000);
      await shot(page, `${name}-4-moved`, false);
    }
    const level = await evaluate<string>(page, `document.querySelector('.hm-level__value')?.innerText ?? ''`);
    check(/\d/.test(level), `live level shown (${level.replace(/\s+/g, ' ')})`);

    const later = plan.segments.find((s) => s.start >= plan.totalSeconds / 2)!;
    const button = `Layer ${later.layer} is starting`;
    check(await evaluate<boolean>(page, hasText(button)), `a second tap is offered at layer ${later.layer}, in the later half of the print`);
    await sleep(Math.max(0, firstLayerAt + 1000 * STRETCH * later.start - Date.now()));
    await tap(page, button);
    await waitFor(page, hasText('Timed twice.'), 'the second tap to register', 5_000);

    await waitFor(page, `document.querySelector('[data-trust]')`, 'the automatic end and the result', (stopAfterSeconds + 120) * 1000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, `${name}-5-result`);
    const trust = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.trust`);
    const figureText = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure`);
    const figure = figureText === '' ? null : Number(figureText);
    const visibleFigure = await evaluate<string>(page, `document.querySelector('.hm-figure__value').innerText`);
    res.shown.push(await evaluate<string>(page, RESULT_TEXT));

    if (expectDifference) {
      check(trust !== 'none', `a figure is shown (trust: ${trust})`);
      check(figure !== null && Math.abs(figure - TRUE_DIFFERENCE_DB) <= TOLERANCE_DB, `figure ${figure} dB within ${TOLERANCE_DB} dB of the true ${TRUE_DIFFERENCE_DB} dB`);
      check(figure !== null && visibleFigure.replace('\u2212', '-').startsWith(figure.toFixed(1)), `visible figure "${visibleFigure}" matches`);
    } else {
      check(figure !== null && Math.abs(figure) <= TOLERANCE_DB, `figure ${figure} dB within ${TOLERANCE_DB} dB of no difference`);
      check(await evaluate<boolean>(page, hasText('No clear difference.')), 'page says "No clear difference"');
      check(await evaluate<boolean>(page, hasText('The phone was moved during the print.')), 'the result says that the phone was moved, and that those blocks are left out');
    }

    await tap(page, 'Copy result');
    await waitFor(page, hasText('Copied.'), 'the copy confirmation', 5_000);
    const copied = await evaluate<string>(page, 'navigator.clipboard.readText()');
    const decoded = decodeResult(copied);
    check(decoded.trust === trust, `copied code reads back with trust "${decoded.trust}"`);
    check(decoded.difference !== null && Math.abs(decoded.difference.db - figure!) < 0.006, `copied code reads back to ${decoded.difference?.db.toFixed(2)} dB`);
    check(copied.includes('Timing: tapped by the owner') && decoded.alignment?.ratio === null, 'copied text and code say the blocks were timed by tap');

    const downloads = join(out, `downloads-${name}`);
    mkdirSync(downloads, { recursive: true });
    await b.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    const download = async (button: string, ending: string): Promise<string> => {
      await tap(page, button);
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        const saved = readdirSync(downloads).find((f) => f.endsWith(ending));
        if (saved) return saved;
      }
      throw new Error(`no ${ending} file was downloaded`);
    };
    await tap(page, 'Save the data');
    const saved = await download('Small file (JSON)', '.json');
    const text = readFileSync(join(downloads, saved), 'utf8');
    const recording = importRecording(text);
    const table = await download('Table for a spreadsheet (CSV)', '.csv');
    check(exportRecording(recordingFromCsv(readFileSync(join(downloads, table), 'utf8'))) === exportRecording(recording), `the table ${table} holds the same recording`);
    check(!/"samples"|"pcm"|"audio"/i.test(text) && recording.levels.length > 1000, `download ${saved} holds ${recording.levels.length} levels and no audio (${Math.round(text.length / 1024)} kB)`);
    // The fallback would measure too, so only this shows that the site's security policy lets the audio-thread tap load.
    check(recording.processor === 'worklet', `captured through the AudioWorklet tap (processor: ${recording.processor})`);
    check(recording.agcActive === false && recording.noiseSuppressionActive === false, 'browser confirmed gain control and noise suppression off');
    check((recording.moves?.length ?? 0) === (expectDifference ? 0 : 1), `the file holds when the phone was moved (${recording.moves?.map((m) => `${m.atSeconds} s`).join(', ') ?? 'no sensor'})`);
    check(recording.gaps.length === 0, `no gaps in the capture (${recording.gaps.map((g) => `${g.seconds.toFixed(1)} s at ${g.atSeconds.toFixed(0)} s`).join(', ') || 'none'})`);

    const input = await page.send('DOM.getDocument', { depth: 0 }).then(({ root }) =>
      page.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' }),
    );
    await page.send('DOM.setFileInputFiles', { nodeId: input.nodeIds[input.nodeIds.length - 1], files: [join(downloads, table)] });
    await waitFor(page, `document.querySelectorAll('[data-trust]').length === 2`, 'the reopened recording', 10_000);
    const reopenedFigure = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure`);
    check(reopenedFigure === figureText, `reopened table gives the same result (${reopenedFigure || 'no figure'})`);
    await scrollTo(page, '.hm-panel');
    await shot(page, `${name}-6-reopened`, false);

    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, `${name}-failed`).catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

async function runSample(chrome: string, wav: string): Promise<Report> {
  const b = await launch(chrome, wav, 'sample');
  const checks: string[] = [];
  const failures: string[] = [];
  try {
    await b.page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(b.page, hasText('Quick test'), 'the meter page without a plan', 20_000);
    await shot(b.page, 'noplan-1-page');
    await tap(b.page, 'See a sample result');
    await waitFor(b.page, `document.querySelector('[data-simulated="yes"]')`, 'the sample result', 10_000);
    await shot(b.page, 'noplan-2-sample-dark');
    await b.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(300);
    await shot(b.page, 'noplan-3-sample-light');
    const text = await evaluate<string>(b.page, `document.querySelector('[data-simulated]').innerText`);
    (text.includes('Simulated recording. Not a printer.') ? checks : failures).push('sample is labelled "Simulated recording. Not a printer."');
    const sampleFigure = await evaluate<string>(b.page, `document.querySelector('[data-simulated]').dataset.figure`);
    (sampleFigure !== '' ? checks : failures).push(`sample shows what a measured result looks like (${sampleFigure || 'no figure'})`);
    const copyButtons = await evaluate<number>(b.page, `[...document.querySelectorAll('[data-simulated] button')].filter((x) => x.textContent.includes('Copy')).length`);
    (copyButtons === 0 ? checks : failures).push('sample offers nothing to copy or download');

    // Two recordings without a plan. Under a minute each, so the honest answer is "cannot tell".
    await tap(b.page, 'Close');
    await b.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await tap(b.page, 'Compare two prints');
    await waitFor(b.page, `document.querySelector('.hm-slots')`, 'the comparison', 5_000);
    for (const slot of ['Normal print', 'Quiet print']) {
      await tap(b.page, 'Record');
      await waitFor(b.page, `document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording`, 15_000);
      await sleep(12_000);
      if (slot === 'Normal print') await shot(b.page, 'noplan-4-compare-recording', false);
      await tap(b.page, 'Stop');
      await waitFor(b.page, `!document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording to stop`, 10_000);
    }
    await tap(b.page, 'Record 20 s');
    await waitFor(b.page, `[...document.querySelectorAll('.hm-slot__filled')].length === 3`, 'the room recording to stop by itself', 40_000);
    await shot(b.page, 'noplan-5-compare-ready', false);
    await tap(b.page, 'Compare');
    await waitFor(b.page, `document.querySelector('[data-trust]')`, 'the comparison', 10_000);
    await scrollTo(b.page, '.hm-panel');
    await shot(b.page, 'noplan-6-compare-result');
    const compared = await evaluate<{ trust: string; text: string }>(
      b.page,
      `({ trust: document.querySelector('[data-trust]').dataset.trust, text: document.querySelector('[data-trust]').innerText })`,
    );
    (compared.trust === 'none' && compared.text.includes('under a minute') ? checks : failures).push(
      `two 12 s recordings compared: "cannot tell", recordings too short (trust: ${compared.trust})`,
    );
    (b.errors.length === 0 ? checks : failures).push(`no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    await shot(b.page, 'noplan-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return { name: 'sample', checks, failures, shown: [] };
}

/** Seconds of sound per stretch: the wait, the listening, and time for the page and the script to act. */
const QUICK_PERIOD = 42;

/** The quick test: the sound changes over every 42 s, and the script taps when it does, as an owner does after sending the command. */
async function runQuick(chrome: string, wav: string): Promise<Report> {
  const b = await launch(chrome, wav, 'quick');
  const { page } = b;
  const res: Report = { name: 'quick', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  try {
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(page, hasText('Quick test'), 'the meter page', 20_000);
    await tap(page, 'Quick test');
    await waitFor(page, hasText('How do you switch the printer?'), 'the quick test', 5_000);
    await shot(page, 'quick-1-place');
    await tap(page, 'Check the microphone');
    await waitFor(page, hasText('The microphone works.'), 'the microphone check', 30_000);
    await tap(page, 'Start the meter');
    await waitFor(page, hasText('It is normal now'), 'the first switch', 15_000);
    await waitFor(page, heardPrinting, 'the printer to be heard', 60_000);
    for (let i = 0; i < QUICK_STRETCHES; i++) {
      const side = i % 2 === 1 ? 'quiet' : 'normal';
      await waitFor(page, hasText(`It is ${side} now`), `switch ${i + 1}`, 60_000);
      // By ear, not by the clock: Chrome plays the file a little slower than the wall clock on a busy computer.
      await waitFor(page, `${shownLevel} ${side === 'quiet' ? '<' : '>'} ${BETWEEN_DB}`, `the ${side} sound`, 60_000);
      if (i === 1) await shot(page, 'quick-2-switch');
      await tap(page, `It is ${side} now`);
      if (i === 2) {
        await sleep(12_000);
        await shot(page, 'quick-3-listening');
      }
    }
    await waitFor(page, `document.querySelector('[data-trust]')`, 'the result', 60_000);
    await shot(page, 'quick-4-result');
    res.shown.push(await evaluate<string>(page, RESULT_TEXT));
    const figure = Number(await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure || 'NaN'`));
    check(Math.abs(figure - TRUE_DIFFERENCE_DB) <= TOLERANCE_DB, `figure ${figure} dB within ${TOLERANCE_DB} dB of the true ${TRUE_DIFFERENCE_DB} dB`);
    check(await evaluate<boolean>(page, `${hasText('Your printer is still in quiet mode.')} && ${hasText('HUSH_OFF')}`), 'reminds the owner to put the printer back to normal');
    await tap(page, 'Copy result');
    await waitFor(page, hasText('Copied.'), 'the copy confirmation', 5_000);
    const copied = await evaluate<string>(page, 'navigator.clipboard.readText()');
    check(copied.includes('(quick test)') && decodeResult(copied).plan?.byHand === true, 'copied text and code say it was a quick test');
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'quick-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

/** What the made-up printer of the speed check adds: 30 dB more for ten times the speed, and a ring at 140 mm/s. */
const SPEED_STILL_RMS = 0.0012;
const speedRms = (step: string): number | undefined => {
  const [kind, value] = step.split('-');
  if (kind === 'speed') return 0.1 * (Number(value) / 500) ** 1.5 * (value === '140' ? 2.5 : 1);
  return kind === 'accel' ? 0.03 * (Number(value) / 10_000) ** 0.4 : SPEED_STILL_RMS;
};

/** The speed check: nobody taps after the start, and the page has to find the pattern and stop by itself. */
async function runSpeeds(chrome: string, wav: string): Promise<Report> {
  const b = await launch(chrome, wav, 'speeds');
  const { page } = b;
  const res: Report = { name: 'speeds', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  const rows = `[...document.querySelectorAll('.hm-bars')[0].querySelectorAll('tbody tr')].map((r) => [parseInt(r.cells[0].innerText), parseInt(r.cells[1].innerText), r.cells[2].innerText])`;
  try {
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(page, hasText('Speed check'), 'the meter page', 20_000);
    await tap(page, 'Speed check');
    await waitFor(page, hasText('First, put this file on the printer.'), 'the speed check', 5_000);
    const downloads = join(out, 'downloads-speeds');
    mkdirSync(downloads, { recursive: true });
    await b.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    const { fileName, gcode, plan } = speedCheckFile();
    await tap(page, `Download ${fileName}`);
    for (let i = 0; i < 40 && !readdirSync(downloads).includes(fileName); i++) await sleep(250);
    check(readFileSync(join(downloads, fileName), 'utf8') === gcode, 'the page hands over the file that was checked on the firmware');
    await tap(page, 'Check the microphone');
    await waitFor(page, `${hasText('Start the meter')}`, 'the microphone check', 30_000);
    await tap(page, 'Start the meter');
    await waitFor(page, hasText('Now start hush-speed-check.gcode on the printer.'), 'the recording to start', 15_000);
    await sleep(3000);
    await shot(page, 'speeds-1-listening', false);
    await waitFor(page, `document.querySelector('[data-speeds]')`, 'the page to find the check and stop', (LEAD_SECONDS + plan.totalSeconds + 60) * 1000);
    await scrollTo(page, '.hm-step--active');
    await shot(page, 'speeds-2-result');
    const shown = await evaluate<[number, number, string][]>(page, rows);
    res.shown.push(shown.map(([speed, db, note]) => `${speed}: ${db} dB${note ? ` (${note})` : ''}`).join(', '));
    check(shown.length === CHECKED_SPEEDS.length, `all ${CHECKED_SPEEDS.length} speeds have a level`);
    const off = shown.map(([speed, db]) => db - 20 * Math.log10(speedRms(`speed-${speed}`)! / SPEED_STILL_RMS));
    check(off.every((db) => Math.abs(db) <= 1), `every level within 1 dB of the true one (furthest off: ${off.reduce((a, x) => Math.max(a, Math.abs(x)), 0).toFixed(1)} dB)`);
    check(shown.filter(([, , note]) => note.includes('Loud')).map(([speed]) => speed).join() === '140', 'the speed that rings is marked, and no other');
    const pick = await evaluate<string>(page, `document.querySelector('[data-speeds]').dataset.pick`);
    check(pick === '230', `the pick is the fastest speed 10 dB below the top (${pick} mm/s)`);
    const link = await evaluate<string>(page, `document.querySelector('.hm-callout a.button').getAttribute('href')`);

    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(page, hasText('Earlier measurements'), 'the list of earlier measurements', 20_000);
    await tap(page, 'Show');
    await waitFor(page, `document.querySelector('[data-speeds]')`, 'the kept speed check', 10_000);
    check(JSON.stringify(await evaluate(page, rows)) === JSON.stringify(shown), 'opened again, it shows the same');
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: link });
    await waitFor(page, hasText('230 mm/s'), 'the quiet page with the limit', 20_000);
    await shot(page, 'speeds-3-limit');
    check(true, `its button opens the page with the limit (${link.split('#')[1]})`);
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'speeds-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

/** What the made-up mat takes off every move, dB, while a fan makes the printer at rest louder. */
const MAT_DB = 5;
const MAT_STILL = 1.4;

/** The second of two checks begins this long after the first has ended: time to change something, and for the page to stop. */
const BETWEEN_SECONDS = 90;

/** Two speed checks in one sitting, a mat put under the printer in between. */
async function runMat(chrome: string, wav: string): Promise<Report> {
  const b = await launch(chrome, wav, 'mat');
  const { page } = b;
  const res: Report = { name: 'mat', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  const { plan } = speedCheckFile();
  // Chrome begins the sound file anew whenever the microphone is opened. A room goes on, so the page gets copies of one microphone that stays open.
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const media = navigator.mediaDevices; if (!media) return; const real = media.getUserMedia.bind(media); let one;
      media.getUserMedia = async (wish) => { one ??= await real(wish); return new MediaStream(one.getAudioTracks().map((track) => track.clone())); }; })()`,
  });
  const listen = async (): Promise<void> => {
    await tap(page, 'Check the microphone');
    await waitFor(page, `${hasText('Start the meter')}`, 'the microphone check', 30_000);
    await tap(page, 'Start the meter');
  };
  try {
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter?do=speeds` });
    await waitFor(page, hasText('First, put this file on the printer.'), 'the speed check', 20_000);
    await listen();
    await waitFor(page, `document.querySelector('[data-speeds]')`, 'the first check', (LEAD_SECONDS + plan.totalSeconds + 60) * 1000);
    await tap(page, 'Change one thing and compare');
    await waitFor(page, hasText('Change that one thing now'), 'the page to ask for the change', 5_000);
    await listen();
    await waitFor(page, `document.querySelector('[data-speed-change]')`, 'the two to be compared', (BETWEEN_SECONDS + plan.totalSeconds + 60) * 1000);
    await scrollTo(page, '[data-speed-change]');
    await shot(page, 'mat-1-result');
    const said = await evaluate<string>(page, `document.querySelector('[data-speed-change]').innerText`);
    const found = Number(/The moves were ([\d.]+) dB quieter in the second check/.exec(said)?.[1] ?? NaN);
    res.shown.push(said.split('\n').filter(Boolean).slice(1, 6).join(' '));
    check(Math.abs(found - MAT_DB) <= 0.5, `the ${MAT_DB} dB of the mat within 0.5 dB (${found} dB)`);
    check(/140 mm\/s in both|in both: 140 mm\/s/.test(said), 'the speed that rings is named, in both');
    const stillDb = 20 * Math.log10(MAT_STILL);
    check(new RegExp(`at rest it was (${(stillDb - 0.2).toFixed(1)}|${(stillDb - 0.1).toFixed(1)}|${stillDb.toFixed(1)}|${(stillDb + 0.1).toFixed(1)}) dB louder`).test(said), 'the fan that ran only in the second is named, and does not count');

    // The same from the two that were kept, with what the owner says about them.
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(page, hasText('Earlier measurements'), 'the list of earlier measurements', 20_000);
    for (const i of [0, 1]) await evaluate(page, `document.querySelectorAll('.hm-earlier input')[${i}].click()`);
    await tap(page, 'Compare these two');
    await waitFor(page, `document.querySelector('[data-speed-change]')`, 'the kept two', 10_000);
    check((await evaluate<string>(page, `document.querySelector('[data-speed-change]').innerText`)).includes(`${found.toFixed(1)} dB quieter in the second check`), 'chosen from the list later, they say the same');
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'mat-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

// ── Main ──────────────────────────────────────────────────────────────────

/** Seconds of quiet between two five-second bursts in the night's sound file. */
const NIGHT_QUIET = 40;
const NIGHT_BURST = 5;

/** A night in four minutes: the page is dropped in the middle, opened again, and the log goes on. */
async function runNight(chrome: string, wav: string, url: string): Promise<Report> {
  const b = await launch(chrome, wav, 'night');
  const { page } = b;
  const res: Report = { name: 'night', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  const listen = async (): Promise<void> => {
    await tap(page, 'Check the microphone');
    await waitFor(page, hasText('Start the meter'), 'the microphone check', 30_000);
    await tap(page, 'Start the meter');
    await waitFor(page, hasText('Make the screen black'), 'the log to start', 15_000);
  };
  try {
    await page.send('Page.navigate', { url });
    await waitFor(page, hasText('By your bed,'), 'the night log', 20_000);
    await shot(page, 'night-1-place');
    await listen();
    await tap(page, 'The first layer is starting');
    await shot(page, 'night-2-listening');
    await tap(page, 'Make the screen black');
    await waitFor(page, `document.querySelector('.hm-bedside')`, 'the black screen', 5_000);
    await shot(page, 'night-3-black', false);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 180, y: 400, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 180, y: 400, button: 'left', clickCount: 1 });
    await waitFor(page, `!document.querySelector('.hm-bedside')`, 'the page to come back', 5_000);
    await waitFor(page, `document.querySelector('.hm-facts--live')?.innerText.includes(' ago')`, 'the first minute to be saved', 90_000);

    // Gone without a goodbye, as when the system takes the memory back.
    await page.send('Page.navigate', { url: 'about:blank' });
    await sleep(5000);
    await page.send('Page.navigate', { url: url.split('?')[0]! });
    await waitFor(page, hasText('A night log was not finished.'), 'the unfinished log to be offered', 20_000);
    await shot(page, 'night-4-unfinished');
    check(true, 'a dropped page offers the unfinished log again');
    await tap(page, 'Go on with it');
    await waitFor(page, hasText('Going on with the log'), 'the log to be taken up', 10_000);
    await listen();
    await sleep(2.6 * 1000 * (NIGHT_QUIET + NIGHT_BURST));
    await tap(page, 'Stop and show the night');
    await waitFor(page, `document.querySelector('[data-night]')`, 'the night', 20_000);
    await shot(page, 'night-5-result');
    const text = await evaluate<string>(page, `document.querySelector('[data-night]').innerText`);
    res.shown.push(text.replace(/\s+/g, ' ').slice(0, 900));
    check(/Loudest at \d\d:\d\d: (1[5-9]|2\d) dB above/.test(text), 'the headline names the loudest moment, some 18 dB above the quiet');
    check(/The print: Night, around layer/.test(text), 'a moment is placed in the print by the tap made before the page was dropped');
    check(/\d+ s missing|1 min missing/.test(text), 'the time without the page shows as missing');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(300);
    await shot(page, 'night-6-result-light');
    await page.send('Page.navigate', { url: 'about:blank' });
    await sleep(1000);
    await page.send('Page.navigate', { url: url.split('?')[0]! });
    await waitFor(page, hasText('Quick test'), 'the meter page', 20_000);
    await sleep(1000);
    check(!(await evaluate<boolean>(page, hasText('was not finished'))), 'a finished log is not offered as unfinished');
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'night-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

/** What the meter keeps from before. The recordings are made up here and put where the page keeps its own, so this needs no sound and takes seconds. */
async function runEarlier(chrome: string): Promise<Report> {
  const b = await launch(chrome, 'none.wav', 'earlier');
  const { page } = b;
  const res: Report = { name: 'earlier', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  const reopen = async (): Promise<void> => {
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter` });
    await waitFor(page, hasText('Other things you can do'), 'the meter page', 20_000);
    await sleep(500);
  };
  const plan = makeTestPlan({ blocks: 14, seed: 5 });
  const kept = (id: string, day: number, level: string, cutDb: number, cover: string) => {
    const own = { ...plan, segments: plan.segments.map((s) => (s.quiet ? { ...s, level } : s)) };
    const made = syntheticRecording({ plan: own, offsetSeconds: 20, stretch: 1, normalDb: -30, quietDb: -30 - cutDb, noiseDb: 0.8, blockSigmaDb: 0.4, seed: day });
    const startedAt = new Date(2026, 11, day, 21, 40).toISOString();
    const recording = { ...made, startedAt, processor: 'worklet', agcActive: false, noiseSuppressionActive: false, plan: own, sync: [{ planSeconds: 0, recordingSeconds: 20 }] };
    const conditions = { placement: 'on the shelf, 1 m', cover, firmware: '2.2.0', compensation: '', phone: '', notes: '' };
    return { measurement: { id, kind: 'ab', startedAt: Date.parse(startedAt), headline: `made up, ${level}`, conditions, roomDb: null }, files: { id, files: [exportRecording(recording)] } };
  };
  try {
    await reopen();
    check(!(await evaluate<boolean>(page, hasText('Earlier measurements'))), 'nothing kept, nothing listed');
    await evaluate(
      page,
      `new Promise((ok, fail) => {
        const open = indexedDB.open('hush-meter');
        open.onsuccess = () => {
          const tx = open.result.transaction(['measurements', 'files'], 'readwrite');
          for (const { measurement, files } of ${JSON.stringify([kept('a', 18, 'night', 4, 'off'), kept('b', 19, 'silent', 7, 'off')])}) {
            tx.objectStore('measurements').put(measurement);
            tx.objectStore('files').put(files);
          }
          tx.oncomplete = () => { open.result.close(); ok(); };
          tx.onerror = () => fail(tx.error);
        };
      })`,
    );
    await reopen();
    await scrollTo(page, '.hm-earlier');
    await shot(page, 'earlier-1-list');
    const picks = `document.querySelectorAll('.hm-earlier input')`;
    await evaluate(page, `${picks}[0].click(), ${picks}[1].click()`);
    await tap(page, 'Compare these two');
    await waitFor(page, `document.querySelector('[data-compared]')`, 'the comparison', 10_000);
    await shot(page, 'earlier-2-compared');
    const compared = await evaluate<string>(page, `document.querySelector('[data-compared]').innerText`);
    res.shown.push(compared.split('\n')[0]!);
    const more = Number(/took away ([\d.]+) dB more in the second/.exec(compared)?.[1]);
    check(Math.abs(more - 3) <= 0.5, `Silent took away ${more} dB more than Night, 3 dB in truth, the earlier one named first`);
    await tap(page, 'Close');

    await tap(page, 'Show');
    await waitFor(page, `document.querySelector('[data-trust]')`, 'the earlier result', 10_000);
    check(await evaluate<boolean>(page, `document.querySelector('.hm-conditions input[placeholder^="1 m"]').value === 'on the shelf, 1 m'`), 'an earlier result comes with what was said about it');
    await evaluate(page, `document.querySelector('.hm-conditions input[placeholder^="Benchy"]').focus()`);
    await page.send('Input.insertText', { text: 'Benchy, window open' });
    await tap(page, 'Make a picture to share');
    await waitFor(page, `document.querySelector('[data-picture=ready]')`, 'the picture', 10_000);
    await sleep(500);
    await shot(page, 'earlier-3-shown');
    const png = await evaluate<string>(page, `document.querySelector('[data-picture]').toDataURL('image/png').split(',')[1]`);
    writeFileSync(join(shots, 'earlier-4-picture.png'), Buffer.from(png, 'base64'));
    check(await evaluate<boolean>(page, `document.querySelector('[data-picture]').width === 1080`), 'the result is drawn as a picture');

    await reopen();
    check(await evaluate<boolean>(page, hasText('Notes: Benchy, window open')), 'what was typed about it is kept');
    await tap(page, 'Delete');
    await tap(page, 'Keep it');
    await tap(page, 'Delete');
    await tap(page, 'Delete for good');
    await waitFor(page, `document.querySelectorAll('.hm-earlier > li').length === 1`, 'the measurement to go', 5_000);
    await reopen();
    const left = await evaluate<string>(page, `document.querySelector('.hm-earlier').innerText`);
    check(left.includes('made up, night') && !left.includes('Silent'), 'a deleted measurement stays deleted, and the other one stays');
    const files = await evaluate<number>(page, `new Promise((ok) => { const open = indexedDB.open('hush-meter'); open.onsuccess = () => { const all = open.result.transaction('files').objectStore('files').count(); all.onsuccess = () => { open.result.close(); ok(all.result); }; }; })`);
    check(files === 1, 'its recording is gone from the disk too');
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'earlier-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

/** The speaker test: the phone hears its own speaker, first as it is, then through gain control that the browser does not admit to. */
async function runPhone(chrome: string): Promise<Report> {
  const b = await launch(chrome, 'none.wav', 'phone');
  const { page } = b;
  const res: Report = { name: 'phone', checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  const answer = `document.querySelector('.hm-speaker .notice')?.innerText ?? ''`;
  const heardDb = (text: string): number => Number(/a step of 12 dB as ([\d.]+) dB/.exec(text)?.[1]);
  const open = async (address: string): Promise<void> => {
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/meter${address}` });
  };
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HEARS_ITSELF });
    await open('');
    await waitFor(page, hasText('Does this phone hear right?'), 'the speaker test', 20_000);
    await scrollTo(page, '.hm-speaker');
    await shot(page, 'phone-1-offered');
    await tap(page, 'Play the test noise');
    await sleep(6000);
    await shot(page, 'phone-2-playing', false);
    await waitFor(page, answer, 'the answer', 60_000);
    const first = await evaluate<string>(page, answer);
    res.shown.push(first.replace(/\s+/g, ' '));
    check(first.includes('hears differences as they are') && Math.abs(heardDb(first) - 12) < 0.5, `a phone that changes nothing hears 12 dB as ${heardDb(first)} dB`);
    await shot(page, 'phone-3-true');

    await open('?do=quick');
    await waitFor(page, hasText('How do you switch the printer?'), 'the quick test', 20_000);
    await tap(page, 'Check the microphone');
    await waitFor(page, hasText('The microphone works.'), 'the microphone check', 30_000);
    check(!(await evaluate<boolean>(page, hasText('does not say whether'))), 'the answer is kept, and settles what the browser does not say');

    await evaluate(page, `localStorage.setItem('phone-squeezes', '1')`);
    await open('?do=quick');
    await waitFor(page, hasText('How do you switch the printer?'), 'the quick test', 20_000);
    await tap(page, 'Check the microphone');
    await waitFor(page, hasText('The microphone works.'), 'the microphone check', 30_000);
    await tap(page, 'Play it again');
    await waitFor(page, hasText('Playing and listening.'), 'the noise', 10_000);
    check(!(await evaluate<boolean>(page, `[...document.querySelectorAll('button')].some((x) => x.textContent.includes('Start the meter'))`)), 'nothing else can be started while the noise plays');
    await waitFor(page, hasText('Play it again'), 'the second answer', 60_000);
    const second = await evaluate<string>(page, `document.querySelector('.hm-step--active .notice--error')?.innerText ?? ''`);
    res.shown.push(second.replace(/\s+/g, ' '));
    // Squeezed 4:1, a step of 12 dB can shrink to 3 dB and no further.
    check(second.includes('changes loud and quiet') && heardDb(second) >= 3 && heardDb(second) < 10, `hidden gain control is found: 12 dB heard as ${heardDb(second)} dB`);
    check(await evaluate<boolean>(page, `${hasText('cannot measure like this yet')} && ${hasText('Record anyway')}`), 'the meter does not offer to measure as if nothing were wrong');
    await scrollTo(page, '.hm-step--active');
    await shot(page, 'phone-4-squeezed');

    await open('?do=compare');
    await waitFor(page, `document.querySelector('.hm-slots')`, 'the comparison', 20_000);
    for (const slot of ['Normal print', 'Quiet print']) {
      await tap(page, 'Record');
      await waitFor(page, `document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording`, 15_000);
      await sleep(4000);
      await tap(page, 'Stop');
      await waitFor(page, `!document.querySelector('.hm-slot .hm-live')`, `the ${slot} recording to stop`, 10_000);
    }
    await tap(page, 'Compare');
    await waitFor(page, `document.querySelector('[data-trust]')`, 'the comparison', 10_000);
    check(await evaluate<boolean>(page, hasText(`12 dB step heard as ${heardDb(second).toFixed(1)} dB`)), 'a recording from this phone carries the answer');
    check(b.errors.length === 0, `no errors in the page console${b.errors.length ? `: ${b.errors.join(' / ')}` : ''}`);
  } catch (error) {
    res.failures.push(error instanceof Error ? error.message : String(error));
    await shot(page, 'phone-failed').catch(() => undefined);
  } finally {
    await closeBrowser(b);
  }
  return res;
}

/** On Windows a helper of the Chrome that has just quit can hold on to its profile for some seconds. */
async function remove(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (attempt === 30) throw error;
      await sleep(1000);
    }
  }
}

async function main(): Promise<number> {
  const chrome = findChrome();
  const dist = join(out, 'dist');
  console.log(`Building the web app into ${dist}`);
  const build = spawnSync('pnpm', ['--filter', '@u1-hush/web', 'exec', 'vite', 'build', '--outDir', dist, '--emptyOutDir'], { cwd: repo, stdio: 'inherit', shell: true });
  if (build.status !== 0) throw new Error('build failed');

  const plan = makeTestPlan({ blocks: 12, minSeconds: 8, maxSeconds: 22, seed: 5 });
  plan.segments.forEach((s, i) => (s.layer = 1 + 4 * i));
  if (planAmbiguity(plan).regular) throw new Error('test plan is too regular');
  const stopAfter = Math.ceil(plan.totalSeconds * 1.15 + 60);
  // Long enough that the file is still playing when the page stops by itself.
  const tailSeconds = 30 + stopAfter - STRETCH * plan.totalSeconds;
  const quietRms = 0.1 * Math.pow(10, TRUE_DIFFERENCE_DB / 20);
  const url = `http://127.0.0.1:${PORT}/#/meter?plan=${encodeURIComponent(encodePlan(plan))}`;
  const byHand: PlanTimeline = {
    totalSeconds: QUICK_STRETCHES * QUICK_PERIOD,
    segments: Array.from({ length: QUICK_STRETCHES }, (_, i) => ({ quiet: i % 2 === 1, level: i % 2 === 1 ? 'night' : 'normal', start: i * QUICK_PERIOD, end: (i + 1) * QUICK_PERIOD })),
  };

  const sound = (name: string, sounds: PlanTimeline, rms: number, tail: number, stretch = STRETCH): string => {
    const path = join(out, `${name}.wav`);
    writeWav(path, sounds, { quietRms: rms, leadSeconds: LEAD_SECONDS, stretch, tailSeconds: tail });
    return path;
  };
  const cases: Record<string, () => Promise<Report>> = {
    difference: () => runCase(chrome, 'difference', sound('difference', plan, quietRms, tailSeconds), url, plan, stopAfter, true),
    none: () => runCase(chrome, 'none', sound('none', plan, 0.1, tailSeconds), url, plan, stopAfter, false),
    quick: () => runQuick(chrome, sound('quick', byHand, quietRms, 60, 1)),
    sample: () => runSample(chrome, sound('sample', plan, 0.1, tailSeconds)),
    earlier: () => runEarlier(chrome),
    phone: () => runPhone(chrome),
  };
  const nights = 8;
  const bursts: PlanTimeline = {
    totalSeconds: nights * (NIGHT_QUIET + NIGHT_BURST),
    segments: Array.from({ length: nights }, (_, i) => i * (NIGHT_QUIET + NIGHT_BURST)).flatMap((at) => [
      { quiet: true, level: 'quiet', start: at, end: at + NIGHT_QUIET },
      { quiet: false, level: 'normal', start: at + NIGHT_QUIET, end: at + NIGHT_QUIET + NIGHT_BURST },
    ]),
  };
  const printed: PlanTimeline = {
    totalSeconds: 3660,
    firstLayerSeconds: 60,
    segments: [{ quiet: true, level: 'night', start: 60, end: 3660, layer: 1 }],
    progress: planProgress(Array.from({ length: 180 }, (_, i) => 60 + 20 * i), 3660),
  };
  cases.night = () => runNight(chrome, sound('night', bursts, 0.0125, 60, 1), `http://127.0.0.1:${PORT}/#/meter?do=night&plan=${encodeURIComponent(encodePlan(printed))}`);
  cases.speeds = () => {
    const path = join(out, 'speeds.wav');
    writeWav(path, speedCheckFile().plan, { quietRms: SPEED_STILL_RMS, rmsOf: speedRms, leadSeconds: LEAD_SECONDS, stretch: 1, tailSeconds: 60 });
    return runSpeeds(chrome, path);
  };
  cases.mat = () => {
    const { plan: bare } = speedCheckFile();
    const second = bare.totalSeconds + BETWEEN_SECONDS;
    const both: PlanTimeline = {
      totalSeconds: second + bare.totalSeconds,
      segments: [...bare.segments, { quiet: true, level: 'still', start: bare.totalSeconds, end: second }, ...bare.segments.map((s) => ({ ...s, level: `mat ${s.level}`, start: s.start + second, end: s.end + second }))],
    };
    const rmsOf = (step: string): number | undefined => {
      if (!step.startsWith('mat ')) return speedRms(step);
      const alone = speedRms(step.slice(4))!;
      return alone === SPEED_STILL_RMS ? MAT_STILL * SPEED_STILL_RMS : Math.hypot(Math.sqrt(alone ** 2 - SPEED_STILL_RMS ** 2) * 10 ** (-MAT_DB / 20), MAT_STILL * SPEED_STILL_RMS);
    };
    const path = join(out, 'mat.wav');
    writeWav(path, both, { quietRms: MAT_STILL * SPEED_STILL_RMS, rmsOf, leadSeconds: LEAD_SECONDS, stretch: 1, tailSeconds: 60 });
    return runMat(chrome, path);
  };
  const only = arg('--only')?.split(',') ?? Object.keys(cases);
  const server = await serve(dist);
  try {
    const reports = await Promise.all(only.map((name) => cases[name]!()));
    let failed = 0;
    for (const r of reports) {
      console.log(`\n${r.name}:`);
      for (const line of r.shown) console.log(`  ${line}`);
      for (const c of r.checks) console.log(`  ok    ${c}`);
      for (const f of r.failures) console.log(`  FAIL  ${f}`);
      failed += r.failures.length;
    }
    console.log(`\nScreenshots: ${shots}`);
    console.log(failed === 0 ? 'All checks passed.' : `${failed} check(s) failed.`);
    return failed === 0 ? 0 : 1;
  } finally {
    server.close();
    await sleep(1000);
    for (const entry of readdirSync(out)) if (entry !== 'shots') await remove(join(out, entry));
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
