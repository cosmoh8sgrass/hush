import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { qrSegments } from './QrCode';

const LINK = 'https://example.test/#/meter?plan=';
const PLAN = `H1-0.2-${Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? '02V' : '13G')).join('.')}`;

function moduleCount(segments: ReturnType<typeof qrSegments>): number {
  const code = qrcode(0, 'M');
  for (const segment of segments) code.addData(segment.data, segment.mode);
  code.make();
  return code.getModuleCount();
}

describe('qrSegments', () => {
  it('splits a meter link into its address and its plan', () => {
    expect(qrSegments(LINK + PLAN)).toEqual([
      { data: LINK, mode: 'Byte' },
      { data: PLAN, mode: 'Alphanumeric' },
    ]);
  });

  it('loses nothing in the split', () => {
    const text = LINK + PLAN;
    expect(qrSegments(text).map((s) => s.data).join('')).toBe(text);
  });

  it('makes a smaller code than writing the whole link as bytes', () => {
    const text = LINK + PLAN;
    expect(moduleCount(qrSegments(text))).toBeLessThan(moduleCount([{ data: text, mode: 'Byte' }]));
  });

  it('leaves ordinary text as one segment', () => {
    expect(qrSegments('https://example.test/#/meter')).toEqual([{ data: 'https://example.test/#/meter', mode: 'Byte' }]);
    expect(qrSegments(`${LINK}H1-0-0A`)).toEqual([{ data: `${LINK}H1-0-0A`, mode: 'Byte' }]);
  });
});
