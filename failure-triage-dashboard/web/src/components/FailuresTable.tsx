import { useEffect, useState } from 'react';
import { canAiReview, canCommentOnJira, canReportBug, displayCategory, pct, needsWaiverDecision, pretty, reviewNeed, reviewState, rowStatus, usesAI, type Assessment, type FailureRecord, type ReviewState, type RowStatus } from '../api';
import type { FailureFilter } from './ClassificationPanel';
import { ManualVerifyToggle } from './ManualVerifyToggle';
import { WaiverForm } from './DefectsPanel';

const matches = (f: FailureRecord, filter: FailureFilter) => {
  const c = f.finalAnalysis.classification;
  const category = displayCategory(f.category);
  switch (filter) {
    case 'ALL': return true;
    case 'GENUINE': return f.potentialGenuineDefect;
    case 'AUTOMATION_FLAKY': return category === 'NEW_NO_JIRA' && ['AUTOMATION_SCRIPT', 'FLAKY', 'TIMING_SYNC'].includes(c);
    case 'ENVIRONMENT': case 'TEST_DATA': case 'INCONCLUSIVE': return category === 'NEW_NO_JIRA' && c === filter;
    default: return category === filter;
  }
};

/** Approved waiver of the row's Jira defect, or the button to record one. */
function WaiverCell({ f, onWaive }: { f: FailureRecord; onWaive: (f: FailureRecord) => void }) {
  if (f.waiver) {
    return (
      <div className="waived small" title={f.waiver.justification} data-testid="row-waiver">
        ✔ Waived by {f.waiver.approvedBy} ({f.waiver.approverRole}) until {f.waiver.expiresAt.slice(0, 10)}
      </div>
    );
  }
  if (!needsWaiverDecision(f) || !f.jira) return null;
  return (
    <button
      className="btn ghost small record-waiver"
      data-testid="record-waiver"
      title={`Record a business waiver for ${f.jira.issue.key} if it can be accepted for this release`}
      onClick={(e) => {
        e.stopPropagation();
        onWaive(f);
      }}
    >
      Record waiver
    </button>
  );
}

/** Matched Jira defect, the bug reported from the dashboard, or the button to report one. */
function JiraCell({ f, onReport, onReopen, onComment, onWaive }: {
  f: FailureRecord;
  onWaive: (f: FailureRecord) => void;
  onReport: (f: FailureRecord) => void;
  onReopen: (f: FailureRecord) => void;
  onComment: (f: FailureRecord) => void;
}) {
  if (f.jira) {
    const n = f.jiraComments?.length ?? 0;
    return (
      <>
        {f.jira.issue.url ? (
          <a
            className="mono jira-link"
            href={f.jira.issue.url}
            target="_blank"
            rel="noreferrer"
            title={`Open ${f.jira.issue.key} in Jira: ${f.jira.issue.summary}`}
            onClick={(e) => e.stopPropagation()}
            data-testid="jira-link"
          >
            {f.jira.issue.key}
          </a>
        ) : (
          <span className="mono">{f.jira.issue.key}</span>
        )}
        <div className="muted">{f.jira.issue.severity} · {f.jira.issue.status}</div>
        {f.reportedDefect && (
          <div className="muted" data-testid="reported-action">{f.reportedDefect.action === 'REOPENED' ? 'Reopened' : 'Reported'} from dashboard</div>
        )}
        {canCommentOnJira(f) && (
          <button
            className="btn ghost small jira-comment"
            data-testid="jira-comment"
            title={`Add a comment to ${f.jira.issue.key} in Jira (e.g. re-occurred in this release)`}
            onClick={(e) => {
              e.stopPropagation();
              onComment(f);
            }}
          >
            Add comment
          </button>
        )}
        {n > 0 && <div className="muted" data-testid="jira-comment-count">💬 {n} comment{n > 1 ? 's' : ''} added</div>}
        <WaiverCell f={f} onWaive={onWaive} />
      </>
    );
  }
  if (f.reportedDefect) {
    return (
      <>
        <a className="mono" href={f.reportedDefect.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} data-testid="reported-bug">
          {f.reportedDefect.key}
        </a>
        <div className="muted">{f.reportedDefect.action === 'REOPENED' ? 'Reopened' : 'Reported'} from dashboard</div>
      </>
    );
  }
  if (canReportBug(f) && f.closedDefect) {
    // The same bug was fixed and closed in Jira and is back: reopen it, or report a new bug.
    const closed = f.closedDefect.issue;
    const click = (fn: (f: FailureRecord) => void) => (e: React.MouseEvent) => {
      e.stopPropagation();
      fn(f);
    };
    return (
      <div className="bug-options" data-testid="bug-options">
        <button
          className="btn small reopen-bug"
          data-testid="reopen-bug"
          title={`Closed bug ${closed.key} (${closed.status}) matches this failure: reopen it`}
          onClick={click(onReopen)}
        >
          Reopen existing bug {closed.key}
        </button>
        <button className="btn ghost small report-bug-new" data-testid="report-bug" title="Report a new bug in Jira instead" onClick={click(onReport)}>
          Report new bug in Jira
        </button>
        <div className="muted">
          Matches closed{' '}
          <a className="mono jira-link" href={closed.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={closed.summary}>
            {closed.key}
          </a>{' '}
          · {closed.status}
        </div>
      </div>
    );
  }
  if (canReportBug(f)) {
    return (
      <button
        className="btn small report-bug"
        data-testid="report-bug"
        title="New application defect reproduced by Playwright MCP: report it in Jira"
        onClick={(e) => {
          e.stopPropagation();
          onReport(f);
        }}
      >
        Report bug in Jira
      </button>
    );
  }
  return <span className="muted">—</span>;
}

const impactRank = { BLOCKING: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

type ColourFilter = 'ALL' | RowStatus;

/** Row colours, in the order the filter chips show them. */
const COLOURS: Array<{ status: RowStatus; label: string; hint: string }> = [
  { status: 'REPORT_BUG', label: 'Bug to report', hint: 'New application defect reproduced by Playwright MCP: report it in Jira' },
  { status: 'VERIFY', label: 'Verify manually', hint: 'New failure without Jira: verify the test case manually' },
  { status: 'PASSED', label: 'Passed', hint: 'Passed in the Playwright MCP re-run or manually verified' },
  { status: 'OTHER', label: 'Tracked in Jira / other', hint: 'Known open Jira defect or already reported' },
];

type ReviewFilter = 'ALL' | Exclude<ReviewState, 'NONE'>;

const REVIEW_BADGE: Record<Exclude<ReviewState, 'NONE'>, { icon: string; label: string; hint: string }> = {
  PENDING: { icon: '⏳', label: 'Review pending', hint: 'Needs review: report or reopen the bug in Jira, verify the test case manually, or comment on / waive its open Jira defect' },
  DONE: { icon: '✓', label: 'Reviewed', hint: 'Reviewed: comment added to its Jira defect, business waiver recorded, or verified manually' },
};

const PAGE_SIZES = [10, 25, 50];

export function FailuresTable({ a, filter, onFilter, onOpen, onReport, onReopen, onComment, onChanged, aiEnabled = false, onAiReview }: {
  a: Assessment;
  filter: FailureFilter;
  onFilter: (f: FailureFilter) => void;
  onOpen: (f: FailureRecord) => void;
  onReport: (f: FailureRecord) => void;
  /** "Reopen existing bug": the failure matches a closed Jira bug. */
  onReopen: (f: FailureRecord) => void;
  onComment: (f: FailureRecord) => void;
  onChanged: (updated: Assessment) => void;
  /** "Enable AI" is on: unclear failures get "Validate using AI". */
  aiEnabled?: boolean;
  onAiReview?: (f: FailureRecord) => void;
}) {
  const [colour, setColour] = useState<ColourFilter>('ALL');
  const [review, setReview] = useState<ReviewFilter>('ALL');
  const [waiving, setWaiving] = useState<FailureRecord | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);

  const byCategory = a.failures.filter((f) => matches(f, filter));
  const byReview = byCategory.filter((f) => review === 'ALL' || reviewState(f) === review);
  const counts = Object.fromEntries(COLOURS.map((c) => [c.status, byCategory.filter((f) => rowStatus(f) === c.status).length])) as Record<RowStatus, number>;
  const reviewCounts = { PENDING: byCategory.filter((f) => reviewState(f) === 'PENDING').length, DONE: byCategory.filter((f) => reviewState(f) === 'DONE').length };
  const rows = byReview
    .filter((f) => colour === 'ALL' || rowStatus(f) === colour)
    .sort((x, y) => impactRank[x.releaseImpact] - impactRank[y.releaseImpact]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = rows.slice(current * pageSize, (current + 1) * pageSize);

  // Back to the first page when the filters, page size or assessment change.
  useEffect(() => setPage(0), [filter, colour, review, pageSize, a.id]);

  return (
    <section className="card">
      <div className="card-head">
        <h3>Failures ({rows.length}{rows.length !== a.failures.length ? ` of ${a.failures.length}` : ''})</h3>
        {filter !== 'ALL' && <button className="btn ghost small" onClick={() => onFilter('ALL')}>Clear filter: {pretty(filter)}</button>}
      </div>
      <div className="row-filters" role="group" aria-label="Filter by row colour" data-testid="colour-filters">
        {(Object.keys(REVIEW_BADGE) as Array<keyof typeof REVIEW_BADGE>).map((r) => (
          <button
            key={r}
            className={`chip review-chip review-${r} ${review === r ? 'active' : ''}`}
            onClick={() => setReview(review === r ? 'ALL' : r)}
            title={REVIEW_BADGE[r].hint}
            aria-pressed={review === r}
            data-testid={`review-${r}`}
          >
            {REVIEW_BADGE[r].icon} {REVIEW_BADGE[r].label} <b>{reviewCounts[r]}</b>
          </button>
        ))}
        <span className="chip-sep" aria-hidden="true" />
        <button
          className={`chip ${colour === 'ALL' && review === 'ALL' ? 'active' : ''}`}
          onClick={() => {
            setColour('ALL');
            setReview('ALL');
          }}
          title="Show all failures (clears the review and colour filters)"
          data-testid="colour-ALL"
        >
          All <b>{byCategory.length}</b>
        </button>
        {COLOURS.map((c) => (
          <button
            key={c.status}
            className={`chip row-${c.status} ${colour === c.status ? 'active' : ''}`}
            onClick={() => setColour(colour === c.status ? 'ALL' : c.status)}
            title={c.hint}
            aria-pressed={colour === c.status}
            data-testid={`colour-${c.status}`}
          >
            <span className="swatch" /> {c.label} <b>{counts[c.status]}</b>
          </button>
        ))}
      </div>
      <table className="table failures" data-testid="failures-table">
        <thead>
          <tr>
            <th>Test case</th>
            <th>Category</th>
            <th>{usesAI(a.audit.model) ? 'AI classification' : 'Classification'}</th>
            <th>Jira</th>
            <th>Re-validation</th>
            <th>Impact</th>
          </tr>
        </thead>
        <tbody>
          {visible.length === 0 && (
            <tr><td colSpan={6} className="muted">No failures match the selected filters.</td></tr>
          )}
          {visible.map((f) => {
            const rs = reviewState(f);
            return (
            <tr key={f.id} onClick={() => onOpen(f)} className={`clickable row-${rowStatus(f)} review-${rs}`} data-status={rowStatus(f)} data-review={rs}>
              <td>
                {rs !== 'NONE' && (
                  <span className={`review-badge review-${rs}`} title={rs === 'PENDING' ? reviewNeed(f) : REVIEW_BADGE[rs].hint} data-testid="review-badge">
                    {REVIEW_BADGE[rs].icon} {REVIEW_BADGE[rs].label}
                  </span>
                )}
                <div className="mono small">{f.testCaseKey}</div>
                <div>{f.testName}{f.businessCritical && <span className="pill crit">business-critical</span>}</div>
                <div className="muted small">{f.component} · {pretty(f.recurrence)}</div>
              </td>
              <td><span className={`pill cat-${displayCategory(f.category)}`}>{pretty(displayCategory(f.category))}</span></td>
              <td>
                <span className={`pill cls-${f.finalAnalysis.classification}`}>{pretty(f.finalAnalysis.classification)}</span>
                <div className="muted small">confidence {pct(f.finalAnalysis.confidence)}</div>
              </td>
              <td className="small"><JiraCell f={f} onReport={onReport} onReopen={onReopen} onComment={onComment} onWaive={setWaiving} /></td>
              <td className="small">
                {pretty(f.validation.status)}
                {onAiReview && (f.aiReview || (aiEnabled && canAiReview(f))) && (
                  <div>
                    <button
                      className="ai-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAiReview(f);
                      }}
                      title={f.aiReview ? `AI review: ${pretty(f.aiReview.verdict)}. ${f.aiReview.issue}` : 'Ask the AI what the issue is and what to do next'}
                      data-testid="ai-validate"
                    >
                      ✦ {f.aiReview ? `AI: ${pretty(f.aiReview.verdict)}` : 'Validate using AI'}
                    </button>
                  </div>
                )}
                <ManualVerifyToggle a={a} f={f} onChanged={onChanged} />
              </td>
              <td><span className={`pill impact-${f.releaseImpact}`}>{pretty(f.releaseImpact)}</span></td>
            </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > PAGE_SIZES[0] && (
        <div className="pager" data-testid="pager">
          <span className="muted small">
            {current * pageSize + 1}–{Math.min(rows.length, (current + 1) * pageSize)} of {rows.length}
          </span>
          <label className="small muted">
            Rows per page{' '}
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} data-testid="page-size">
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button className="btn ghost small" onClick={() => setPage(current - 1)} disabled={current === 0} data-testid="page-prev">‹ Previous</button>
          <span className="small" data-testid="page-info">Page {current + 1} of {pages}</span>
          <button className="btn ghost small" onClick={() => setPage(current + 1)} disabled={current >= pages - 1} data-testid="page-next">Next ›</button>
        </div>
      )}
      {waiving?.jira && (() => {
        const d = a.defects.find((x) => x.issue.key === waiving.jira!.issue.key);
        return d ? (
          <WaiverForm a={a} d={d} onClose={() => setWaiving(null)} onSaved={(updated) => { setWaiving(null); if (updated) onChanged(updated); }} />
        ) : null;
      })()}
    </section>
  );
}
