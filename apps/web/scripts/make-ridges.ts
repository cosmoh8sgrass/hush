import { readFileSync, writeFileSync } from 'node:fs';
import { makeRidges } from './ridges';

const root = new URL('../../../', import.meta.url);
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`fixtures/corpus/${name}.gcode`, root)));
const text = `${JSON.stringify(makeRidges(read('quad-4t-pla'), read('box-1t-pla')), null, 1)}\n`;
writeFileSync(new URL('apps/web/src/scene/ridges.json', root), text);
console.log(`ridges.json: ${text.length} bytes`);
