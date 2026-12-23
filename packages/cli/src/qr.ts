import qrcode from 'qrcode-generator';

/** Quiet zone in modules. The QR standard asks for four; phone cameras need it against a dark terminal. */
const QUIET_ZONE = 4;

/** Black on white whatever the terminal's colours: many scanners cannot read an inverted code. */
export const COLOURS = '\u001b[38;2;0;0;0;48;2;255;255;255m';
export const RESET = '\u001b[0m';

/**
 * The text as a QR code for a terminal, two module rows per text row using half blocks.
 * Returns null when the text is too long for any QR version.
 */
export function terminalQr(text: string): string | null {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  try {
    code.make();
  } catch {
    return null;
  }

  const count = code.getModuleCount();
  const span = count + QUIET_ZONE * 2;
  const dark = (row: number, col: number): boolean => {
    const r = row - QUIET_ZONE;
    const c = col - QUIET_ZONE;
    return r >= 0 && c >= 0 && r < count && c < count && code.isDark(r, c);
  };
  const lines: string[] = [];
  for (let row = 0; row < span; row += 2) {
    let line = '';
    for (let col = 0; col < span; col++) {
      const top = dark(row, col);
      const bottom = dark(row + 1, col);
      line += top && bottom ? '\u2588' : top ? '\u2580' : bottom ? '\u2584' : ' ';
    }
    lines.push(`${COLOURS}${line}${RESET}`);
  }
  return lines.join('\n');
}
