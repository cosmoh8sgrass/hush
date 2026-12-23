import { ArrowRightIcon } from '../components/icons';
import { modeLink } from './modes';

interface Card {
  mode: Parameters<typeof modeLink>[0];
  title: string;
  takes: string;
  text: string;
}

const CARDS: readonly Card[] = [
  {
    mode: 'quick',
    title: 'Quick test',
    takes: 'About 7 minutes, during a print',
    text: 'Switch the printer between normal and quiet yourself while the phone listens. Works with nothing installed on the printer.',
  },
  {
    mode: 'ab',
    title: 'A/B test print',
    takes: 'About half an hour, one tap',
    text: 'The firmest answer. One print switches by itself, and its link opens this page with the schedule. Ready-made, or from a print of your own.',
  },
  {
    mode: 'speeds',
    title: 'Speed check',
    takes: 'About 4 minutes, no filament',
    text: 'The empty toolhead drives one speed after another. See which speeds are loud on your own printer, and take the best one along as your limit.',
  },
  {
    mode: 'night',
    title: 'Night log',
    takes: 'All night, phone by your bed',
    text: 'In the morning, see when it was loud, what stood out, and which layer was printing then.',
  },
  {
    mode: 'compare',
    title: 'Compare two prints',
    takes: 'A few minutes of each',
    text: 'Two recordings from two prints, or two saved files. Rougher: anything else that changed in between counts too.',
  },
];

/** What the meter can find out, with what each costs the owner. */
export function ModeCards() {
  return (
    <nav className="hm-modes" aria-label="What to measure">
      {CARDS.map((card) => (
        <a key={card.title} className="hm-mode" href={modeLink(card.mode)}>
          <strong>{card.title}</strong>
          <span className="hm-mode__takes">{card.takes}</span>
          <span>{card.text}</span>
          <ArrowRightIcon size={20} />
        </a>
      ))}
    </nav>
  );
}
