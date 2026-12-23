import { createHash } from 'node:crypto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { openPrintFile, savePrintFile, updateSliceInfo } from '../src/container.js';
import { crc32, readEntry, readZip } from '../src/zip.js';
import { bytes, crossingFile, text } from './fixtures.js';

const MTIME = new Date(2026, 5, 1, 12, 0, 0);

const SLICE_INFO = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<config>',
  '  <header>',
  '    <header_item key="X-BBL-Client-Type" value="slicer"/>',
  '  </header>',
  '  <plate>',
  '    <metadata key="index" value="1"/>',
  '    <metadata key="prediction" value="3920"/>',
  '    <metadata key="weight" value="12.50"/>',
  '  </plate>',
  '  <plate>',
  '    <metadata key="index" value="2"/>',
  '    <metadata key="prediction" value="2720"/>',
  '    <metadata key="weight" value="8.10"/>',
  '  </plate>',
  '</config>',
  '',
].join('\n');

function md5Upper(data: Uint8Array): string {
  return createHash('md5').update(data).digest('hex').toUpperCase();
}

/** A sliced `.gcode.3mf` with three plates, written by fflate with a mix of stored and deflated members. */
function threeMf(): { archive: Uint8Array; plate1: Uint8Array; plate2: Uint8Array; plate10: Uint8Array } {
  const plate1 = crossingFile(6).bytes;
  const plate2 = crossingFile(4).bytes;
  const plate10 = crossingFile(2).bytes;
  const picture = new Uint8Array(3000).map((_, i) => (i * 7919) & 0xff);
  const archive = zipSync(
    {
      '[Content_Types].xml': [strToU8('<?xml version="1.0" encoding="UTF-8"?><Types/>'), { level: 6, mtime: MTIME }],
      '3D/3dmodel.model': [strToU8('<model unit="millimeter"/>'.repeat(40)), { level: 6, mtime: MTIME }],
      'Metadata/plate_10.gcode': [plate10, { level: 6, mtime: MTIME }],
      'Metadata/plate_10.gcode.md5': [strToU8(md5Upper(plate10)), { level: 0, mtime: MTIME }],
      'Metadata/plate_1.gcode': [plate1, { level: 6, mtime: MTIME }],
      'Metadata/plate_1.gcode.md5': [strToU8(md5Upper(plate1)), { level: 0, mtime: MTIME }],
      'Metadata/plate_1.png': [picture, { level: 0, mtime: MTIME }],
      'Metadata/plate_2.gcode': [plate2, { level: 0, mtime: MTIME }],
      'Metadata/plate_2.gcode.md5': [strToU8(md5Upper(plate2)), { level: 0, mtime: MTIME }],
      'Metadata/slice_info.config': [strToU8(SLICE_INFO), { level: 6, mtime: MTIME }],
      'Metadata/empty.txt': [new Uint8Array(0), { level: 6, mtime: MTIME }],
    },
    // fflate applies this to every member as its own comment in the directory.
    { comment: 'made for a test' },
  );
  return { archive, plate1, plate2, plate10 };
}

/** The exact bytes each member occupies in the archive, local header included. */
function rawMembers(archive: Uint8Array): Map<string, Uint8Array> {
  const zip = readZip(archive);
  return new Map(zip.entries.map((e) => [e.name, archive.slice(e.localOffset, e.rawEnd)]));
}

describe('openPrintFile', () => {
  it('returns a bare .gcode as one plate named after the file', () => {
    const gcode = crossingFile(3).bytes;
    const file = openPrintFile(gcode, 'benchy.gcode');
    expect(file.kind).toBe('gcode');
    expect(file.fileName).toBe('benchy.gcode');
    expect(file.plates).toHaveLength(1);
    expect(file.plates[0]?.name).toBe('benchy.gcode');
    expect(file.plates[0]?.gcode).toBe(gcode);
  });

  it('lists every plate of a .gcode.3mf in plate order, whatever the member order', () => {
    const { archive, plate1, plate2, plate10 } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    expect(file.kind).toBe('gcode3mf');
    expect(file.plates.map((p) => p.name)).toEqual(['plate_1.gcode', 'plate_2.gcode', 'plate_10.gcode']);
    expect(text(file.plates[0]?.gcode as Uint8Array)).toBe(text(plate1));
    expect(text(file.plates[1]?.gcode as Uint8Array)).toBe(text(plate2));
    expect(text(file.plates[2]?.gcode as Uint8Array)).toBe(text(plate10));
  });

  it('refuses a project 3MF that has no sliced G-code', () => {
    const project = zipSync({ '3D/3dmodel.model': strToU8('<model/>'), 'Metadata/model_settings.config': strToU8('<config/>') });
    expect(() => openPrintFile(project, 'project.3mf')).toThrow(/without sliced G-code/);
  });

  it('takes no memory for a size that a member only claims', () => {
    const { archive } = threeMf();
    const zip = readZip(archive);
    const entry = zip.entries.find(({ name }) => name === 'Metadata/plate_1.gcode') as (typeof zip.entries)[number];
    const claims = (size: number): (() => Uint8Array) => () => readEntry(zip, { ...entry, size });
    expect(claims(entry.compressedSize * 1032 + 1)).toThrow('claims a size it cannot have');
    // As much as deflate could give, and wrong: found when it is unpacked.
    expect(claims(entry.size + 1)).toThrow('does not match its checksum');
    // The densest member there is still opens.
    const zeros = zipSync({ a: [new Uint8Array(5_000_000), { level: 9 }] });
    const dense = readZip(zeros);
    expect(readEntry(dense, dense.entries[0] as (typeof zip.entries)[number])).toHaveLength(5_000_000);
  });

  it('refuses a damaged archive instead of returning half of it', () => {
    const { archive } = threeMf();
    const zip = readZip(archive);
    const plate = zip.entries.find((e) => e.name === 'Metadata/plate_2.gcode');
    const damaged = archive.slice();
    const at = (plate?.dataStart ?? 0) + 40;
    damaged[at] = (damaged[at] as number) ^ 0xff;
    expect(() => openPrintFile(damaged, 'three.gcode.3mf')).toThrow(/damaged/);
    const unreadable = archive.slice().fill(0xff, plate?.dataStart, (plate?.dataStart ?? 0) + 40);
    expect(() => openPrintFile(unreadable, 'three.gcode.3mf')).toThrow(expect.objectContaining({ code: 'damaged' }));
    expect(() => openPrintFile(archive.subarray(0, archive.length - 30), 'cut.gcode.3mf')).toThrow(expect.objectContaining({ code: 'damaged', message: expect.stringMatching(/only partly copied.*Export it from your slicer again/) }));
  });
});

describe('savePrintFile', () => {
  it('returns the new G-code for a bare .gcode, and the original when nothing was replaced', () => {
    const gcode = crossingFile(3).bytes;
    const changed = bytes('G28\n');
    const file = openPrintFile(gcode, 'benchy.gcode');
    expect(savePrintFile(gcode, file, new Map([['benchy.gcode', changed]]))).toBe(changed);
    expect(savePrintFile(gcode, file, new Map())).toBe(gcode);
  });

  it('replaces a plate and its .md5, and keeps every other member byte for byte', () => {
    const { archive, plate2, plate10 } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    const quiet = bytes(`${text(file.plates[0]?.gcode as Uint8Array)}; made quiet\n`);
    const saved = savePrintFile(archive, file, new Map([['plate_1.gcode', quiet]]));

    // Read back with fflate, which shares nothing with the reader under test.
    const members = unzipSync(saved);
    const before = unzipSync(archive);
    expect(Object.keys(members)).toEqual(Object.keys(before));
    expect(text(members['Metadata/plate_1.gcode'] as Uint8Array)).toBe(text(quiet));
    const md5 = text(members['Metadata/plate_1.gcode.md5'] as Uint8Array);
    expect(md5).toBe(md5Upper(quiet));
    expect(md5).toMatch(/^[0-9A-F]{32}$/);
    expect(text(members['Metadata/plate_2.gcode'] as Uint8Array)).toBe(text(plate2));
    expect(text(members['Metadata/plate_10.gcode'] as Uint8Array)).toBe(text(plate10));

    const rawBefore = rawMembers(archive);
    const rawAfter = rawMembers(saved);
    for (const [name, raw] of rawBefore) {
      if (name === 'Metadata/plate_1.gcode' || name === 'Metadata/plate_1.gcode.md5') continue;
      expect(Array.from(rawAfter.get(name) as Uint8Array), name).toEqual(Array.from(raw));
    }
    expect(text(members['Metadata/slice_info.config'] as Uint8Array)).toBe(SLICE_INFO);
    // fflate writes the comment into the directory record of each of the 11 members; all of them survive,
    // and so does the member order.
    expect(text(saved).split('made for a test').length - 1).toBe(11);
    expect(readZip(saved).entries.map((e) => e.name)).toEqual(readZip(archive).entries.map((e) => e.name));
  });

  it('keeps the comment at the end of the archive', () => {
    const { archive } = threeMf();
    const note = bytes('sliced on a Tuesday');
    const commented = new Uint8Array(archive.length + note.length);
    commented.set(archive);
    commented.set(note, archive.length);
    // The end-of-directory record is the last 22 bytes of an archive without a comment; its last field is the comment length.
    new DataView(commented.buffer).setUint16(archive.length - 2, note.length, true);
    const file = openPrintFile(commented, 'three.gcode.3mf');
    const saved = savePrintFile(commented, file, new Map([['plate_1.gcode', bytes('G28\n')]]));
    expect(text(saved.subarray(saved.length - note.length))).toBe('sliced on a Tuesday');
    expect(text(unzipSync(saved)['Metadata/plate_1.gcode'] as Uint8Array)).toBe('G28\n');
  });

  it('writes headers a strict reader accepts: sizes and CRC of the new content, method and time kept', () => {
    const { archive } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    const quiet = bytes('G28\nG1 X10 Y10 F6000\n'.repeat(500));
    const saved = savePrintFile(archive, file, new Map([['plate_2.gcode', quiet]]));
    const was = readZip(archive).entries.find((e) => e.name === 'Metadata/plate_2.gcode');
    const now = readZip(saved).entries.find((e) => e.name === 'Metadata/plate_2.gcode');
    expect(now?.size).toBe(quiet.length);
    expect(now?.crc).toBe(crc32(quiet));
    // The member was stored, not deflated, and stays that way.
    expect(now?.method).toBe(was?.method);
    expect(now?.compressedSize).toBe(quiet.length);
    const view = new DataView(saved.buffer, saved.byteOffset, saved.byteLength);
    const oldView = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const local = now?.localOffset ?? 0;
    expect(view.getUint32(local + 14, true)).toBe(crc32(quiet));
    expect(view.getUint32(local + 18, true)).toBe(quiet.length);
    expect(view.getUint32(local + 22, true)).toBe(quiet.length);
    expect(view.getUint16(local + 10, true)).toBe(oldView.getUint16((was?.localOffset ?? 0) + 10, true));
    expect(view.getUint16(local + 12, true)).toBe(oldView.getUint16((was?.localOffset ?? 0) + 12, true));
    // Opening it again checks every CRC.
    const reopened = openPrintFile(saved, 'three.gcode.3mf');
    expect(text(reopened.plates[1]?.gcode as Uint8Array)).toBe(text(quiet));
  });

  it('updates only the prediction of the replaced plate in slice_info.config', () => {
    const { archive } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    const quiet = bytes('G28\n');
    const saved = savePrintFile(archive, file, new Map([['plate_2.gcode', quiet]]), { predictedSeconds: new Map([['plate_2.gcode', 6320.4]]) });
    const info = text(unzipSync(saved)['Metadata/slice_info.config'] as Uint8Array);
    expect(info).toBe(SLICE_INFO.replace('value="2720"', 'value="6320"'));
    expect(info).toContain('<metadata key="prediction" value="3920"/>');
  });

  it('is not held up by a slice_info.config with a hundred thousand plates that never end', () => {
    const broken = strToU8(`<config>${'<plate>'.repeat(100_000)}${SLICE_INFO}`);
    const before = performance.now();
    const saved = text(updateSliceInfo(broken, new Map([[2, 6320.4]])));
    // The old way took 18 seconds for this.
    expect(performance.now() - before).toBeLessThan(5000);
    expect(saved.endsWith(SLICE_INFO.slice(-300).replace('value="2720"', 'value="6320"'))).toBe(true);
    const open = strToU8('<plate>'.repeat(100_000));
    expect(updateSliceInfo(open, new Map([[1, 5]]))).toBe(open);
    expect(performance.now() - before).toBeLessThan(5000);
  });

  it('leaves slice_info.config alone when no predicted time is given', () => {
    const { archive } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    const saved = savePrintFile(archive, file, new Map([['plate_2.gcode', bytes('G28\n')]]));
    expect(Array.from(rawMembers(saved).get('Metadata/slice_info.config') as Uint8Array)).toEqual(
      Array.from(rawMembers(archive).get('Metadata/slice_info.config') as Uint8Array),
    );
  });

  it('replaces several plates in one go', () => {
    const { archive } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    const a = bytes('G28\n; one\n');
    const b = bytes('G28\n; ten\n');
    const saved = savePrintFile(
      archive,
      file,
      new Map([
        ['plate_1.gcode', a],
        ['plate_10.gcode', b],
      ]),
      { predictedSeconds: new Map([['plate_1.gcode', 100]]) },
    );
    const members = unzipSync(saved);
    expect(text(members['Metadata/plate_1.gcode'] as Uint8Array)).toBe(text(a));
    expect(text(members['Metadata/plate_10.gcode'] as Uint8Array)).toBe(text(b));
    expect(text(members['Metadata/plate_1.gcode.md5'] as Uint8Array)).toBe(md5Upper(a));
    expect(text(members['Metadata/plate_10.gcode.md5'] as Uint8Array)).toBe(md5Upper(b));
    expect(text(members['Metadata/slice_info.config'] as Uint8Array)).toBe(SLICE_INFO.replace('value="3920"', 'value="100"'));
  });

  it('returns the original archive when nothing was replaced, and rejects an unknown plate', () => {
    const { archive } = threeMf();
    const file = openPrintFile(archive, 'three.gcode.3mf');
    expect(savePrintFile(archive, file, new Map())).toBe(archive);
    expect(() => savePrintFile(archive, file, new Map([['plate_7.gcode', bytes('G28\n')]]))).toThrow(/no plate named "plate_7.gcode"/);
  });

  it('copies a member that has a data descriptor as it is, and gives a replaced one real sizes', () => {
    const archive = streamedZip([
      ['Metadata/plate_1.gcode', bytes('G28\nG1 X10 Y10 F6000\n')],
      ['Metadata/plate_1.gcode.md5', bytes(md5Upper(bytes('G28\nG1 X10 Y10 F6000\n')))],
      ['Metadata/other.txt', bytes('left alone')],
    ]);
    const file = openPrintFile(archive, 'streamed.gcode.3mf');
    expect(text(file.plates[0]?.gcode as Uint8Array)).toBe('G28\nG1 X10 Y10 F6000\n');
    const quiet = bytes('G28\nG1 X10 Y10 F3000\n');
    const saved = savePrintFile(archive, file, new Map([['plate_1.gcode', quiet]]));
    expect(Array.from(rawMembers(saved).get('Metadata/other.txt') as Uint8Array)).toEqual(Array.from(rawMembers(archive).get('Metadata/other.txt') as Uint8Array));
    const members = unzipSync(saved);
    expect(text(members['Metadata/plate_1.gcode'] as Uint8Array)).toBe(text(quiet));
    expect(text(members['Metadata/other.txt'] as Uint8Array)).toBe('left alone');
    const plate = readZip(saved).entries.find((e) => e.name === 'Metadata/plate_1.gcode');
    expect((plate?.flags ?? 0) & 0x08).toBe(0);
    const view = new DataView(saved.buffer, saved.byteOffset, saved.byteLength);
    expect(view.getUint32((plate?.localOffset ?? 0) + 22, true)).toBe(quiet.length);
  });
});

/**
 * A ZIP the way a streaming writer makes it: stored members whose local headers leave
 * CRC and sizes at zero and put them in a data descriptor after the data.
 */
function streamedZip(members: Array<[string, Uint8Array]>): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of members) {
    const nameBytes = bytes(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0008, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const descriptor = new Uint8Array(16);
    const dv = new DataView(descriptor.buffer);
    dv.setUint32(0, 0x08074b50, true);
    dv.setUint32(4, crc32(data), true);
    dv.setUint32(8, data.length, true);
    dv.setUint32(12, data.length, true);
    const record = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(record.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0008, true);
    cv.setUint32(16, crc32(data), true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    record.set(nameBytes, 46);
    central.push(record);
    parts.push(local, data, descriptor);
    offset += local.length + data.length + descriptor.length;
  }
  const centralSize = central.reduce((sum, r) => sum + r.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, members.length, true);
  ev.setUint16(10, members.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
