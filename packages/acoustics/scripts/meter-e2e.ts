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
 *
 * `--only quick,sample` runs some of the cases: difference, none, quick, sample.
 * Screenshots of every step stay in <folder>/shots. Everything else is deleted.
 * Exit code 0 only if every check passed.
 *
 * What it cannot show: how a real phone's browser treats the microphone, how a real
 * printer sounds, or what happens when a phone locks its screen. The plan here has
 * blocks of 8 to 22 s so a run takes minutes; the page analyses such a plan with guards
 * scaled to its blocks (`abOptionsForPlan`), where a real plan of 90 s blocks gets the defaults.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { decodeResult, encodePlan, importRecording, makeTestPlan, planAmbiguity, QUICK_STRETCHES, type PlanTimeline } from '../src/index.js';
import { arg, closeBrowser, evaluate, findChrome, hasText, launch, out, PORT, repo, scrollTo, serve, shot, shots, sleep, tap, waitFor, writeWav, type Report } from './meter-browser.js';

const TRUE_DIFFERENCE_DB = -5;
const TOLERANCE_DB = 0.5;
/** Idle noise before the first block. The stream opens at the check, so part of it passes before recording starts. */
const LEAD_SECONDS = 25;
const STRETCH = 1.03;

// ── One case ──────────────────────────────────────────────────────────────

const heardPrinting = `parseFloat((document.querySelector('.hm-level__value')?.innerText ?? '-99').replace('\u2212', '-')) > -35`;

const RESULT_TEXT = `[...document.querySelectorAll('.hm-figure, .hm-facts > div')].map((d) => d.innerText.replace(/\\n/g, ': ')).join(' | ')`;

async function runCase(chrome: string, name: string, wav: string, url: string, plan: PlanTimeline, stopAfterSeconds: number, expectDifference: boolean): Promise<Report> {
  const b = await launch(chrome, wav, name);
  const { page } = b;
  const res: Report = { name, checks: [], failures: [], shown: [] };
  const check = (ok: boolean, text: string) => (ok ? res.checks : res.failures).push(text);
  try {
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
    await tap(page, 'Download data');
    let saved: string | undefined;
    for (let i = 0; i < 40 && !saved; i++) {
      await sleep(250);
      saved = readdirSync(downloads).find((f) => f.endsWith('.json'));
    }
    if (!saved) throw new Error('no file was downloaded');
    const text = readFileSync(join(downloads, saved), 'utf8');
    const recording = importRecording(text);
    check(!/"samples"|"pcm"|"audio"/i.test(text) && recording.levels.length > 1000, `download ${saved} holds ${recording.levels.length} levels and no audio (${Math.round(text.length / 1024)} kB)`);
    // The fallback would measure too, so only this shows that the site's security policy lets the audio-thread tap load.
    check(recording.processor === 'worklet', `captured through the AudioWorklet tap (processor: ${recording.processor})`);
    check(recording.agcActive === false && recording.noiseSuppressionActive === false, 'browser confirmed gain control and noise suppression off');
    check(recording.gaps.length === 0, `no gaps in the capture (${recording.gaps.map((g) => `${g.seconds.toFixed(1)} s at ${g.atSeconds.toFixed(0)} s`).join(', ') || 'none'})`);

    const input = await page.send('DOM.getDocument', { depth: 0 }).then(({ root }) =>
      page.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' }),
    );
    await page.send('DOM.setFileInputFiles', { nodeId: input.nodeIds[input.nodeIds.length - 1], files: [join(downloads, saved)] });
    await waitFor(page, `document.querySelectorAll('[data-trust]').length === 2`, 'the reopened recording', 10_000);
    const reopenedFigure = await evaluate<string>(page, `document.querySelector('[data-trust]').dataset.figure`);
    check(reopenedFigure === figureText, `reopened file gives the same result (${reopenedFigure || 'no figure'})`);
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
    const printing = Date.now();
    for (let i = 0; i < QUICK_STRETCHES; i++) {
      const side = i % 2 === 1 ? 'quiet' : 'normal';
      await sleep(Math.max(0, printing + i * QUICK_PERIOD * 1000 + 500 - Date.now()));
      await waitFor(page, hasText(`It is ${side} now`), `switch ${i + 1}`, 3_000);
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

// ── Main ──────────────────────────────────────────────────────────────────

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
    for (const entry of readdirSync(out)) if (entry !== 'shots') rmSync(join(out, entry), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
