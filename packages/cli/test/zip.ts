import { inflateRawSync } from 'node:zlib';

/**
 * Every member of a ZIP file by name, read through the central directory with Node's own
 * inflate, so the tests do not check the engine's ZIP code with itself.
 */
export function zipMembers(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = view.length - 22;
  while (end >= 0 && view.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a ZIP file');
  const count = view.readUInt16LE(end + 10);
  let at = view.readUInt32LE(end + 16);
  const members = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (view.readUInt32LE(at) !== 0x02014b50) throw new Error('broken central directory');
    const method = view.readUInt16LE(at + 10);
    const compressed = view.readUInt32LE(at + 20);
    const nameLength = view.readUInt16LE(at + 28);
    const extraLength = view.readUInt16LE(at + 30);
    const commentLength = view.readUInt16LE(at + 32);
    const local = view.readUInt32LE(at + 42);
    const name = view.toString('utf8', at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + view.readUInt16LE(local + 26) + view.readUInt16LE(local + 28);
    const data = view.subarray(dataAt, dataAt + compressed);
    members.set(name, new Uint8Array(method === 0 ? data : inflateRawSync(data)));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return members;
}
