import { useEffect, useRef } from 'react';
import { formatClock, runtimeUtcOffset } from '../lib/format';
import { useNow } from '../lib/hooks';

/**
 * A black page with a dim clock, because the screen has to stay on for the phone to listen. A
 * page cannot turn the backlight down, but on an OLED screen black pixels are off.
 */
export function Bedside({ onLeave }: { onLeave: () => void }) {
  const now = useNow(5000);
  const button = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    button.current?.focus();
    // Hides the bright status bar where the browser can. An iPhone cannot, and the page is as dark without it.
    const page = document.documentElement;
    void page.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => undefined);
    const { overflow } = page.style;
    page.style.overflow = 'hidden';
    return () => {
      page.style.overflow = overflow;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
  // The clock moves every minute, so that no pixel stays lit all night.
  const minute = Math.floor(now / 60_000);
  return (
    <button ref={button} type="button" className="hm-bedside" onClick={onLeave} aria-label="The meter is listening. Tap to bring the page back.">
      <span style={{ transform: `translate(${((minute * 7) % 40) - 20}px, ${((minute * 11) % 160) - 80}px)` }}>
        <span className="hm-bedside__clock hm-num">{formatClock(now, runtimeUtcOffset(now))}</span>
        <span>Listening. Tap for the page.</span>
      </span>
    </button>
  );
}
