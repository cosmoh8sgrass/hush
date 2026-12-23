import type { ReactNode } from 'react';
import { REPO_URL } from '../../components/Chrome';
import { useTexts } from '../../i18n/language';
import { EVIDENCE } from '../../lib/evidence';
import { PATHS } from '../../lib/route';
import data from '../../scene/ridges.json';

const linkTo = (href: string) =>
  function LinkIn(words: string): ReactNode {
    return (
      <a href={href} rel={href.startsWith('#') ? undefined : 'noreferrer'}>
        {words}
      </a>
    );
  };
const [how, test, printer, source] = [`#${PATHS.how}`, `#${PATHS.test}`, `#${PATHS.printer}`, REPO_URL].map(linkTo) as [LinkIn, LinkIn, LinkIn, LinkIn];
type LinkIn = ReturnType<typeof linkTo>;

export function Questions() {
  const {
    questions: { title, list },
    percent,
  } = useTexts();
  /** From the four-colour sample to the one-colour one. */
  const slower = (level: 'evening' | 'night' | 'silent'): string =>
    list.longer.range(percent((data.seconds[level] / data.seconds.normal - 1) * 100), percent(data.slowdown[level] * 100));

  const questions: Array<[question: string, answer: ReactNode]> = [
    [list.quieter.question, list.quieter.answer(how, test)],
    [list.longer.question, list.longer.answer(slower('evening'), slower('night'), slower('silent'))],
    [list.printer.question, list.printer.answer(printer)],
    [list.compensation.question, list.compensation.answer(printer)],
    [list.uploaded.question, list.uploaded.answer],
    [list.look.question, list.look.answer],
    [list.real.question, list.real.answer(EVIDENCE.wider.accepted, EVIDENCE.wider.runs)],
    [list.cost.question, list.cost.answer(source)],
  ];
  return (
    <section className="band" aria-labelledby="questions-title">
      <div className="wrap questions">
        <h2 id="questions-title">{title}</h2>
        <div className="questions__list">
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
