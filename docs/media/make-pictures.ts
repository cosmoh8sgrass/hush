/**
 * Renders the still pictures: docs/images/{cover,result,result-de,result-zh,meter-sample}.png and the site's link
 * preview, apps/web/public/og.png.
 *
 *   pnpm --filter @u1-hush/web build
 *   bun docs/media/make-pictures.ts --work <empty folder> [--chrome <path>]
 */
import { join, resolve } from 'node:path';
import { argument, here, named, openStage, SPOKEN } from './stage';

const stage = await openStage(resolve(argument('--work') ?? 'picture-work'));
const { run, sleep, open, click, shoot } = stage;
const images = join(here, '../images');

await stage.view({ width: 1280, height: 720, scale: 1.5 });
await open('/repo/docs/media/cards.html#cover', 500);
await shoot(join(images, 'cover.png'));
await stage.view({ width: 1200, height: 630, scale: 1 });
await open('/repo/docs/media/cards.html#cover', 500);
await shoot(join(here, '../../apps/web/public/og.png'));

const boxOf = (from: string, to: string, room = 24, under = 14): Promise<{ x: number; y: number; width: number; height: number }> =>
  run(`(() => {
    const a = document.querySelector(${JSON.stringify(from)}).getBoundingClientRect(), b = document.querySelector(${JSON.stringify(to)}).getBoundingClientRect();
    return { x: a.left - ${room}, y: a.top + scrollY - ${room}, width: a.width + 2 * ${room}, height: b.bottom - a.top + ${room + under} };
  })()`);

await stage.view({ width: 1000, height: 900, scale: 1.5 });
await open('/#/meter', 1200);
await click('sample');
await sleep(1200);
await shoot(join(images, 'meter-sample.png'), await boxOf('[data-simulated]', '.hm-facts', 12, 10));

// An evening print that runs into the quiet hours.
await stage.view({ width: 1360, height: 860, scale: 1.5 });
await stage.stopClock('21:18');
for (const language of SPOKEN) {
  await stage.speak(language);
  await open('/#/quiet', 1200);
  await stage.openSample();
  await stage.quietHours();
  await sleep(1500);
  await shoot(join(images, `${named('result', language)}.png`));
}
await stage.close();
process.exit(0);
