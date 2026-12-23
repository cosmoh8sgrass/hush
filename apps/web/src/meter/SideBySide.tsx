import type { Row, SideBySide } from './history';

/** What two earlier measurements say together. */
export function SideBySideView({ sides }: { sides: SideBySide }) {
  return (
    <div className="hm-sides" data-compared>
      <p className="hm-sides__figures">
        <strong>{sides.figures}</strong>
      </p>
      {sides.caution ? <p>{sides.caution}</p> : null}
      {sides.levels.length > 0 ? (
        <>
          <h3>How loud each was</h3>
          {sides.levels.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </>
      ) : null}
      <SidesTable rows={sides.rows} />
    </div>
  );
}

export function SidesTable({ rows }: { rows: readonly Row[] }) {
  return (
    <table className="hm-sides__table">
      <caption className="sr-only">The two measurements next to each other</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">First</th>
          <th scope="col">Second</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className={row.differs ? 'is-different' : undefined}>
            <th scope="row">
              {row.label}
              {row.differs ? <span className="hm-sides__mark">different</span> : null}
            </th>
            <td>{row.first}</td>
            <td>{row.second}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
