import { useCallback, useEffect, useRef, useState } from 'react';
import { printerNow, type PrinterNow } from '@u1-hush/printer';

/** One small question every five seconds, which is less than the printer's own web page asks. */
const EVERY_MS = 5_000;
/** After no answer: the printer may be restarting, or off for the night. */
const TROUBLE_MS = 15_000;

export interface Now {
  now: PrinterNow | null;
  /** Why there is no fresh answer. `now` is then the last one there was. */
  trouble: string | null;
  /** Show a newer answer that came another way. */
  put: (now: PrinterNow) => void;
}

/** What the printer does, asked again and again while the page is in view and not at all while it is not. */
export function useNow(base: string | null): Now {
  const [state, setState] = useState<Pick<Now, 'now' | 'trouble'>>({ now: null, trouble: null });
  const latest = useRef(0);
  const put = useCallback((now: PrinterNow) => {
    latest.current += 1;
    setState({ now, trouble: null });
  }, []);

  useEffect(() => {
    setState({ now: null, trouble: null });
    if (base === null) return;
    let live = true;
    let asking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      clearTimeout(timer);
      if (asking) return;
      asking = true;
      let wait = EVERY_MS;
      // An answer that was on its way while a button was pressed shows the time before it.
      const mine = latest.current;
      try {
        const now = await printerNow(base);
        if (live && mine === latest.current) setState({ now, trouble: null });
      } catch (error) {
        wait = TROUBLE_MS;
        if (live) setState((old) => ({ ...old, trouble: error instanceof Error ? error.message : String(error) }));
      }
      asking = false;
      if (live && !document.hidden) timer = setTimeout(() => void ask(), wait);
    };
    const seen = (): void => {
      if (document.hidden) clearTimeout(timer);
      else void ask();
    };
    document.addEventListener('visibilitychange', seen);
    seen();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [base]);

  return { ...state, put };
}
