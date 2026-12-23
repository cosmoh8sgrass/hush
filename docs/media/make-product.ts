/**
 * Photographs the product for the start page: apps/web/src/pages/home/product/*.webp and
 * terminal.json, the output of one run of the command-line tool.
 *
 *   pnpm --filter @u1-hush/web build
 *   pnpm --filter @u1-hush/printer test:live      once, for the Docker image it leaves behind
 *   bun docs/media/make-product.ts --work <empty folder> [--chrome <path>] [--only terminal,result,phone,meter,printer]
 *
 * Nothing here is drawn. The printer page talks to Snapmaker's Klipper and Moonraker, live in
 * Docker (packages/printer/test/live-rig), and only the print and the hour are made up. The night
 * log is the meter's own page with a simulated recording of the sample print.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePlan, exportRecording, importRecording, syntheticRecording } from '../../packages/acoustics/src/index';
import { setNight, uploadGcode } from '../../packages/printer/src/index';
import { argument, here, named, openStage, SPOKEN } from './stage';

const work = resolve(argument('--work') ?? 'product-work');
const repo = resolve(here, '../..');
const product = join(repo, 'apps/web/src/pages/home/product');
mkdirSync(product, { recursive: true });

const wanted = argument('--only')?.split(',');
const part = async (name: string, make: () => Promise<void>): Promise<void> => {
  if (!wanted || wanted.includes(name)) await make();
};

// A quiet room for the browser's simulated microphone: 20 s of faint noise, mono, 16 bits.
const room = Buffer.alloc(44 + 2 * 20 * 16_000);
room.write('RIFF', 0);
room.writeUInt32LE(room.length - 8, 4);
room.write('WAVEfmt ', 8);
for (const [value, at, size] of [[16, 16, 4], [1, 20, 2], [1, 22, 2], [16_000, 24, 4], [32_000, 28, 4], [2, 32, 2], [16, 34, 2]] as const) room.writeUIntLE(value, at, size);
room.write('data', 36);
room.writeUInt32LE(room.length - 44, 40);
for (let at = 44; at < room.length; at += 2) room.writeInt16LE(Math.round((Math.random() * 2 - 1) * 130), at);
mkdirSync(work, { recursive: true });
writeFileSync(join(work, 'room.wav'), room);

const stage = await openStage(work, 'room.wav');
const { run, sleep, click, hosted } = stage;
const open = (path: string, wait: number, site = hosted): Promise<void> => stage.open(path, wait, site);
const DESKTOP = { width: 1240, height: 900, scale: 1.5 };
const PHONE = { width: 390, height: 844, scale: 2, mobile: true };

const shoot = async (name: string, clip?: { x?: number; y: number; width?: number; height: number }): Promise<void> => {
  const path = join(product, `${name}.webp`);
  await stage.shoot(path, clip);
  console.log(`${name}.webp ${Math.round(statSync(path).size / 1024)} KB`);
};
const only = (selector: string): Promise<{ x: number; y: number; width: number; height: number }> =>
  run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, width: r.width, height: r.height }; })()`);

await part('terminal', async () => {
  // A folder with three prints in it, as a slicer would leave them there one after the other.
  const folder = join(work, 'prints');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const watching = spawn('bun', [join(repo, 'packages/cli/src/main.ts'), 'watch', 'prints'], { cwd: work, env: { ...process.env, HUSH_CONFIG: join(repo, 'packages/cli/test/no-settings.json') } });
  let printed = '';
  watching.stdout.on('data', (part: Buffer) => (printed += part.toString()));
  watching.stderr.on('data', (part: Buffer) => (printed += part.toString()));
  for (const name of ['box-1t-pla.gcode', 'duo-2t-pla-petg.gcode', 'quad-4t-pla.gcode.3mf']) {
    const before = printed.length;
    while (printed.length === 0) await sleep(100);
    copyFileSync(join(repo, 'fixtures/corpus', name), join(folder, name));
    while (!printed.slice(before).includes('Wrote')) await sleep(200);
  }
  watching.kill();
  const lines = printed.trim().split(/\r?\n/).map((line) => line.replace(folder, 'D:\\prints'));
  writeFileSync(join(product, 'terminal.json'), `${JSON.stringify({ command: 'hush watch prints', lines }, null, 2)}\n`);
});

/** An evening print that runs into the quiet hours. */
const openResult = async (): Promise<void> => {
  await stage.stopClock('21:18');
  await open('/#/quiet', 1200);
  await stage.openSample();
  await stage.quietHours();
  await sleep(1500);
};

await part('result', async () => {
  for (const language of SPOKEN) {
    await stage.speak(language);
    await stage.view(DESKTOP);
    await openResult();
    await shoot(named('result', language), { y: 72, height: 648 });
    await stage.view(PHONE);
    await openResult();
    await shoot(named('result-phone', language), { y: 72, height: 700 });
  }
  await stage.speak('en');
});

await part('phone', async () => {
  await stage.view(DESKTOP);
  await openResult();
  await click('Follow it on your phone');
  await sleep(500);
  const link = (await run(`[...document.querySelectorAll('a, input, code')].map((e) => e.href || e.value || e.textContent).find((t) => t?.includes('#/follow?'))`)) as string;
  const follow = `/${new URL(link).hash}`;

  await stage.view(PHONE);
  await stage.stopClock('22:04');
  for (const language of SPOKEN) {
    await stage.speak(language);
    await open(follow, 1500);
    await shoot(named('follow', language));
  }
  await stage.speak('en');

  const plan = decodePlan(new URLSearchParams(follow.split('?')[1]).get('plan')!);
  const began = new Date();
  began.setHours(21, 16, 0, 0);
  const recording = syntheticRecording({
    plan,
    offsetSeconds: 120,
    stretch: 1,
    normalDb: -52,
    quietDb: -55,
    fanDb: -56,
    backgroundDb: -68,
    stopsPerMinute: 1.5,
    thumpsPerMinute: { normal: 5, quiet: 1 },
    noiseDb: 1.2,
    noiseCorrelationSeconds: 4,
    blockSigmaDb: 0.8,
    burst: { atSeconds: 4100, seconds: 9, db: -41 },
    tailSeconds: 1500,
    startedAt: began.toISOString(),
    seed: 5,
  });
  const night = importRecording(exportRecording({ ...recording, plan, sync: [{ planSeconds: 0, recordingSeconds: 120 }] }));
  await open('/#/meter', 1200);
  await run(`(() => {
    const input = document.querySelector('input[type=file]');
    const given = new DataTransfer();
    given.items.add(new File([${JSON.stringify(exportRecording(night))}], 'night.json', { type: 'application/json' }));
    input.files = given.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(1500);
  await shoot('night-log');
});

await part('meter', async () => {
  await stage.view(DESKTOP);
  await open('/#/test', 2500, stage.local);
  const plan = (await run(`document.querySelector('.test-steps__meter a').hash`)) as string;
  await stage.view(PHONE);
  await open(`/${plan}`, 1200, stage.local);
  await click('Check the microphone');
  await sleep(7500);
  await click('Start the meter');
  await sleep(2500);
  await run(`document.querySelector('.hm-step--active').scrollIntoView({ block: 'start' })`);
  await sleep(400);
  await shoot('meter');
});

// The printer, by its own clock in the middle of the night.
await part('printer', async () => {
  const HOUR = 22;
  const MINUTE = 47;
  const PORT = 17245;
  const name = `hush-picture-${process.pid}`;
  const utc = new Date();
  const ahead = (HOUR * 60 + MINUTE - utc.getUTCHours() * 60 - utc.getUTCMinutes() + 1440) % 1440;
  const zone = `HUSH-${Math.floor(ahead / 60)}:${ahead % 60}`;
  const started = spawnSync('docker', ['run', '-d', '--rm', '--name', name, '-e', `TZ=${zone}`, '-p', `127.0.0.1:${PORT}:7125`, 'u1-hush-live'], { encoding: 'utf8' });
  if (started.status !== 0) throw new Error(started.stderr);
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const ready = async (): Promise<void> => {
      for (let i = 0; i < 240; i++) {
        const info = await fetch(`${base}/server/info`).then((r) => r.json()).catch(() => null) as { result?: { klippy_state?: string } } | null;
        if (info?.result?.klippy_state === 'ready') return;
        await sleep(500);
      }
      throw new Error('The rig did not start.');
    };
    await ready();
    /** The owner's clock, in step with the printer's. */
    const now = (): Date => new Date(Date.now() + (ahead + utc.getTimezoneOffset()) * 60_000);
    await setNight(base, readFileSync(join(repo, 'firmware/hush.cfg'), 'utf8'), { hours: '22:00-07:00' }, { now });
    await ready();
    // Asks for what a stock profile asks for, on layer after layer that do nothing but wait.
    const print = ['M83', 'G1 X10 Y10 F6000', 'SET_PRINT_STATS_INFO TOTAL_LAYER=240 CURRENT_LAYER=0'];
    for (let layer = 1; layer <= 240; layer++) print.push(`SET_PRINT_STATS_INFO CURRENT_LAYER=${layer}`, 'SET_VELOCITY_LIMIT VELOCITY=500 ACCEL=10000', `G1 X${layer % 2 ? 200 : 10} E1 F30000`, layer < 97 ? 'G4 P20' : 'G4 P1000');
    await uploadGcode(base, new Blob([print.join('\n')]), 'desk-lamp.gcode');
    await fetch(`${base}/printer/print/start?filename=desk-lamp.gcode`, { method: 'POST' });
    await sleep(22_000);
    await stage.stopClock(`${HOUR}:${MINUTE}`);
    for (const [picture, view] of [['printer', { ...DESKTOP, width: 1240 }], ['printer-phone', PHONE]] as const) {
      await stage.view(view);
      await open('/#/printer', 800, stage.local);
      await run(`localStorage.setItem('hush-printer-address', '127.0.0.1:${PORT}')`);
      await open('/#/printer', 4000, stage.local);
      await shoot(picture, await only('.now'));
    }
  } finally {
    spawnSync('docker', ['rm', '-f', name]);
  }
});

await stage.close();
process.exit(0);
