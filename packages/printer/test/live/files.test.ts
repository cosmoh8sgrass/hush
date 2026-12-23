import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { hush } from '@u1-hush/core';
import { downloadPrint, folderForCopy, madeByHush, printFacts, printFiles, printPicture, queryObjects, uploadGcode } from '../../src/index.js';
import { printer, ready } from './rig.js';

/** The prints on a printer, read from Snapmaker's Moonraker live in Docker. */
const PRINTER = printer('prints');
const SLICED = new Uint8Array(readFileSync(new URL('../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)));

/** A lamp of 48 by 48 dots, put into the file the way the slicer does. */
const PICTURE =
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAA30lEQVR4nO2PSQoCURBD/+k8tbQDKu2AigMOeAMP0WYtbrp/JYWQwNsmeaU4juM4TmW616gbSvb30j1xpJJcgQdOVJIrcMeJSvLO33AgiByBK8aDyBG4YDyIHIEzxoPQnz9hOBitwBGjwWgFDhgNRnd+j0ESGoEdxkhoBLYYI6ER2GCMBP/8GkNkuAItRshwBVYYIcM7v8SACI7AAuUiOAJzlIvgCMxQLiL+/BTFYmIFJigVEyvQoFRMrMAYpWJCBfqmad/dN6mH+sYC2bFAdiygyK+TQ7GABf5RwHFK+QDeCJsXPsnY1AAAAABJRU5ErkJggg==';
const withPicture = (gcode: Uint8Array): string =>
  Buffer.from(gcode)
    .toString()
    .replace('; HEADER_BLOCK_END\n', `; HEADER_BLOCK_END\n\n; THUMBNAIL_BLOCK_START\n; thumbnail begin 48x48 ${PICTURE.length}\n; ${PICTURE.replace(/.{78}(?=.)/g, '$&\n; ')}\n; thumbnail end\n; THUMBNAIL_BLOCK_END\n`);

beforeAll(() => ready(PRINTER));

describe('the prints on the printer', () => {
  it('lists them with the newest first, and reads the time, the layers and the picture of one in a folder', async () => {
    expect(await uploadGcode(PRINTER, new Blob([SLICED]), 'plain box.gcode')).toBe('plain box.gcode');
    expect(await uploadGcode(PRINTER, new Blob([withPicture(SLICED)]), 'lämp #1.gcode', 'for the desk/lamps')).toBe('for the desk/lamps/lämp #1.gcode');
    const [newest, before] = await printFiles(PRINTER);
    expect(newest).toMatchObject({ path: 'for the desk/lamps/lämp #1.gcode', folder: 'for the desk/lamps', name: 'lämp #1.gcode' });
    expect(before).toMatchObject({ path: 'plain box.gcode', folder: '', name: 'plain box.gcode', bytes: SLICED.byteLength });

    const facts = await printFacts(PRINTER, newest?.path as string);
    // "estimated printing time (normal mode) = 18m 31s" and "total layers count = 130" in the file.
    expect(facts).toMatchObject({ seconds: 18 * 60 + 31, layers: 130 });
    const picture = await printPicture(PRINTER, facts.picture as string);
    expect(Buffer.from(await picture.arrayBuffer()).toString('base64')).toBe(PICTURE);
    expect(await printFacts(PRINTER, 'plain box.gcode')).toMatchObject({ seconds: 18 * 60 + 31, picture: null });
  });

  it('downloads one byte for byte, says how far it is, and names one that is gone', async () => {
    const shares: number[] = [];
    const got = await downloadPrint(PRINTER, 'plain box.gcode', (share) => shares.push(share));
    expect(Buffer.compare(got, SLICED)).toBe(0);
    expect(shares.at(-1)).toBe(1);
    await expect(downloadPrint(PRINTER, 'gone.gcode')).rejects.toThrow('gone.gcode is not on the printer any more.');
  });

  it('knows a file from Hush by its content and not by its name', async () => {
    const { output } = hush(SLICED, { level: 'night' });
    await uploadGcode(PRINTER, new Blob([output.slice()]), 'renamed.gcode');
    await uploadGcode(PRINTER, new Blob([SLICED]), 'never_hush.gcode');
    expect(await madeByHush(PRINTER, 'renamed.gcode')).toBe(true);
    expect(await madeByHush(PRINTER, 'never_hush.gcode')).toBe(false);
  });

  it('still answers for a file the printer could not read', async () => {
    await uploadGcode(PRINTER, new Blob(['G28\n']), 'bare.gcode');
    expect(await printFacts(PRINTER, 'bare.gcode')).toEqual({ seconds: null, layers: null, picture: null });
    expect(await madeByHush(PRINTER, 'bare.gcode')).toBe(false);
  });

  it('has not started any of them', async () => {
    expect((await queryObjects(PRINTER, ['print_stats']))['print_stats']).toMatchObject({ state: 'standby', filename: '' });
  });
});

it('puts the copy of a file on a USB stick into the printer, and any other next to its file', () => {
  expect(folderForCopy({ path: '.udisk/lamps/a.gcode', folder: '.udisk/lamps' })).toBe('');
  expect(folderForCopy({ path: 'lamps/a.gcode', folder: 'lamps' })).toBe('lamps');
});
