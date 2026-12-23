import type { ComparedRow } from '@u1-hush/core';
import type { CSSProperties } from 'react';

/** The colour of the first file and of the second, everywhere on this page. */
export const Swatch = ({ side }: { side: number }) => <span className={`legend__swatch two__fill--${side}`} aria-hidden="true" />;

interface PairBarsProps {
  title: string;
  names: readonly [string, string];
  rows: readonly ComparedRow[];
  /** One scale for all rows, where they count the same thing. */
  shared?: boolean;
}

/** Each figure as two bars, one under the other. */
export function PairBars({ title, names, rows, shared = false }: PairBarsProps) {
  const most = Math.max(...rows.flatMap(({ values }) => values));
  return (
    <table className="pair-bars">
      <caption className="sr-only">{title}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">What</th>
          <th scope="col">
            {names[0]}, then {names[1]}
          </th>
          <th scope="col">Difference</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ id, label, values, texts, difference }) => (
          <tr key={id}>
            <th scope="row">{unbroken(label.charAt(0).toUpperCase() + label.slice(1))}</th>
            <td className="pair-bars__both">
              {names.map((name, side) => (
                <div key={side}>
                  <span className={`pair-bars__bar two__fill--${side}`} style={{ '--share': (values[side] as number) / (shared ? most : Math.max(...values)) } as CSSProperties} aria-hidden="true" />
                  <span className="sr-only">{name}: </span>
                  <span>{texts[side]}</span>
                </div>
              ))}
            </td>
            <td className="pair-bars__change">{signed(difference)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Keeps "12 %" and "200 mm/s" on one line. */
export const unbroken = (words: string): string => words.replace(/(\d) (?=(%|mm\/s|h|min|s|g)(?![a-z]))/g, '$1\u00a0');

/** With a real minus, which a terminal may not have. */
const signed = (difference: string): string => difference.replace(/(^|\()-/g, '$1−');

export function EveryFigure({ names, rows }: { names: readonly [string, string]; rows: readonly ComparedRow[] }) {
  return (
    <div className="table-scroll">
      <table className="data-table stack-table two__all">
        <caption className="sr-only">Every figure of both files</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">What</span>
            </th>
            {names.map((name, side) => (
              <th key={side} scope="col" className="num">
                {name}
              </th>
            ))}
            <th scope="col" className="num">
              Difference
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, label, part, texts, difference }) => (
            <tr key={id} className={part ? 'two__part' : undefined}>
              <th scope="row">{label}</th>
              {texts.map((text, side) => (
                <td key={side} className="num" data-label={names[side]}>
                  {text}
                </td>
              ))}
              <td className="num" data-label="Difference">
                {signed(difference)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
