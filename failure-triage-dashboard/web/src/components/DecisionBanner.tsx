import { decisionLabel, type Assessment } from '../api';
import { explanationParagraphs, manuallyVerifiedNote, type CriterionResult, type DecisionGroup } from '../../../contracts/domain';
import { FinalOutcomePie } from './FinalOutcomePie';

export function DecisionBanner({ a }: { a: Assessment }) {
  const d = a.decision;
  const verifiedNote = manuallyVerifiedNote(a.failures);
  return (
    <section className={`card decision decision-${d.decision}`} data-testid="decision-banner">
      <div className="decision-main">
        <div className="decision-badge">{decisionLabel(d.decision)}</div>
        <div className="decision-meta">
          <h2>
            Release {a.execution.release} <span className="muted">· build {a.execution.build} · {a.execution.environment}</span>
          </h2>
          <div className="risk">
            <span>Risk score</span>
            <div className="riskbar">
              <div className={`riskfill risk-${d.riskLevel}`} style={{ width: `${d.riskScore}%` }} />
            </div>
            <strong>
              {d.riskScore}/100 · {d.riskLevel}
            </strong>
          </div>
        </div>
        <FinalOutcomePie a={a} />
      </div>
      <div className="decision-cols">
        <div>
          <h3>Key release blockers</h3>
          <GroupList groups={d.blockerGroups} lines={d.blockers} testId="blockers" />
        </div>
        <div>
          <h3>Outstanding validation / approvals</h3>
          <GroupList groups={d.outstandingGroups} lines={d.outstandingValidations} testId="outstanding" />
        </div>
        <div>
          <h3>Accepted risks (waivers)</h3>
          {d.acceptedRisks.length ? <ul>{d.acceptedRisks.map((b) => <li key={b}>{b}</li>)}</ul> : <p className="muted">None</p>}
        </div>
      </div>
      <details className="explanation">
        <summary>Decision explanation</summary>
        <ul>
          {explanationParagraphs(d.explanation).map((p, i) =>
            CRITERIA_LINE.test(p) && d.criteria.some((c) => !c.passed) ? (
              <li key={i}>
                <span className="criteria-hover" title={failedCriteriaTitle(d.criteria)} tabIndex={0} data-testid="failed-criteria">{p}</span>
              </li>
            ) : (
              <li key={i}>{p}</li>
            ),
          )}
          {verifiedNote && <li data-testid="manually-verified-note">{verifiedNote}</li>}
        </ul>
      </details>
    </section>
  );
}

const CRITERIA_LINE = /release criteria failed/;

/** Hover text for "n of m release criteria failed": each failed criterion with its outcome and what failed. */
export function failedCriteriaTitle(criteria: CriterionResult[]): string {
  const failed = criteria.filter((c) => !c.passed);
  return ['Failed release criteria:', ...failed.map((c) => `• ${decisionLabel(c.outcomeIfFailed)} ·${c.name}: ${c.details}`)].join('\n');
}

/**
 * One line per reason with the test case (or Jira) IDs it applies to; hovering an ID shows the test case name / defect
 * summary. Assessments saved before the grouping only have the text lines.
 */
function GroupList({ groups, lines, testId }: { groups?: DecisionGroup[]; lines: string[]; testId: string }) {
  if (!groups) return lines.length ? <ul>{lines.map((b) => <li key={b}>{b}</li>)}</ul> : <p className="muted">None</p>;
  if (!groups.length) return <p className="muted">None</p>;
  return (
    <ul data-testid={testId}>
      {groups.map((g) => (
        <li key={g.reason}>
          {g.reason}
          {g.items.length > 0 && (
            <>
              :{' '}
              {g.items.map((item, i) => (
                <span key={item.id}>
                  {i > 0 && ', '}
                  {item.url ? (
                    <a className="group-id" href={item.url} target="_blank" rel="noreferrer" title={item.title}>{item.id}</a>
                  ) : (
                    <span className="group-id" title={item.title} tabIndex={0}>{item.id}</span>
                  )}
                </span>
              ))}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
