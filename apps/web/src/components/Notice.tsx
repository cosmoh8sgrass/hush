import type { ReactNode } from 'react';
import { CheckIcon, ErrorIcon, InfoIcon, WarningIcon } from './icons';

type Tone = 'info' | 'warning' | 'error' | 'good';

const ICONS: Record<Tone, typeof InfoIcon> = {
  info: InfoIcon,
  warning: WarningIcon,
  error: ErrorIcon,
  good: CheckIcon,
};

const TONE_WORD: Record<Tone, string> = {
  info: 'Note',
  warning: 'Warning',
  error: 'Error',
  good: 'OK',
};

interface NoticeProps {
  tone: Tone;
  title?: string;
  children?: ReactNode;
  /** Announce to screen readers when it appears. Errors are announced by default. */
  live?: boolean;
  action?: ReactNode;
}

/** A status message. The icon and its hidden word carry the tone, so colour is never the only cue. */
export function Notice({ tone, title, children, live, action }: NoticeProps) {
  const IconFor = ICONS[tone];
  const announce = live ?? tone === 'error';
  return (
    <div className={`notice notice--${tone}`} role={announce ? (tone === 'error' ? 'alert' : 'status') : undefined}>
      <span className="notice__icon">
        <IconFor size={20} />
        <span className="sr-only">{TONE_WORD[tone]}: </span>
      </span>
      <div className="notice__body">
        {title ? <p className="notice__title">{title}</p> : null}
        {children ? <div className="notice__text">{children}</div> : null}
      </div>
      {action ? <div className="notice__action">{action}</div> : null}
    </div>
  );
}
