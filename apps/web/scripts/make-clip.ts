import { readFileSync, writeFileSync } from 'node:fs';
import { makeClip } from './clip';

const root = new URL('../../../', import.meta.url);
const bytes = makeClip(new Uint8Array(readFileSync(new URL('fixtures/corpus/quad-4t-pla.gcode', root))));
writeFileSync(new URL('apps/web/public/samples/clip.bin', root), bytes);
console.log(`clip.bin: ${bytes.byteLength} bytes`);
