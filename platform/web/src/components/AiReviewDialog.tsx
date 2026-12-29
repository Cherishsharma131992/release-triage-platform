import { useCallback, useEffect, useState } from 'react';
import { api, isFrozen, pct, pretty, type AiReview, type Assessment, type FailureRecord } from '../api';

/**
 * "Validate using AI": the AI reviews a failure the Playwright MCP re-run could not settle (different failure or
 * inconclusive) and says what the issue is and what to do next. Advisory: the classification and decision stay as they are.
 */
export function AiReviewDialog({ a, f, aiEnabled, onClose, onReviewed }: {
  a: Assessment;
  f: FailureRecord;
  aiEnabled: boolean;
  onClose: () => void;
  onReviewed: (updated: Assessment) => void;
}) {
  const [review, setReview] = useState<AiReview | null>(f.aiReview ?? null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const r = await api.aiReview(a.id, f.id);
      setReview(r.review);
      onReviewed(r.assessment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id, f.id]);

  // First open: start the review straight away.
  useEffect(() => {
    if (!f.aiReview && aiEnabled && !isFrozen(a)) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop" onClick={running ? undefined : onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} data-testid="ai-review-dialog" role="dialog" aria-label="Validate using AI">
        <div className="bug-head">
          <h3>Validate using AI</h3>
          <span className="mono small muted" title={f.testName}>{f.testCaseKey ?? f.testName}</span>
        </div>
        <p className="small muted ai-context">
          Re-validation: <b>{pretty(f.validation.status)}</b> · Classification: <b>{pretty(f.finalAnalysis.classification)}</b>
        </p>

        {running && (
          <div className="ai-running" data-testid="ai-review-running">
            <span className="spinner" /> The AI is reviewing the failure, the re-run and the test steps… this can take up to a minute.
          </div>
        )}
        {error && <div className="error">{error}</div>}

        {review && !running && (
          <div className="ai-review" data-testid="ai-review-result">
            <div className="ai-verdict">
              <span className={`pill cls-${review.verdict}`}>{pretty(review.verdict)}</span>
              <span className="muted small">confidence {pct(review.confidence)}</span>
            </div>
            {review.issue && (
              <>
                <h4>Issue</h4>
                <p>{review.issue}</p>
              </>
            )}
            {review.nextSteps.length > 0 && (
              <>
                <h4>Next steps</h4>
                <ol>{review.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              </>
            )}
            <p className="hint">
              By {review.model} on {new Date(review.reviewedAt).toLocaleString()}. Advice only: the classification and the release decision are unchanged.
            </p>
          </div>
        )}

        <div className="modal-actions">
          {review && !running && !isFrozen(a) && (
            <button className="btn ghost" onClick={run} disabled={!aiEnabled} title={aiEnabled ? 'Ask the AI again' : 'Turn on "Enable AI" to validate again'}>
              Validate again
            </button>
          )}
          {!review && !running && error && !isFrozen(a) && (
            <button className="btn ghost" onClick={run} disabled={!aiEnabled}>Try again</button>
          )}
          <button className="btn" onClick={onClose} disabled={running}>Close</button>
        </div>
      </div>
    </div>
  );
}
