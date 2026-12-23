import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { CommonContext } from '../common';
import { en as commonEnglish, type CommonTexts } from '../common/en';
import { PLAYER_WORDS } from '../../player/MotionPlayer';
import { usePart, useTexts } from '../language';
import { en, type ToolTexts } from './en';

/** The replay has the words of the one on the start page. */
export type ToolWords = CommonTexts & ToolTexts & { player: typeof PLAYER_WORDS };
export const ENGLISH: ToolWords = { ...commonEnglish, ...en, player: PLAYER_WORDS };

const ToolContext = createContext(ENGLISH);
/** The words of the page that quiets a file. Its parts speak English wherever no page around them says otherwise. */
export const useWords = (): ToolWords => useContext(ToolContext);

/** What is inside speaks the reader's language. The texts are here already: the page is fetched together with them. */
export function InTheirLanguage({ children }: { children: ReactNode }) {
  const common = usePart('common') ?? commonEnglish;
  const tool = usePart('tool') ?? en;
  const { player } = useTexts().replay;
  const words = useMemo(() => ({ ...common, ...tool, player }), [common, tool, player]);
  return (
    <CommonContext value={common}>
      <ToolContext value={words}>{children}</ToolContext>
    </CommonContext>
  );
}
