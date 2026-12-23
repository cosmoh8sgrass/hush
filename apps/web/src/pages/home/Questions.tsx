import type { ReactNode } from 'react';
import { REPO_URL } from '../../components/Chrome';
import { EVIDENCE } from '../../lib/evidence';
import { formatPercent } from '../../lib/format';
import { PATHS } from '../../lib/route';
import data from '../../scene/ridges.json';

const slower = (level: 'evening' | 'night' | 'silent'): string => {
  const fourColour = data.seconds[level] / data.seconds.normal - 1;
  return `${formatPercent(fourColour * 100)} to ${formatPercent(data.slowdown[level] * 100)}`;
};

const QUESTIONS: ReadonlyArray<{ question: string; answer: ReactNode }> = [
  {
    question: 'How much quieter is it?',
    answer: (
      <>
        Not known yet, so this site gives no number. Hush lowers the speeds and accelerations that make motors whine and frames shake, and{' '}
        <a href={`#${PATHS.how}`}>the page on how it works</a> shows why that should be quieter. The <a href={`#${PATHS.test}`}>test print</a> and a phone will tell you for your
        own printer and room.
      </>
    ),
  },
  {
    question: 'How much longer does a print take?',
    answer: (
      <>
        On this project's two samples, a print that is quiet from start to end takes {slower('evening')} longer at Evening, {slower('night')} at Night and {slower('silent')} at
        Silent. With quiet hours, only the layers inside them are slowed. You see the figure for your own file before you print.
      </>
    ),
  },
  {
    question: 'Do I have to change anything on the printer?',
    answer: 'No. Hush rewrites the sliced file, using commands the stock U1 firmware already has. If you would rather set it once, the printer can also keep night hours itself: see "On the printer".',
  },
  {
    question: 'Firmware 2.2.0 has Motor Vibration Compensation. Do I still need Hush?',
    answer: (
      <>
        Use both. Snapmaker's feature corrects the motors' steps, and it is off until you calibrate it. Hush slows the motors, and also softens starts, stops, corners, the bed and
        tool changes. At Night, a print also stays within the speeds the calibration tests. <a href={`#${PATHS.printer}`}>How to switch it on</a>.
      </>
    ),
  },
  {
    question: 'Is my file uploaded?',
    answer:
      "No. It is read and rewritten inside your browser. The site has no server code that could take a file, and its security policy makes your browser block connections to anywhere else.",
  },
  {
    question: 'Will the part look different?',
    answer:
      'Its shape, extrusion and temperatures stay exactly as sliced. A slowed outer wall next to an untouched one can show as a change in sheen, so with quiet hours the outer walls keep their sliced speed unless you turn that off.',
  },
  {
    question: 'Has it run on a real U1?',
    answer: (
      <>
        Not yet. {EVIDENCE.wider.accepted} of {EVIDENCE.wider.runs} quiet files were accepted by Snapmaker's own firmware code on a PC, but nobody has printed one. Stay near the printer for the
        first layers, as with any new file.
      </>
    ),
  },
  {
    question: 'What does it cost?',
    answer: (
      <>
        Nothing. Hush is free software under the GPL.{' '}
        <a href={REPO_URL} rel="noreferrer">
          The source is on GitHub
        </a>
        , with a command-line version for Windows, macOS and Linux.
      </>
    ),
  },
];

export function Questions() {
  return (
    <section className="band" aria-labelledby="questions-title">
      <div className="wrap questions">
        <h2 id="questions-title">Questions</h2>
        <div className="questions__list">
          {QUESTIONS.map((q) => (
            <details key={q.question}>
              <summary>{q.question}</summary>
              <p>{q.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
