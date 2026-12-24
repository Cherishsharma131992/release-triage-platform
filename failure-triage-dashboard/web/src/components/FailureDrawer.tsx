import { ManualVerifyToggle } from './ManualVerifyToggle';
import { isFrozen, api, canCommentOnJira, canReopenDefect, canReportBug, displayCategory, pct, pretty, type Attachment, type Assessment, type FailureRecord, canManuallyVerify } from '../api';

function Evidence({ items }: { items: Attachment[] }) {
  if (!items.length) return <p className="muted small">No attachments.</p>;
  return (
    <div className="evidence">
      {items.map((a) =>
        a.kind === 'screenshot' ? (
          <a key={a.id} href={api.artifactUrl(a.id)} target="_blank" rel="noreferrer" className="thumb">
            <img src={api.artifactUrl(a.id)} alt={a.name} />
            <span>{a.name}</span>
          </a>
        ) : (
          <a key={a.id} href={api.artifactUrl(a.id)} target="_blank" rel="noreferrer" className="pill link">{a.kind === 'trace' ? '🧭' : '📄'} {a.name}</a>
        ),
      )}
    </div>
  );
}

export function FailureDrawer({ a, f, onClose, onReport, onReopen, onComment, onChanged }: {
  a: Assessment;
  f: FailureRecord;
  onClose: () => void;
  onReport: (f: FailureRecord) => void;
  onReopen: (f: FailureRecord) => void;
  onComment: (f: FailureRecord) => void;
  onChanged: (updated: Assessment) => void;
}) {
  const ai = f.finalAnalysis;
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} data-testid="failure-drawer">
        <div className="drawer-head">
          <div>
            <div className="mono small">{f.testCaseKey} · {f.component}</div>
            <h2>{f.testName}</h2>
            <div className="pills">
              <span className={`pill cat-${displayCategory(f.category)}`}>{pretty(displayCategory(f.category))}</span>
              <span className={`pill cls-${ai.classification}`}>{pretty(ai.classification)} · {pct(ai.confidence)}</span>
              <span className={`pill impact-${f.releaseImpact}`}>Impact: {pretty(f.releaseImpact)}</span>
              {f.businessCritical && <span className="pill crit">business-critical</span>}
            </div>
          </div>
          <button className="btn ghost" onClick={onClose}>✕</button>
        </div>

        <h4>Root-cause assessment</h4>
        <p>{ai.rootCause}</p>
        <h4>Recommended next action</h4>
        <p><strong>{ai.recommendedAction}</strong></p>
        <h4>Reasoning</h4>
        <ul>{ai.reasoning.map((r, i) => <li key={i}>{r}</li>)}</ul>
        {ai.signals.length > 0 && (<><h4>Evidence signals</h4><ul className="small">{ai.signals.map((s) => <li key={s}>{s}</li>)}</ul></>)}
        <p className="muted small">
          Initial classification: {pretty(f.initialAnalysis.classification)} ({pct(f.initialAnalysis.confidence)}) · analysed by {ai.analyzedBy.provider}/{ai.analyzedBy.model} v{ai.analyzedBy.version} at {new Date(ai.analyzedAt).toLocaleString()}
        </p>

        <h4>Matching Jira defect</h4>
        {f.jira ? (
          <div className="box">
            <a href={f.jira.issue.url} target="_blank" rel="noreferrer" className="mono">{f.jira.issue.key}</a> — {f.jira.issue.summary}
            <div className="muted small">{f.jira.issue.severity} / {f.jira.issue.priority} · {f.jira.issue.status} · match {pretty(f.jira.method)} ({f.jira.score})</div>
            <ul className="small">{f.jira.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {f.waiver && <div className="small">Waiver {f.waiver.id}: {f.waiver.approvedBy} ({f.waiver.approverRole}) — {f.waiver.justification}</div>}
            {(f.jiraComments ?? []).map((c) => (
              <div key={c.id} className="small comment-added">
                💬 <a href={c.url} target="_blank" rel="noreferrer">Comment added</a> {new Date(c.addedAt).toLocaleString()}: <span className="muted">{c.text.split('\n')[0]}</span>
              </div>
            ))}
            {canCommentOnJira(f) && !isFrozen(a) && <button className="btn small" onClick={() => onComment(f)} data-testid="drawer-jira-comment">Add comment in Jira</button>}
          </div>
        ) : f.reportedDefect ? (
          <div className="box">
            <a href={f.reportedDefect.url} target="_blank" rel="noreferrer" className="mono">{f.reportedDefect.key}</a> — {f.reportedDefect.summary}
            <div className="muted small">{f.reportedDefect.issueType} {f.reportedDefect.action === 'REOPENED' ? 'reopened' : 'reported'} from the dashboard on {new Date(f.reportedDefect.reportedAt).toLocaleString()}</div>
          </div>
        ) : !isFrozen(a) && canReopenDefect(f) && f.closedDefect ? (
          <div className="box report-box" data-testid="drawer-closed-defect">
            <p className="small">
              No open Jira defect matches this failure, but closed bug{' '}
              <a href={f.closedDefect.issue.url} target="_blank" rel="noreferrer" className="mono">{f.closedDefect.issue.key}</a> ({f.closedDefect.issue.status})
              does: {f.closedDefect.issue.summary}. The Playwright MCP re-run reproduced the failure, so the bug looks to be back.
            </p>
            <ul className="small">{f.closedDefect.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            <div className="bug-options row">
              <button className="btn small reopen-bug" onClick={() => onReopen(f)} data-testid="drawer-reopen-bug">Reopen existing bug {f.closedDefect.issue.key}</button>
              <button className="btn ghost small" onClick={() => onReport(f)} data-testid="drawer-report-bug">Report new bug in Jira</button>
            </div>
          </div>
        ) : !isFrozen(a) && canReportBug(f) ? (
          <div className="box report-box">
            <p className="small">
              {f.finalAnalysis.classification === 'ENVIRONMENT'
                ? 'No Jira issue matches this failure. It is classified as an environment issue, which the Playwright MCP re-run checks (it did not pass): report it for the team that owns the environment.'
                : 'No Jira defect matches this failure. It is classified as an application defect and the Playwright MCP re-run reproduced it.'}
            </p>
            <button className="btn small" onClick={() => onReport(f)} data-testid="drawer-report-bug">Report bug in Jira</button>
          </div>
        ) : <p className="muted">No matching Jira defect.</p>}

        <h4>Historical comparison</h4>
        {f.history.matches.length ? (
          <>
            <p className="small">Seen {f.history.occurrences}× before{f.history.firstSeenRelease ? ` (first ${f.history.firstSeenRelease}, last ${f.history.lastSeenRelease})` : ''}.</p>
            <table className="table small">
              <thead><tr><th>Build</th><th>Match</th><th>Similarity</th><th>Jira</th><th>Classification</th></tr></thead>
              <tbody>
                {f.history.matches.map((m, i) => (
                  <tr key={i}><td>{m.build}</td><td>{pretty(m.matchType)}{m.testCaseKey !== f.testCaseKey ? ` (${m.testCaseKey})` : ''}</td><td>{m.similarity}</td><td>{m.jiraKey ?? '—'}</td><td>{m.classification ? pretty(m.classification) : '—'}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        ) : <p className="muted small">No previous occurrence.</p>}

        <h4>Original execution</h4>
        <pre className="code">{f.errorMessage}</pre>
        <details><summary className="small">Stack trace · fingerprint {f.fingerprint.fingerprint}</summary><pre className="code">{f.stackTrace}</pre></details>
        <Evidence items={f.attachments} />

        {canManuallyVerify(f) && (
          <>
            <h4>Manual verification</h4>
            <ManualVerifyToggle a={a} f={f} onChanged={onChanged} />
          </>
        )}

        <h4>Playwright MCP re-execution — {pretty(f.validation.status)}</h4>
        <p className="small">{f.validation.summary}</p>
        {f.validation.attempts.map((at) => (
          <div key={at.attempt} className={`attempt attempt-${at.status}`}>
            <div className="small"><strong>Attempt {at.attempt}</strong> · {at.status.toUpperCase()} · {(at.durationMs / 1000).toFixed(1)}s{at.similarityToOriginal !== null ? ` · similarity to original ${at.similarityToOriginal}` : ''}</div>
            {at.errorMessage && <pre className="code small">{at.errorMessage}</pre>}
            <Evidence items={at.attachments} />
          </div>
        ))}
      </aside>
    </div>
  );
}
