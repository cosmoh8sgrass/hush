import type { ReactNode } from 'react';
import { REPO_URL } from '../../components/Chrome';
import type { LinkTo } from '../../i18n/en';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { EVIDENCE } from '../../lib/evidence';
import { PATHS } from '../../lib/route';
import data from '../../scene/ridges.json';
import ways from '../compare/ways.json';

const {
  stock,
  slider: { 50: half },
} = ways.one;

export function Questions() {
  const {
    questions: { title, list },
    percent,
  } = useTexts();
  const langOf = useLinkLanguage();
  const linkTo =
    (href: string): LinkTo =>
    (words) => (
      <a href={href} hrefLang={langOf(href)} rel={href.startsWith('#') ? undefined : 'noreferrer'}>
        {words}
      </a>
    );
  const [how, test, printer] = [linkTo(`#${PATHS.how}`), linkTo(`#${PATHS.test}`), linkTo(`#${PATHS.printer}`)];
  /** From the four-colour sample to the one-colour one. */
  const slower = (level: 'evening' | 'night' | 'silent'): string =>
    list.longer.range(percent((data.seconds[level] / data.seconds.normal - 1) * 100), percent(data.slowdown[level] * 100));

  const questions: Array<[question: string, answer: ReactNode]> = [
    [list.quieter.question, list.quieter.answer(how, test)],
    [list.longer.question, list.longer.answer(slower('evening'), slower('night'), slower('silent'))],
    [
      list.slider.question,
      list.slider.answer(percent((half.time / stock.time - 1) * 100), percent((half.jolts / stock.jolts) * 100), linkTo(`#${PATHS.compare}`)),
    ],
    [list.printer.question, list.printer.answer(printer)],
    [list.compensation.question, list.compensation.answer(printer)],
    [list.uploaded.question, list.uploaded.answer],
    [list.look.question, list.look.answer],
    [list.real.question, list.real.answer(EVIDENCE.wider.accepted, EVIDENCE.wider.runs)],
    [list.cost.question, list.cost.answer(linkTo(REPO_URL))],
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
