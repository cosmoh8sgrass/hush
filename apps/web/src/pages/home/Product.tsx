import type { ReactNode } from 'react';
import { REPO_URL } from '../../components/Chrome';
import { ArrowRightIcon } from '../../components/icons';
import { useLinkLanguage, useTexts } from '../../i18n/language';
import { PATHS } from '../../lib/route';
import { Landscape } from '../../scene/Landscape';
import follow from './product/follow.webp';
import nightLog from './product/night-log.webp';
import printerPhone from './product/printer-phone.webp';
import printer from './product/printer.webp';
import resultPhone from './product/result-phone.webp';
import result from './product/result.webp';
import terminal from './product/terminal.json';

/*
 * What Hush looks like in use. Every picture is a photograph of the product, made by
 * docs/media/make-product.ts, and so is every line in the terminal.
 */

const RESULT_LIE = { horizon: 0.7, front: 1.04, tall: [0.1, 0.24] } as const;
const PHONE_LIE = { horizon: 0.82, front: 1.04, tall: [0.08, 0.2] } as const;

function More({ href, children }: { href: string; children: ReactNode }) {
  const langOf = useLinkLanguage();
  return (
    <a className="more" href={href} hrefLang={langOf(href)} rel={href.startsWith('#') ? undefined : 'noreferrer'}>
      {children} <ArrowRightIcon size={16} />
    </a>
  );
}

/** The wide picture, or on a phone the same page as it looks there. Sizes in CSS pixels. */
function Shot({ src, size, phone, phoneSize, alt }: { src: string; size: [number, number]; phone: string; phoneSize: [number, number]; alt: string }) {
  return (
    <picture>
      <source media="(max-width: 640px)" srcSet={phone} width={phoneSize[0]} height={phoneSize[1]} />
      <img src={src} width={size[0]} height={size[1]} alt={alt} loading="lazy" decoding="async" />
    </picture>
  );
}

export function Result() {
  const { result: t } = useTexts();
  const langOf = useLinkLanguage();
  return (
    <section className="show on-night" aria-labelledby="result-title">
      <Landscape level="night" sky="dusk" hills={8} lie={RESULT_LIE} />
      <div className="wrap show__inner">
        <div className="section-head">
          <h2 id="result-title">{t.title}</h2>
          <p>{t.lede}</p>
          <a className="button button--light" href={`#${PATHS.quiet}`} hrefLang={langOf(`#${PATHS.quiet}`)}>
            {t.more} <ArrowRightIcon size={16} />
          </a>
        </div>
        <div className="shot shot--result">
          <Shot src={result} size={[1240, 648]} phone={resultPhone} phoneSize={[390, 700]} alt={t.picture} />
        </div>
      </div>
    </section>
  );
}

export function OnPrinter() {
  const { printer: t } = useTexts();
  return (
    <section className="band" aria-labelledby="printer-title">
      <div className="wrap beside">
        <div className="section-head">
          <h2 id="printer-title">{t.title}</h2>
          <p>{t.lede}</p>
          <More href={`#${PATHS.printer}`}>{t.more}</More>
        </div>
        <figure className="shot shot--printer">
          <Shot src={printer} size={[760, 514]} phone={printerPhone} phoneSize={[350, 723]} alt={t.picture} />
          <figcaption>{t.caption}</figcaption>
        </figure>
      </div>
    </section>
  );
}

function Phone({ src, title, text, picture, caption }: { src: string; title: string; text: string; picture: string; caption?: string }) {
  return (
    <figure className="bedside">
      <div className="phone">
        <img src={src} width={390} height={844} alt={picture} loading="lazy" decoding="async" />
      </div>
      <figcaption>
        <h3>{title}</h3>
        <p>{text}</p>
        {caption ? <p className="bedside__small">{caption}</p> : null}
      </figcaption>
    </figure>
  );
}

export function InBed() {
  const { phone: t } = useTexts();
  return (
    <section className="show show--phones on-night" aria-labelledby="phone-title">
      <Landscape level="night" sky="deep" hills={8} lie={PHONE_LIE} />
      <div className="wrap show__inner">
        <h2 id="phone-title">{t.title}</h2>
        <div className="bedsides">
          <Phone src={follow} {...t.follow} />
          <Phone src={nightLog} {...t.log} />
        </div>
      </div>
    </section>
  );
}

const REST = {
  presets: `${REPO_URL}/blob/main/presets/README.md`,
  own: `#${PATHS.quiet}`,
  time: `#${PATHS.quiet}`,
  start: `#${PATHS.quiet}`,
  undo: `#${PATHS.proof}`,
  home: `${REPO_URL}/blob/main/docs/SMART-HOME.md`,
  share: `#${PATHS.quiet}`,
  offline: null,
} as const;

export function ByItself() {
  const { terminal: t, rest } = useTexts();
  const langOf = useLinkLanguage();
  return (
    <section className="band" aria-labelledby="terminal-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="terminal-title">{t.title}</h2>
          <p>{t.lede}</p>
        </div>
        <figure className="terminal on-night" aria-label={t.label} lang="en">
          <p className="terminal__typed">
            <span aria-hidden="true">$ </span>
            {terminal.command}
          </p>
          {terminal.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </figure>
        <p className="terminal__more">
          <More href={`${REPO_URL}/tree/main/packages/cli`}>{t.more}</More>
        </p>

        <h3 className="rest__title">{rest.title}</h3>
        <ul className="rest">
          {(Object.keys(REST) as Array<keyof typeof REST>).map((key) => {
            const [name, text] = rest[key];
            const href = REST[key];
            return (
              <li key={key}>
                <h4>
                  {href ? (
                    <a href={href} hrefLang={langOf(href)} rel={href.startsWith('#') ? undefined : 'noreferrer'}>
                      {name}
                    </a>
                  ) : (
                    name
                  )}
                </h4>
                <p>{text}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
