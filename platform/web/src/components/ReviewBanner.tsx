import { useState } from 'react';
import { api, reviewState, rowStatus, type Assessment } from '../api';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Top-of-report banner: red while failures still need a review (with the count, updated after every action),
 * green once every review is done and the report is ready to share (with "Freeze report"), blue once frozen.
 */
export function ReviewBanner({ a, onShowPending, onDownload, downloading, onFrozen }: {
  a: Assessment;
  onShowPending: () => void;
  onDownload: () => void;
  downloading: boolean;
  onFrozen: (updated: Assessment) => void;
}) {
  const pending = a.failures.filter((f) => reviewState(f) === 'PENDING');
  const [confirming, setConfirming] = useState(false);
  const [freezing, setFreezing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pdf = (
    <button className="btn small" onClick={onDownload} disabled={downloading} data-testid="review-banner-pdf">
      {downloading ? 'Preparing PDF…' : 'Download PDF'}
    </button>
  );

  if (a.frozen) {
    return (
      <div className="review-banner frozen" role="status" data-testid="review-banner" data-state="frozen">
        <span className="review-banner-icon" aria-hidden="true">🔒</span>
        <div className="review-banner-text">
          <b>Report frozen</b> on {new Date(a.frozen.frozenAt).toLocaleString()}. Reviews are final and the report can no longer be changed.
        </div>
        {pdf}
      </div>
    );
  }

  if (pending.length === 0) {
    const freeze = async () => {
      setFreezing(true);
      setError(null);
      try {
        onFrozen(await api.freezeReport(a.id));
        setConfirming(false);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setFreezing(false);
      }
    };
    return (
      <>
        <div className="review-banner done" role="status" aria-live="polite" data-testid="review-banner" data-state="done">
          <span className="review-banner-icon" aria-hidden="true">✓</span>
          <div className="review-banner-text">
            <b>Review completed.</b> The report is ready to share. Freeze it to make it final.
          </div>
          <button
            className="btn small ghost-on-green"
            onClick={() => { setError(null); setConfirming(true); }}
            title="Make the report final: no more changes can be made to it"
            data-testid="freeze-open"
          >
            🔒 Freeze report
          </button>
          {pdf}
        </div>
        {confirming && (
          <div className="modal-backdrop" onClick={freezing ? undefined : () => setConfirming(false)}>
            <div className="modal" role="dialog" aria-label="Freeze report" onClick={(e) => e.stopPropagation()} data-testid="freeze-dialog">
              <h3>Freeze this report?</h3>
              <p>
                Release {a.execution.release} · build {a.execution.build} · decision <b>{a.decision.decision.replace('_', '-')}</b>
              </p>
              <p className="small">
                After freezing, no one can report or reopen bugs, add Jira comments, decide or record waivers, change manual
                verification, run AI validation or create the script fix ticket for this report. You can still view it and
                download the PDF.
              </p>
              <p className="small"><b>This cannot be undone.</b> To assess the build again, run a new assessment.</p>
              {error && <div className="error" data-testid="freeze-error">{error}</div>}
              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setConfirming(false)} disabled={freezing}>Cancel</button>
                <button className="btn" onClick={freeze} disabled={freezing} data-testid="freeze-confirm">
                  {freezing ? 'Freezing…' : 'Freeze report'}
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  const report = pending.filter((f) => rowStatus(f) === 'REPORT_BUG').length;
  const verify = pending.filter((f) => rowStatus(f) === 'VERIFY').length;
  const jira = pending.length - report - verify;
  const parts = [
    report && plural(report, 'bug to report in Jira', 'bugs to report in Jira'),
    verify && plural(verify, 'test case to verify manually', 'test cases to verify manually'),
    jira && plural(jira, 'open Jira defect to comment on or decide a waiver for', 'open Jira defects to comment on or decide a waiver for'),
  ].filter(Boolean);

  return (
    <div className="review-banner pending" role="status" aria-live="polite" data-testid="review-banner" data-state="pending">
      <span className="review-banner-icon" aria-hidden="true">⏳</span>
      <div className="review-banner-text">
        <b data-testid="review-banner-count">{plural(pending.length, 'review pending', 'reviews pending')}.</b>{' '}
        Complete them before sharing the report.
        <div className="small">{parts.join(' · ')}</div>
      </div>
      <button className="btn small" onClick={onShowPending} data-testid="review-banner-show">
        Show pending reviews
      </button>
    </div>
  );
}
