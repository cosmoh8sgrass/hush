import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

interface QrCodeProps {
  text: string;
  label: string;
}

/** Smallest drawing, and the least room one module gets: below about 3 px a camera struggles to read a screen. */
const MIN_SIZE = 220;
const MODULE_PX = 3;
/** From this many modules a side, the page says the code is dense and points to the link. */
const DENSE_FROM = 101;

/** Quiet zone in modules. The QR standard asks for four; phone cameras need it on dark pages. */
const QUIET_ZONE = 4;

/** The tail of the text that fits the QR "alphanumeric" set, which packs 5.5 bits a character instead of 8. */
const ALPHANUMERIC_TAIL = /[0-9A-Z $%*+\-./:]+$/;
/** Below this a second segment costs more in headers than it saves. */
const MIN_TAIL = 24;

/**
 * A meter link is a lower-case address followed by a long plan in capitals and digits.
 * Writing the two as separate segments keeps the code a third smaller, so a phone can
 * read it off a screen.
 */
export function qrSegments(text: string): Array<{ data: string; mode: 'Byte' | 'Alphanumeric' }> {
  const tail = ALPHANUMERIC_TAIL.exec(text)?.[0] ?? '';
  if (tail.length < MIN_TAIL) return [{ data: text, mode: 'Byte' }];
  const head = text.slice(0, text.length - tail.length);
  const segments: Array<{ data: string; mode: 'Byte' | 'Alphanumeric' }> = [];
  if (head !== '') segments.push({ data: head, mode: 'Byte' });
  segments.push({ data: tail, mode: 'Alphanumeric' });
  return segments;
}

/**
 * QR code as inline SVG. Always dark on white, whatever the theme: an inverted code is
 * unreadable to many scanners.
 */
export function QrCode({ text, label }: QrCodeProps) {
  const drawing = useMemo(() => {
    try {
      const code = qrcode(0, 'M');
      for (const segment of qrSegments(text)) code.addData(segment.data, segment.mode);
      code.make();
      const count = code.getModuleCount();
      let path = '';
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (code.isDark(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
        }
      }
      return { path, span: count + QUIET_ZONE * 2, dense: count >= DENSE_FROM };
    } catch {
      // The library throws when the text is too long for any QR version.
      return null;
    }
  }, [text]);

  if (!drawing) {
    return <p className="qr__fallback">This plan is too long for a QR code. Use the link instead.</p>;
  }
  const size = Math.max(MIN_SIZE, drawing.span * MODULE_PX);
  return (
    <>
      <svg
        className="qr"
        width={size}
        height={size}
        viewBox={`0 0 ${drawing.span} ${drawing.span}`}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect width={drawing.span} height={drawing.span} fill="#ffffff" />
        <path d={drawing.path} fill="#000000" />
      </svg>
      {drawing.dense ? (
        <p className="qr__fallback">
          A long schedule makes a dense code. If your phone cannot read it, copy the link, or use longer blocks.
        </p>
      ) : null}
    </>
  );
}
