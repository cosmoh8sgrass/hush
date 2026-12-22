/** What Hush changed in a stretch of a file it wrote, line by line, read from the marks alone. */
import { AX_F, asciiText, CR, K_MOVE, LF, LineParser, S_F } from './gline.js';
import { CHANGE_MARK, INSERT_SUFFIX, RECORDS } from './marker.js';
import { unhush } from './unhush.js';

export interface LineEdit {
  /** 1-based, in the quiet file. */
  line: number;
  /** The line as sliced. Null for one Hush added. */
  sliced: string | null;
  /** The line as it is now, without its mark. */
  quiet: string;
  /** Feed rate the sliced file has in force after this line, mm/min. Null while the stretch has not set one. */
  slicedFeed: number | null;
}

/** The changed and added lines among bytes `start` to `end` of a quiet file. `firstLine` is the number of the first of them. */
export function lineEdits(quiet: Uint8Array, start: number, end: number, firstLine: number): LineEdit[] {
  const out: LineEdit[] = [];
  const P = new LineParser();
  let slicedFeed: number | null = null;
  const feedOf = (bytes: Uint8Array, from: number, to: number): void => {
    if (P.parse(bytes, from, to) === K_MOVE && P.axes & AX_F) slicedFeed = P.val[S_F] as number;
  };
  let line = firstLine;
  for (let pos = start; pos < end; line++) {
    const nl = quiet.indexOf(LF, pos);
    const next = nl < 0 || nl >= end ? end : nl + 1;
    let le = nl < 0 || nl >= end ? end : nl;
    if (le > pos && quiet[le - 1] === CR) le--;
    const text = asciiText(quiet, pos, le);
    const mark = text.lastIndexOf(CHANGE_MARK);
    if (text.endsWith(INSERT_SUFFIX)) out.push({ line, sliced: null, quiet: text.slice(0, -INSERT_SUFFIX.length), slicedFeed });
    else if (mark >= 0 && RECORDS.test(text.slice(mark + CHANGE_MARK.length))) {
      const sliced = unhush(quiet.subarray(pos, le));
      feedOf(sliced, 0, sliced.length);
      out.push({ line, sliced: asciiText(sliced, 0, sliced.length), quiet: text.slice(0, mark), slicedFeed });
    } else feedOf(quiet, pos, le);
    pos = next;
  }
  return out;
}
