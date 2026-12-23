import type { ReactNode } from 'react';
import { usePart } from '../language';
import { CommonContext } from '.';
import { en } from './en';

/** For a page whose own words are few: the components it shares with others speak the reader's language too. */
export function InCommon({ children }: { children: ReactNode }) {
  return <CommonContext value={usePart('common') ?? en}>{children}</CommonContext>;
}
