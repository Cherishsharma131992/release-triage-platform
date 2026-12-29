import type { Assessment } from '../api';
import { donutSegments, finalOutcome, sliceFigure } from '../../../contracts/finalOutcome';

const R = 15.9155; // circumference = 100, so dash lengths are percentages

/** Final outcome of every test case (automation, Playwright MCP, manual verification, waiver, pending), top right of the decision banner. */
export function FinalOutcomePie({ a }: { a: Assessment }) {
  const outcome = finalOutcome(a);
  const segments = donutSegments(outcome);
  return (
    <figure className="outcome-pie" data-testid="final-outcome-pie" aria-label="Final outcome of all test cases">
      <svg viewBox="0 0 42 42" width="132" height="132" role="img">
        <circle cx="21" cy="21" r={R} fill="none" stroke="#e7e7e7" strokeWidth="6" />
        {segments.map((s) => (
          <circle
            key={s.slice.key}
            className="outcome-seg"
            cx="21"
            cy="21"
            r={R}
            fill="none"
            stroke={s.slice.color}
            strokeWidth="6"
            pathLength={100}
            strokeDasharray={s.dashArray}
            strokeDashoffset={s.dashOffset}
            transform="rotate(-90 21 21)"
          >
            <title>
              {s.slice.label}: {sliceFigure(s.slice.count, outcome.total)}
              {s.slice.ids.length ? ` · ${s.slice.ids.join(', ')}` : ''}
            </title>
          </circle>
        ))}
        <text x="21" y="21" textAnchor="middle" className="outcome-total">{outcome.total}</text>
        <text x="21" y="26.5" textAnchor="middle" className="outcome-caption">test cases</text>
      </svg>
      <figcaption>
        <div className="outcome-title">Final outcome</div>
        <ul className="outcome-legend">
          {outcome.slices.map((s) => (
            <li key={s.key} data-testid={`outcome-${s.key}`} title={s.ids.length ? s.ids.join(', ') : undefined}>
              <span className="swatch" style={{ background: s.color }} />
              <span className="outcome-label">{s.label}</span>
              <b>{sliceFigure(s.count, outcome.total)}</b>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
