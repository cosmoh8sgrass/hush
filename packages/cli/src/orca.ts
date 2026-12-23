import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { RefusedError } from './errors.js';
import { isFolder } from './files.js';
import { loadPresetFiles } from './preset-assets.js';

/**
 * Where Snapmaker Orca, and the OrcaSlicer it comes from, keep the owner's presets. Read in the
 * slicers' source (Snapmaker Orca 2.4.3 and OrcaSlicer 2.5.4: AppConfig.cpp, PresetBundle.cpp,
 * Preset.cpp, PresetCacheFormat.cpp).
 */

export interface Slicer {
  program: string;
  /** The slicer's data folder. */
  data: string;
  /** The owner's own process presets. The folder may not be there yet. */
  processes: string;
  /** Hush's presets for this slicer: those whose parent came with it, and how many of the same set have none there. */
  presets(level?: string): { usable: HushPreset[]; without: number };
}

/** Name of the data folder and of the settings file in it, and what the program is called. */
const PROGRAMS = [
  ['Snapmaker_Orca', 'Snapmaker Orca'],
  ['OrcaSlicer', 'OrcaSlicer'],
] as const;

function dataRoot(): string {
  if (process.platform === 'win32') return process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config');
}

/** JSON as the slicer writes it: its settings file ends in a line with a checksum. */
function readJson(path: string): Record<string, unknown> | null {
  try {
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(text.slice(0, text.lastIndexOf('}') + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Whether a preset came with the slicer, for its Snapmaker printers. From version 2.5 on OrcaSlicer
 * packs them all into one file, where each text has its length in front, eight bytes long.
 */
function stockOf(data: string): (name: string) => boolean {
  const vendor = join(data, 'system', 'Snapmaker');
  const list = readJson(`${vendor}.json`)?.['process_list'];
  if (Array.isArray(list)) {
    const names = new Set((list as Array<{ name?: unknown }>).map(({ name }) => name));
    return (name) => names.has(name);
  }
  if (!existsSync(`${vendor}.opc`)) return () => false;
  const packed = readFileSync(`${vendor}.opc`);
  return (name) => {
    const text = Buffer.from(name);
    const length = Buffer.alloc(8);
    length.writeUInt32LE(text.length);
    return packed.includes(Buffer.concat([length, text]));
  };
}

function slicerAt(data: string, key: string | undefined, program: string): Slicer {
  const app = key === undefined ? undefined : (readJson(join(data, `${key}.conf`))?.['app'] as Record<string, unknown> | undefined);
  const signedIn = app?.['preset_folder'];
  // The folder of a signed-in account has the account's number for a name.
  const user = typeof signedIn === 'string' && signedIn !== '' ? signedIn : 'default';
  const isStock = stockOf(data);
  return {
    program,
    data,
    processes: join(data, 'user', user, 'process'),
    presets(level) {
      const all = hushPresets(level);
      const usable = all.filter(({ parent }) => isStock(parent));
      return { usable, without: usable[0] === undefined ? 0 : all.filter(({ set }) => set === usable[0]?.set).length - usable.length };
    },
  };
}

/** The slicers of this computer, Snapmaker's first, or the one whose data folder is named (a portable copy keeps it next to the program). */
export function findSlicers(folder?: string): Slicer[] {
  if (folder !== undefined) {
    const known = PROGRAMS.find(([key]) => existsSync(join(folder, `${key}.conf`)));
    if (!isFolder(folder) || (known === undefined && !isFolder(join(folder, 'user')) && !isFolder(join(folder, 'system')))) {
      throw new RefusedError(`${folder} is not the data folder of Snapmaker Orca or OrcaSlicer: it has no settings file and no presets. In the slicer, Help, Show Configuration Folder opens the right one.`);
    }
    return [slicerAt(resolve(folder), known?.[0], known?.[1] ?? 'the slicer')];
  }
  return PROGRAMS.flatMap(([key, program]) => {
    const data = join(dataRoot(), key);
    return isFolder(data) ? [slicerAt(data, key, program)] : [];
  });
}

export interface OwnPreset {
  name: string;
  /** Lines the slicer runs after an export. */
  scripts: string[];
}

/** The owner's own process presets, with what each runs on an exported file. */
export function ownPresets(slicer: Slicer): OwnPreset[] {
  return [slicer.processes, join(slicer.processes, 'base')].filter(isFolder).flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.toLowerCase().endsWith('.json'))
      .flatMap((file) => {
        const data = readJson(join(folder, file));
        if (data === null) return [];
        const scripts = data['post_process'];
        const lines = (Array.isArray(scripts) ? scripts : [scripts]).flatMap((text) => (typeof text === 'string' ? text.split(/\r?\n/) : []));
        return [{ name: typeof data['name'] === 'string' ? data['name'] : basename(file, '.json'), scripts: lines.map((line) => line.trim()).filter((line) => line !== '') }];
      }),
  );
}

export interface HushPreset {
  /** The slicer it was made for. */
  set: string;
  level: string;
  /** File name, which is the preset's name with ".json". */
  file: string;
  text: string;
  /** The slicer's own preset it is built on. Without that one the slicer does not load it. */
  parent: string;
}

export function hushPresets(level?: string): HushPreset[] {
  return [...loadPresetFiles()]
    .map(([path, text]) => {
      const [set, folder, file] = path.split('/') as [string, string, string];
      return { set, level: folder, file, text, parent: (JSON.parse(text) as { inherits: string }).inherits };
    })
    .filter((preset) => level === undefined || preset.level === level);
}

/** The files Hush put into the slicer's folder, whichever version of Hush it was. */
export function installedPresets(slicer: Slicer): string[] {
  if (!isFolder(slicer.processes)) return [];
  return readdirSync(slicer.processes).filter((name) => /^Hush (Evening|Night|Silent) .*@Snapmaker U1 \(.*\)\.json$/.test(name));
}
