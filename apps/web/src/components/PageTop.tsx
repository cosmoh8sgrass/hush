import type { ReactNode } from 'react';
import { Landscape } from '../scene/Landscape';

const LOW = { horizon: 0.78, front: 1.08, tall: [0.2, 0.4] } as const;

interface PageTopProps {
  title: string;
  lede: ReactNode;
  /** Goes next to the title when there is room, below it on a phone. */
  children?: ReactNode;
}

/** The head of every page but the first: a strip of the same night the start page opens with. */
export function PageTop({ title, lede, children }: PageTopProps) {
  return (
    <header className={`top on-night${children ? ' top--split' : ''}`}>
      <Landscape level="night" sky="deep" hills={6} lie={LOW} />
      <div className="wrap top__inner">
        <div className="top__text">
          <h1>{title}</h1>
          <p className="lede">{lede}</p>
        </div>
        {children ? <div className="top__side">{children}</div> : null}
      </div>
    </header>
  );
}
