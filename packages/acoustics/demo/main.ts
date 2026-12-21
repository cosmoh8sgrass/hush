/**
 * Demo page for @u1-hush/acoustics. Plain DOM, no framework: it exists to
 * exercise the package in a real browser and to show how little glue a host
 * page needs.
 *
 * Add `?auto=1&source=synthetic&plan=quick` to the address to run the whole
 * flow without clicks; what happened is then readable from `window.__hush`.
 * That is how the smoke test in the README drives it. `processor=script`
 * forces the ScriptProcessor fallback so that path can be exercised too.
 */

import {
  MeterSession,
  THIRD_OCTAVE_CENTRES_HZ,
  acquireCheck,
  analyzeAB,
  decodePlan,
  encodePlan,
  exportRecording,
  importRecording,
  leq,
  makeTestPlan,
  percentileLevels,
  planAmbiguity,
  planBlocks,
  summarise,
  toAnalysisSeries,
  type ABOptions,
  type ABResult,
  type PlanTimeline,
  type Recording,
  type Summary,
} from '../src/index.js';

const params = new URLSearchParams(location.search);
const forceScriptProcessor = params.get('processor') === 'script';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What the automated run leaves behind for whoever drives the page. */
const report: Record<string, unknown> = { events: { level: 0, spectrum: 0, elapsed: 0, clipping: 0, gap: 0 }, warnings: [] };
(window as unknown as { __hush: unknown }).__hush = report;

let plan: PlanTimeline | null = null;
let session: MeterSession | null = null;
let signal: TestSignal | null = null;
let lastRecording: Recording | null = null;
const history: number[] = [];
const HISTORY_FRAMES = 960;

// ── Built-in plans ──────────────────────────────────────────────────────────

const testPlan = () => makeTestPlan({ blocks: 16, seed: 1 });
/** Far too short to measure a printer with; long enough to watch the whole pipeline work. */
const quickPlan = () => makeTestPlan({ blocks: 10, minSeconds: 8, maxSeconds: 22, seed: 6 });

/**
 * The defaults (8 s guard, 20 s minimum block) suit real plans with blocks of
 * minutes. A plan with shorter blocks gets proportionally shorter ones so the
 * quick demo plan can be analysed at all.
 */
function optionsFor(p: PlanTimeline): ABOptions {
  const shortest = Math.min(...planBlocks(p).map((b) => b.end - b.start));
  if (!(shortest < 60)) return {};
  return { guardSeconds: Math.max(1, Math.min(8, shortest / 6)), minBlockSeconds: Math.max(3, Math.min(20, shortest / 2)) };
}

function usePlan(next: PlanTimeline | null): void {
  plan = next;
  const out = $('plan-out');
  if (!next) {
    out.textContent = 'No plan: the page will only show levels.';
    return;
  }
  const blocks = planBlocks(next);
  const ambiguity = planAmbiguity(next);
  const minutes = (next.totalSeconds / 60).toFixed(1);
  out.textContent =
    `${blocks.length} blocks over ${minutes} min, ${blocks.filter((b) => b.quiet).length} of them quiet.` +
    (ambiguity.regular
      ? ' The blocks are nearly evenly spaced, so the analysis may be unable to confirm which blocks were the quiet ones.'
      : ' Block lengths are uneven enough to tell the block order from the sound.');
  $<HTMLTextAreaElement>('plan-text').value = encodePlan(next);
}

// ── Test signal: a Web Audio graph standing in for the microphone ───────────

interface TestSignal {
  context: AudioContext;
  stream: MediaStream;
  /** Seconds from now until the simulated print is over. */
  printSeconds: number;
}

const SIGNAL_LEAD_SECONDS = 4;
const SIGNAL_STRETCH = 1.03;
const GAIN_NORMAL = 0.2;
/** 6.02 dB under normal: the step the analysis should report. */
const GAIN_QUIET = GAIN_NORMAL / 2;
const GAIN_IDLE = GAIN_NORMAL / 50;

function startTestSignal(p: PlanTimeline | null): TestSignal {
  const context = new AudioContext();
  const buffer = context.createBuffer(1, 4 * context.sampleRate, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = context.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const colour = context.createBiquadFilter();
  colour.type = 'lowpass';
  colour.frequency.value = 3000;
  const whine = context.createOscillator();
  whine.frequency.value = 1180;
  const whineLevel = context.createGain();
  whineLevel.gain.value = 0.4;
  // Noise and whine share one gain, so a block switch moves everything by exactly the same amount.
  const level = context.createGain();
  const out = context.createMediaStreamDestination();
  noise.connect(colour).connect(level);
  whine.connect(whineLevel).connect(level);
  level.connect(out);

  const now = context.currentTime;
  let printSeconds = 0;
  if (p) {
    const t0 = now + SIGNAL_LEAD_SECONDS;
    level.gain.setValueAtTime(GAIN_IDLE, now);
    for (const b of planBlocks(p)) level.gain.setValueAtTime(b.quiet ? GAIN_QUIET : GAIN_NORMAL, t0 + SIGNAL_STRETCH * b.start);
    printSeconds = SIGNAL_LEAD_SECONDS + SIGNAL_STRETCH * p.totalSeconds;
    level.gain.setValueAtTime(GAIN_IDLE, now + printSeconds);
  } else {
    level.gain.setValueAtTime(GAIN_NORMAL, now);
  }
  noise.start();
  whine.start();
  return { context, stream: out.stream, printSeconds };
}

const sourceKind = (): 'mic' | 'synthetic' =>
  (document.querySelector<HTMLInputElement>('input[name="source"]:checked')?.value ?? 'mic') === 'synthetic' ? 'synthetic' : 'mic';

// ── Self-test ───────────────────────────────────────────────────────────────

async function runCheck(seconds = 5): Promise<void> {
  const out = $('check-out');
  const button = $<HTMLButtonElement>('check');
  button.disabled = true;
  out.textContent = 'Listening…';
  const bench = sourceKind() === 'synthetic' ? startTestSignal(null) : null;
  try {
    const result = await acquireCheck({
      seconds,
      stream: bench?.stream,
      audioContext: bench?.context,
      forceScriptProcessor,
      onLevel: (db) => {
        out.textContent = `Listening… ${db.toFixed(1)} dBFS(A)`;
      },
    });
    report.check = result;
    out.replaceChildren();
    const verdict = document.createElement('p');
    verdict.textContent = result.verdict;
    verdict.style.color = result.usable ? css('--text') : css('--bad');
    out.append(verdict);
    const detail = document.createElement('p');
    const g = result.granted;
    const say = (v: boolean | undefined) => (v === undefined ? 'not reported' : v ? 'on' : 'off');
    detail.textContent =
      `Browser reports: gain control ${say(g.autoGainControl)}, noise suppression ${say(g.noiseSuppression)}, echo cancellation ${say(g.echoCancellation)}. ` +
      `Capture through ${result.processor}, ${result.sampleRate} Hz. Quietest tenth of the test: ${result.floorDb.toFixed(1)} dBFS(A). Peak ${(20 * Math.log10(Math.max(result.peak, 1e-9))).toFixed(1)} dBFS.`;
    out.append(detail);
    // A Web Audio graph has no gain control to report; the warnings about it would only mislead.
    for (const warning of bench ? ['Built-in test signal: no microphone is involved, so what the browser says about microphone processing does not apply.'] : result.warnings) {
      const p = document.createElement('p');
      p.className = bench ? 'muted' : 'warn';
      p.textContent = warning;
      out.append(p);
    }
  } catch (error) {
    report.checkError = String(error);
    out.textContent = `The microphone could not be opened: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (bench) await bench.context.close().catch(() => undefined);
    button.disabled = false;
  }
}

// ── Live display ────────────────────────────────────────────────────────────

function fit(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(200, Math.round(canvas.clientWidth * ratio));
  const height = Math.round((Number(canvas.getAttribute('height')) || 150) * ratio * (canvas.dataset.scaled ? 1 / Number(canvas.dataset.scaled) : 1));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  canvas.dataset.scaled = String(ratio);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = `${11 * ratio}px system-ui, sans-serif`;
  return ctx;
}

/** A line of levels with a dB axis; returns the mapping so callers can add to the picture. */
function drawLevels(canvas: HTMLCanvasElement, values: ArrayLike<number>, secondsPerValue: number, shade?: { from: number; to: number }[]) {
  const ctx = fit(canvas);
  const w = canvas.width;
  const h = canvas.height;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v === v) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!(hi > -Infinity)) return;
  lo = Math.floor((lo - 1) / 5) * 5;
  hi = Math.ceil((hi + 1) / 5) * 5;
  const pad = 34 * (window.devicePixelRatio || 1);
  const x = (i: number) => pad + ((w - pad) * i) / Math.max(1, values.length - 1);
  const y = (db: number) => h - 4 - ((h - 8) * (db - lo)) / (hi - lo);
  if (shade) {
    ctx.fillStyle = css('--quiet');
    for (const s of shade) {
      const a = Math.max(0, s.from / secondsPerValue);
      const b = Math.min(values.length - 1, s.to / secondsPerValue);
      if (b > a) ctx.fillRect(x(a), 0, x(b) - x(a), h);
    }
  }
  ctx.strokeStyle = css('--line');
  ctx.fillStyle = css('--muted');
  ctx.lineWidth = 1;
  for (let db = lo; db <= hi; db += Math.max(5, Math.round((hi - lo) / 4 / 5) * 5)) {
    ctx.beginPath();
    ctx.moveTo(pad, y(db));
    ctx.lineTo(w, y(db));
    ctx.stroke();
    ctx.fillText(String(db), 2, y(db) + 4);
  }
  ctx.strokeStyle = css('--accent');
  ctx.lineWidth = 1.5 * (window.devicePixelRatio || 1);
  ctx.beginPath();
  let pen = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v !== v) {
      pen = false;
      continue;
    }
    if (pen) ctx.lineTo(x(i), y(v));
    else ctx.moveTo(x(i), y(v));
    pen = true;
  }
  ctx.stroke();
}

function drawSpectrum(bandsDb: Float32Array): void {
  const canvas = $<HTMLCanvasElement>('spectrum');
  const ctx = fit(canvas);
  const w = canvas.width;
  const h = canvas.height;
  const ratio = window.devicePixelRatio || 1;
  let top = -Infinity;
  for (const v of bandsDb) if (v === v && v > top) top = v;
  if (!(top > -Infinity)) return;
  top = Math.ceil((top + 3) / 10) * 10;
  const range = 70;
  const labelHeight = 14 * ratio;
  const slot = w / bandsDb.length;
  ctx.fillStyle = css('--accent');
  for (let i = 0; i < bandsDb.length; i++) {
    const v = bandsDb[i]!;
    if (v !== v) continue;
    const height = Math.max(0, Math.min(1, (v - (top - range)) / range)) * (h - labelHeight - 4);
    ctx.fillRect(i * slot + 2, h - labelHeight - height, slot - 4, height);
  }
  ctx.fillStyle = css('--muted');
  for (let i = 0; i < bandsDb.length; i++) {
    const hz = THIRD_OCTAVE_CENTRES_HZ[i]!;
    if ([63, 125, 250, 500, 1000, 2000, 4000, 8000].includes(hz)) ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), i * slot + 2, h - 3);
  }
  ctx.fillText(`top of scale ${top} dBFS, ${range} dB shown`, 4, 12 * ratio);
}

function addWarning(message: string): void {
  (report.warnings as string[]).push(message);
  const item = document.createElement('li');
  item.textContent = message;
  $('warnings').append(item);
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// ── Recording ───────────────────────────────────────────────────────────────

async function startRecording(): Promise<void> {
  if (session) return;
  $('warnings').replaceChildren();
  history.length = 0;
  const synthetic = sourceKind() === 'synthetic';
  signal = synthetic ? startTestSignal(plan) : null;
  const meter = new MeterSession({
    stream: signal?.stream,
    audioContext: signal?.context,
    plan: plan ?? undefined,
    forceScriptProcessor,
    note: synthetic ? 'demo page, built-in test signal' : 'demo page',
  });
  session = meter;
  const events = report.events as Record<string, number>;
  let clipUntil = 0;
  meter.on('level', (frame) => {
    events.level!++;
    history.push(frame.db);
    if (history.length > HISTORY_FRAMES) history.shift();
    if (history.length % 2 === 0) {
      $('level').firstChild!.textContent = `${frame.db === frame.db ? frame.db.toFixed(1) : '–'} `;
      drawLevels($<HTMLCanvasElement>('history'), history, 0.125);
      $('clip').classList.toggle('on', performance.now() < clipUntil);
    }
  });
  meter.on('spectrum', (frame) => {
    events.spectrum!++;
    drawSpectrum(frame.bandsDb);
    $('tone').textContent = frame.tone
      ? `Third-octave spectrum of the last second. A tone near ${Math.round(frame.tone.frequencyHz)} Hz stands ${frame.tone.prominenceDb.toFixed(0)} dB above its neighbours.`
      : 'Third-octave spectrum of the last second, 50 Hz to 10 kHz, unweighted. No tone stands out.';
  });
  meter.on('elapsed', ({ seconds }) => {
    events.elapsed!++;
    $('elapsed').textContent = clock(seconds);
  });
  meter.on('clipping', () => {
    events.clipping!++;
    clipUntil = performance.now() + 2000;
  });
  meter.on('gap', (gap) => {
    events.gap!++;
    addWarning(`Capture paused for ${gap.seconds.toFixed(1)} s at ${clock(gap.atSeconds)}. That stretch is left out of the analysis.`);
  });
  let started = false;
  meter.on('warning', ({ message }) => {
    // The session cannot know its stream is a test bench. What it says while starting is about microphone processing, which a bench does not have.
    if (synthetic && !started) return;
    addWarning(message);
  });
  try {
    const info = await meter.start();
    started = true;
    report.info = info;
    const awake = await meter.requestWakeLock();
    $('live-info').textContent =
      `${info.sampleRate} Hz through ${info.processor}. ${synthetic ? 'Built-in test signal, no microphone' : `Gain control ${info.agcActive === 'unknown' ? 'not reported' : info.agcActive ? 'ON' : 'off'}`}. ` +
      (awake ? 'Screen will stay on.' : 'This browser cannot keep the screen on; do not let the phone lock.');
    $<HTMLButtonElement>('start').disabled = true;
    $<HTMLButtonElement>('stop').disabled = false;
    $<HTMLButtonElement>('background').disabled = false;
  } catch (error) {
    session = null;
    if (signal) await signal.context.close().catch(() => undefined);
    signal = null;
    report.startError = String(error);
    addWarning(`Could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function stopRecording(): Promise<void> {
  if (!session) return;
  const meter = session;
  session = null;
  const wasSynthetic = signal !== null;
  const recording = await meter.stop();
  if (signal) await signal.context.close().catch(() => undefined);
  signal = null;
  $<HTMLButtonElement>('start').disabled = false;
  $<HTMLButtonElement>('stop').disabled = true;
  $<HTMLButtonElement>('background').disabled = true;
  // The test signal never passes a microphone, so there is no gain control to be unsure about.
  showRecording(recording, wasSynthetic ? { agcActive: false } : {});
}

// ── Result ──────────────────────────────────────────────────────────────────

function verdictBlock(summary: Summary): HTMLElement {
  const box = document.createElement('div');
  box.className = `verdict ${summary.verdictLevel}`;
  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.textContent = { good: 'Solid result', weak: 'Result with reservations', invalid: 'No usable result' }[summary.verdictLevel];
  const headline = document.createElement('h3');
  headline.textContent = summary.headline;
  const list = document.createElement('ul');
  for (const line of summary.lines) {
    const item = document.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  box.append(tag, headline, list);
  return box;
}

const compact = (value: unknown) =>
  JSON.stringify(
    value,
    (_key, v: unknown) => {
      if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
      if (ArrayBuffer.isView(v)) return undefined;
      return v;
    },
    2,
  );

function showRecording(recording: Recording, extra: ABOptions = {}): void {
  lastRecording = recording;
  $<HTMLButtonElement>('download').disabled = false;
  const out = $('result');
  out.replaceChildren();
  out.classList.remove('muted');
  const heard = recording.levels.filter((v) => v === v);
  const p = percentileLevels(heard);
  const text = exportRecording(recording);
  const basics = document.createElement('p');
  basics.textContent =
    `Recorded ${clock(recording.durationSeconds)} at ${recording.sampleRate} Hz. LAeq ${leq(heard).toFixed(1)} dBFS(A); ` +
    `L10 ${p.l10.toFixed(1)}, L50 ${p.l50.toFixed(1)}, L90 ${p.l90.toFixed(1)}. ` +
    `${recording.clippedSeconds.length} s with clipping, ${recording.gaps.length} gaps. The saved recording is ${(text.length / 1024).toFixed(1)} kB and holds no audio.`;
  report.recording = {
    durationSeconds: recording.durationSeconds,
    frames: recording.levels.length,
    sampleRate: recording.sampleRate,
    processor: recording.processor,
    agcActive: recording.agcActive,
    leqDb: leq(heard),
    exportedBytes: text.length,
    clippedSeconds: recording.clippedSeconds.length,
    gaps: recording.gaps.length,
  };

  const series = toAnalysisSeries(recording);
  const overview = $<HTMLCanvasElement>('overview');
  overview.hidden = false;
  $('overview-note').hidden = false;
  const usedPlan = plan ?? recording.plan ?? null;
  let result: ABResult | null = null;
  if (usedPlan) {
    result = analyzeAB(recording, usedPlan, { ...optionsFor(usedPlan), ...extra });
    const summary = summarise(result);
    report.result = JSON.parse(compact(result)) as unknown;
    report.summary = summary;
    out.append(verdictBlock(summary));
    $('raw').textContent = compact({
      status: result.status,
      confidence: result.confidence,
      reasons: result.reasons,
      flags: result.flags,
      alignment: result.alignment,
      difference: result.difference,
      normal: result.normal,
      quiet: result.quiet,
      percentileDifference: result.percentileDifference,
      background: result.background,
      outliers: result.outliers,
      largestBandReductions: result.spectra?.top,
      settings: result.settings,
    });
  } else {
    $('raw').textContent = compact(report.recording);
  }
  out.append(basics);
  drawLevels(
    overview,
    series.values,
    series.dt,
    result?.status === 'ok' ? result.blocks.filter((b) => b.quiet).map((b) => ({ from: b.startSeconds, to: b.endSeconds })) : undefined,
  );
}

// ── Wiring ──────────────────────────────────────────────────────────────────

$('check').addEventListener('click', () => void runCheck());
$('start').addEventListener('click', () => void startRecording());
$('stop').addEventListener('click', () => void stopRecording());
$('background').addEventListener('click', () => {
  const db = session?.setBackgroundFromLast(10);
  addWarning(db == null ? 'Not enough recorded yet to take a background level. Wait ten seconds.' : `Background level set to ${db.toFixed(1)} dBFS(A), from the last 10 s.`);
});
$('plan-test').addEventListener('click', () => usePlan(testPlan()));
$('plan-quick').addEventListener('click', () => usePlan(quickPlan()));
$('plan-none').addEventListener('click', () => usePlan(null));
$('plan-apply').addEventListener('click', () => {
  try {
    usePlan(decodePlan($<HTMLTextAreaElement>('plan-text').value));
  } catch (error) {
    $('plan-out').textContent = `That text is not a plan: ${error instanceof Error ? error.message : String(error)}`;
  }
});
$('download').addEventListener('click', () => {
  if (!lastRecording) return;
  const url = URL.createObjectURL(new Blob([exportRecording(lastRecording)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `hush-recording-${lastRecording.startedAt.replace(/[:.]/g, '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$<HTMLInputElement>('load').addEventListener('change', async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const recording = importRecording(await file.text());
    if (recording.plan && !plan) usePlan(recording.plan);
    showRecording(recording);
  } catch (error) {
    $('result').textContent = `That file is not a Hush recording: ${error instanceof Error ? error.message : String(error)}`;
  }
});

if (!MeterSession.isSupported()) {
  $('check-out').textContent = 'This browser cannot open a microphone here. The page must be served over https or from localhost.';
}

async function runAuto(): Promise<void> {
  try {
    const source = params.get('source') === 'synthetic' ? 'synthetic' : 'mic';
    document.querySelector<HTMLInputElement>(`input[name="source"][value="${source}"]`)!.checked = true;
    const wanted = params.get('plan');
    if (wanted === 'quick') usePlan(quickPlan());
    else if (wanted === 'test') usePlan(testPlan());
    else if (wanted) usePlan(decodePlan(wanted));
    if (params.get('check') !== '0') await runCheck(Number(params.get('checkSeconds')) || 5);
    await startRecording();
    if (!session) throw new Error(String(report.startError ?? 'recording did not start'));
    const seconds = Number(params.get('seconds')) || (signal && plan ? signal.printSeconds + 6 : 20);
    await sleep(seconds * 1000);
    await stopRecording();
  } catch (error) {
    report.error = String(error);
  } finally {
    report.done = true;
  }
}

if (params.get('auto')) void runAuto();
