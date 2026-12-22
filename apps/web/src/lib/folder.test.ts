import { describe, expect, it } from 'vitest';
import { FolderWatch } from './folder';

/** A folder as the browser hands it out, over files that change. */
function folderOf(files: Map<string, { size: number; at: number } | null>): FileSystemDirectoryHandle {
  const values = async function* (): AsyncGenerator<unknown> {
    for (const [name, content] of files) {
      yield {
        kind: 'file',
        name,
        getFile: async () => {
          if (!content) throw new DOMException('Gone', 'NotFoundError');
          return new File([new Uint8Array(content.size)], name, { lastModified: content.at });
        },
      };
    }
    yield { kind: 'directory', name: 'old.gcode' };
  };
  return { values } as unknown as FileSystemDirectoryHandle;
}

const names = (files: File[]): string[] => files.map((file) => file.name);

describe('FolderWatch', () => {
  it('takes a file once it has stopped growing, once, and again when it is exported again', async () => {
    const files = new Map<string, { size: number; at: number } | null>([['old.gcode', { size: 10, at: 1 }]]);
    const watch = new FolderWatch(folderOf(files), (name) => name.endsWith('.gcode'));
    expect(await watch.look()).toEqual([]);
    expect(names(watch.before)).toEqual(['old.gcode']);

    files.set('new.gcode', { size: 0, at: 5 });
    files.set('notes.txt', { size: 4, at: 5 });
    expect(await watch.look()).toEqual([]);
    files.set('new.gcode', { size: 50, at: 6 });
    expect(await watch.look()).toEqual([]);
    files.set('new.gcode', { size: 90, at: 7 });
    expect(await watch.look()).toEqual([]);
    expect(names(await watch.look())).toEqual(['new.gcode']);
    expect(await watch.look()).toEqual([]);

    files.set('old.gcode', { size: 10, at: 9 });
    await watch.look();
    expect(names(await watch.look())).toEqual(['old.gcode']);
  });

  it('goes on when a file is gone before it can be read', async () => {
    const files = new Map<string, { size: number; at: number } | null>();
    const watch = new FolderWatch(folderOf(files), () => true);
    await watch.look();
    files.set('gone.gcode', null);
    files.set('here.gcode', { size: 5, at: 1 });
    await watch.look();
    expect(names(await watch.look())).toEqual(['here.gcode']);
  });
});
