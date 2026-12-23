import { useEffect, useId, useRef, useState } from 'react';
import { REPO_URL } from '../../components/Chrome';
import { CodeBlock } from '../../components/CodeBlock';
import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { useRoute } from '../../lib/hooks';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import { commandFor, wayFor, type Way, type Wishes } from './ways';

const LIE = { horizon: 0.86, front: 1.05, tall: [0.06, 0.16] } as const;
const CLI = `${REPO_URL}/tree/main/packages/cli#install`;

const WAYS: Record<Way, { go: string; /** The step that the command belongs to. */ typed?: number }> = {
  page: { go: `#${PATHS.quiet}` },
  printer: { go: `#${PATHS.printer}`, typed: 1 },
  watch: { go: `#${PATHS.quiet}`, typed: 1 },
  relay: { go: CLI, typed: 0 },
  // The level that is quiet without doubling a print. The other two are on the tool page.
  presets: { go: './presets/hush-night-snapmaker-orca.zip' },
};

function Ask<T extends string | boolean>({ question, hint, options, value, onChange }: { question: string; hint?: string; options: Array<[T, string]>; value: T; onChange: (value: T) => void }) {
  const name = useId();
  return (
    <fieldset className="ask">
      <legend>{question}</legend>
      <div className="ask__options">
        {options.map(([option, label]) => (
          <label key={String(option)}>
            <input className="sr-only" type="radio" name={name} checked={value === option} onChange={() => onChange(option)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      {hint ? <p className="ask__hint">{hint}</p> : null}
    </fieldset>
  );
}

/** Two or three questions, one answer with its first step. The answer is there from the start, so nobody has to finish a form. */
export function Chooser() {
  const { chooser: t } = useTexts();
  const langOf = useLinkLanguage();
  const [wishes, setWishes] = useState<Wishes>({ often: 'once', onPrinter: true, slicer: 'snapmaker' });
  const wish = (part: Partial<Wishes>): void => setWishes({ ...wishes, ...part });
  const { often, onPrinter, slicer } = wishes;
  const way = wayFor(wishes);
  const command = commandFor(way, often);
  const { go, typed } = WAYS[way];
  const words = t.ways[way];
  const away = !go.startsWith('#');

  // "#/?ways" leads here from the README. After the paint, because a new page is first shown from its top.
  const title = useRef<HTMLHeadingElement>(null);
  const wanted = useRoute().query['ways'] !== undefined;
  useEffect(() => {
    if (!wanted) return;
    const painted = requestAnimationFrame(() => title.current?.scrollIntoView());
    return () => cancelAnimationFrame(painted);
  }, [wanted]);

  return (
    <section className="band" aria-labelledby="chooser-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="chooser-title" ref={title}>{t.title}</h2>
          <p>{t.lede}</p>
        </div>
        <div className="chooser">
          <div className="chooser__asks">
            <Ask
              question={t.often.ask}
              options={[
                ['once', t.often.once],
                ['nights', t.often.nights],
                ['always', t.often.always],
              ]}
              value={often}
              onChange={(value) => wish({ often: value })}
            />
            {often === 'once' ? null : (
              <Ask
                question={t.onPrinter.ask}
                hint={t.onPrinter.hint}
                options={[
                  [true, t.onPrinter.yes],
                  [false, t.onPrinter.no],
                ]}
                value={onPrinter}
                onChange={(value) => wish({ onPrinter: value })}
              />
            )}
            {often === 'once' || onPrinter ? null : (
              <Ask
                question={t.slicer.ask}
                options={[
                  ['snapmaker', 'Snapmaker Orca'],
                  ['orca', 'OrcaSlicer'],
                  ['other', t.slicer.other],
                ]}
                value={slicer}
                onChange={(value) => wish({ slicer: value })}
              />
            )}
          </div>
          <div className="chooser__answer on-night">
            <Landscape level="night" sky="deep" hills={5} lie={LIE} />
            <div className="chooser__text">
              <div role="status">
                <h3>{words.title}</h3>
              </div>
              <ol>
                {words.steps.map((step, i) => (
                  <li key={step}>
                    {step}
                    {command && typed === i ? <CodeBlock lines={[command]} label={t.command} words={t.copying} /> : null}
                  </li>
                ))}
              </ol>
              <p className="chooser__note">{words.note}</p>
              <p className="chooser__go">
                <a className="button button--light button--large" href={go} hrefLang={way === 'presets' ? undefined : langOf(go)} rel={away ? 'noreferrer' : undefined} download={way === 'presets' ? '' : undefined}>
                  {words.go} <ArrowRightIcon size={18} />
                </a>
                {command && go !== CLI ? (
                  <a className="more" href={CLI} hrefLang={langOf(CLI)} rel="noreferrer">
                    {t.download} <ArrowRightIcon size={16} />
                  </a>
                ) : null}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
