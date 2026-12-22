/**
 * Whether a print is all there. A copy that was interrupted, or a disk that was full, leaves a file
 * that loads and prints and then stops with the heaters on, because the lines that switch them off
 * are the last ones. Orca puts a mark on both sides of the print, and then the second is missing.
 */
const BODY_START = '; EXECUTABLE_BLOCK_START';
const BODY_END = '; EXECUTABLE_BLOCK_END';
const SEMICOLON = 59;

export const BREAKS_OFF = 'This print is not complete: the file breaks off before the lines that end the print and switch the heaters off. Export it again, or copy it again.';

function isAt(gcode: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (gcode[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

export function breaksOff(gcode: Uint8Array): boolean {
  // The end mark is close to the end of a whole file, the start mark close to the beginning of any.
  for (let at = gcode.lastIndexOf(SEMICOLON); at >= 0; at = at === 0 ? -1 : gcode.lastIndexOf(SEMICOLON, at - 1)) if (isAt(gcode, at, BODY_END)) return false;
  for (let at = gcode.indexOf(SEMICOLON); at >= 0; at = gcode.indexOf(SEMICOLON, at + 1)) if (isAt(gcode, at, BODY_START)) return true;
  return false;
}
