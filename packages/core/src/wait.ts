/**
 * A print that begins by itself later: started on the touchscreen in the evening, it stands still
 * until the morning. That moves the one loud part Hush cannot make quiet, the printer's start
 * routine, out of the night, and the start on the touchscreen keeps its filament mapping.
 *
 * What holds it is a row of short dwells in front of the file's first command. klippy takes a
 * cancel or a pause between two lines of a print (`klippy/extras/virtual_sdcard.py`
 * `work_handler`), so with one long dwell the printer would not listen for hours. The heaters go
 * off first, should anything have warmed them up before the file began; the file's own start sets
 * every temperature again.
 */
import { asciiText, ByteWriter, CR, LF } from './gline.js';
import { findHeaderSlot, HEADER_PREFIX, HUSH_FORMAT, HUSH_VERSION, INSERT_SUFFIX } from './marker.js';
import { estimateHeaderLines, readEstimates, retime } from './retime.js';

export const LONGEST_WAIT = 24 * 3600;
/** Seconds of one dwell, and so the longest a cancel is not listened to. */
const DWELL = 5;
/** Seconds between two updates of the time left on the display. */
const TELL_EVERY = 300;
const WAIT_KEY = 'wait_s=';

function lineAt(source: Uint8Array, start: number): { text: string; next: number } {
  const nl = source.indexOf(LF, start);
  let end = nl < 0 ? source.length : nl;
  const next = nl < 0 ? source.length : nl + 1;
  if (end > start && source[end - 1] === CR) end--;
  return { text: asciiText(source, start, end), next };
}

/** Where the first command starts, and where the last line of the `; hush:` block in front of it ends. */
function placesIn(source: Uint8Array): { command: number; headerEnd: number } {
  let headerEnd = -1;
  let pos = 0;
  while (pos < source.length) {
    const { text, next } = lineAt(source, pos);
    // A byte-order mark is not a command.
    const line = (pos === 0 ? text.replace(/^[^\x20-\x7e]+/, '') : text).trim();
    if (line !== '' && !line.startsWith(';')) break;
    if (line.startsWith(HEADER_PREFIX)) headerEnd = next;
    pos = next;
  }
  return { command: pos, headerEnd };
}

function left(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** `SET_DISPLAY_TEXT` and not `M117`, which would show the undo mark at the end of the line too. */
function waitLines(seconds: number, printSeconds: number): string[] {
  const lines = ['TURN_OFF_HEATERS'];
  for (let done = 0; done < seconds; done += DWELL) {
    if (done % TELL_EVERY === 0) {
      const rest = seconds - done;
      lines.push(`SET_DISPLAY_TEXT MSG="Hush: the print begins in ${left(rest)}"`, `M73 P0 R${Math.round((rest + printSeconds) / 60)}`);
    }
    lines.push(`G4 P${Math.round(Math.min(DWELL, seconds - done) * 1000)}`);
  }
  lines.push('SET_DISPLAY_TEXT');
  return lines;
}

/**
 * The same print with `seconds` of standing still in front of it, counted from the moment it is
 * started. Takes a sliced file or one from Hush; `printSeconds` is how long the print itself is
 * predicted to take. `unhush` takes the wait out again.
 */
export function withWait(source: Uint8Array, seconds: number, printSeconds: number): Uint8Array {
  if (!(seconds > 0 && seconds <= LONGEST_WAIT)) throw new RangeError(`A print can wait for up to ${LONGEST_WAIT / 3600} hours.`);
  if (waitOf(source) !== null) throw new Error('This print waits already. Restore the sliced file first.');
  const whole = Math.round(seconds);
  const slot = findHeaderSlot(source);
  const { command, headerEnd } = placesIn(source);
  const firstLf = source.indexOf(LF);
  const eol = firstLf > 0 && source[firstLf - 1] === CR ? '\r\n' : '\n';
  const header = [`${WAIT_KEY}${whole} the print stands still this long before its first command`];
  if (!slot.hushed) {
    header.unshift(`version=${HUSH_VERSION} format=${HUSH_FORMAT}`, 'each added line ends with "; hush+"');
    header.push(...estimateHeaderLines(readEstimates(source)));
  }
  const headerAt = slot.hushed && headerEnd >= 0 ? headerEnd : slot.insertAt;

  const out = new ByteWriter(source.length + whole * 5 + 4096);
  out.copy(source, 0, headerAt);
  for (const line of header) out.text(`${HEADER_PREFIX} ${line}${eol}`);
  out.copy(source, headerAt, command);
  for (const line of waitLines(whole, printSeconds)) out.text(line + INSERT_SUFFIX + eol);
  out.copy(source, command, source.length);
  return retime(out.finish(), [], whole + printSeconds).output;
}

/** Seconds a file stands still before its first command because Hush made it wait, or null. */
export function waitOf(source: Uint8Array): number | null {
  let pos = 0;
  while (pos < source.length) {
    const { text, next } = lineAt(source, pos);
    if (text.trim() !== '' && !text.startsWith(';')) return null;
    if (text.startsWith(HEADER_PREFIX)) {
      const said = text.slice(HEADER_PREFIX.length).trim();
      if (said.startsWith(WAIT_KEY)) return Number.parseInt(said.slice(WAIT_KEY.length), 10);
    }
    pos = next;
  }
  return null;
}
