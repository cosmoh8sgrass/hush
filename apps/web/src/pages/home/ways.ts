/** The ways to use Hush, and which one fits an owner. */

export interface Wishes {
  often: 'once' | 'nights' | 'always';
  /** Whether something may be put on the printer. */
  onPrinter: boolean;
  slicer: 'snapmaker' | 'orca' | 'other';
}

export type Way = 'page' | 'printer' | 'watch' | 'relay' | 'presets';

export function wayFor({ often, onPrinter, slicer }: Wishes): Way {
  if (often === 'once') return 'page';
  // The only way that also catches a print started on the touchscreen from a file sliced long ago.
  if (onPrinter) return 'printer';
  // Snapmaker Orca never sends a U1 print to a print host, so the relay is of no use there.
  if (slicer === 'orca') return 'relay';
  // Presets know no hours. They are the least work for somebody who needs none.
  return often === 'always' && slicer === 'snapmaker' ? 'presets' : 'watch';
}

const PRINTER = '--printer 192.168.1.42';

/** What to type for a way, or null when there is nothing to type. */
export function commandFor(way: Way, often: Wishes['often']): string | null {
  const hours = often === 'nights' ? ' --quiet-hours 22:00-07:00' : '';
  switch (way) {
    case 'printer':
      return `hush night ${often === 'always' ? '00:00-24:00' : '22:00-07:00'} ${PRINTER}`;
    case 'watch':
      return `hush watch prints${hours}`;
    case 'relay':
      return `hush relay ${PRINTER}${hours}`;
    default:
      return null;
  }
}
