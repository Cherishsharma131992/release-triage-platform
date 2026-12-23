import { reviewState, rowStatus, type Assessment } from '../api';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Top-of-report banner: red while failures still need a review (with the count, updated after every action),
 * green once every review is done and the report is ready to share.
 */
export function ReviewBanner({ a, onShowPending, onDownload, downloading }: {
  a: Assessment;
  onShowPending: () => void;
  onDownload: () => void;
  downloading: boolean;
}) {
  const pending = a.failures.filter((f) => reviewState(f) === 'PENDING');

  if (pending.length === 0) {
    return (
      <div className="review-banner done" role="status" aria-live="polite" data-testid="review-banner" data-state="done">
        <span className="review-banner-icon" aria-hidden="true">✓</span>
        <div className="review-banner-text">
          <b>Review completed.</b> The report is ready to share.
        </div>
        <button className="btn small" onClick={onDownload} disabled={downloading} data-testid="review-banner-pdf">
          {downloading ? 'Preparing PDF…' : 'Download PDF'}
        </button>
      </div>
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
