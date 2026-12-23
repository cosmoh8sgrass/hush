import { useEffect, useState } from 'react';
import { leftLimits, resetLimits, type LeftLimit, type PrinterNow } from '@u1-hush/printer';
import { CheckIcon } from '../components/icons';
import { formatNumber } from '../lib/format';

/**
 * The quiet limits that a cancelled print left in the printer, and a button that puts the printer's
 * own back. The question goes through the printer's console, so it is asked when something changed
 * and not every five seconds.
 */
export function LeftBehind({ base, now, onChanged }: { base: string; now: PrinterNow; onChanged: () => void }) {
  const [low, setLow] = useState<LeftLimit[]>([]);
  const [work, setWork] = useState<'no' | 'yes' | 'done'>('no');
  const [failed, setFailed] = useState<string | null>(null);
  const { state } = now.print;
  const idle = state !== 'printing' && state !== 'paused' && state !== 'busy';

  useEffect(() => {
    setLow([]);
    if (!idle) {
      setWork('no');
      return;
    }
    let live = true;
    // No answer here is no news: the panel around this says when the printer is gone.
    leftLimits(base).then((left) => live && setLow(left.low), () => undefined);
    return () => {
      live = false;
    };
  }, [base, idle, state, now.limits.velocity]);

  if (!idle || (low.length === 0 && work !== 'done')) return null;
  if (low.length === 0) {
    return (
      <p className="now__left now__left--done" role="status">
        <CheckIcon size={16} /> The printer has its own limits again.
      </p>
    );
  }
  const reset = async (): Promise<void> => {
    if (work === 'yes') return;
    setWork('yes');
    setFailed(null);
    try {
      await resetLimits(base);
      setLow([]);
      setWork('done');
      onChanged();
    } catch (error) {
      setWork('no');
      setFailed(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <div className="now__left" role="status">
      <div>
        <p>
          <strong>The next print would start slowed down.</strong> The printer still has quiet limits, as a cancelled quiet print or a line in the console leaves them.
        </p>
        <p className="muted small">{low.map(({ words, unit, now: is, own }) => `${words} ${formatNumber(is)} instead of ${formatNumber(own)}\u00a0${unit}`).join(', ')}</p>
        {failed === null ? null : <p className="now__failed">{failed}</p>}
      </div>
      <button type="button" className="button" aria-disabled={work === 'yes'} onClick={() => void reset()}>
        Full speed again
      </button>
    </div>
  );
}
