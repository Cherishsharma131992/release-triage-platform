import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, APP_NAME, type Assessment, type AssessmentListItem, type FailureRecord } from './api';
import { DecisionBanner } from './components/DecisionBanner';
import { HealthPanel } from './components/HealthPanel';
import { ClassificationPanel, type FailureFilter } from './components/ClassificationPanel';
import { ValidationPanel } from './components/ValidationPanel';
import { DefectsPanel } from './components/DefectsPanel';
import { FailuresTable } from './components/FailuresTable';
import type { SectionId } from './components/Collapsible';
import type { ReviewFilter } from './components/FailuresTable';
import { ReviewBanner } from './components/ReviewBanner';
import { FailureDrawer } from './components/FailureDrawer';
import { UploadPanel } from './components/UploadPanel';
import { BugReportDialog } from './components/BugReportDialog';
import { JiraCommentDialog } from './components/JiraCommentDialog';
import { ReopenBugDialog } from './components/ReopenBugDialog';
import { AboutPage } from './components/AboutPage';
import { AiToggle } from './components/AiToggle';
import { AiReviewDialog } from './components/AiReviewDialog';
import type { AiStatus } from './api';

export function App() {
  const [list, setList] = useState<AssessmentListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [filter, setFilter] = useState<FailureFilter>('ALL');
  const [drill, setDrill] = useState<FailureRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [reporting, setReporting] = useState<FailureRecord | null>(null);
  const [commenting, setCommenting] = useState<FailureRecord | null>(null);
  const [reopening, setReopening] = useState<FailureRecord | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiReviewing, setAiReviewing] = useState<FailureRecord | null>(null);

  // "Enable AI" switch: hidden if the server has no AI support.
  useEffect(() => {
    api.aiStatus().then(setAiStatus, () => setAiStatus(null));
  }, []);

  const refreshList = useCallback(async (selectId?: string) => {
    const items = await api.listAssessments();
    setList(items);
    // The app opens on the About page: a report opens when picked (dropdown, About page) or right after an upload.
    setSelectedId((cur) => selectId ?? (cur && items.some((i) => i.id === cur) ? cur : null));
  }, []);

  useEffect(() => {
    refreshList().catch((e) => setError(e.message));
    const t = setInterval(() => refreshList().catch(() => {}), 15000);
    return () => clearInterval(t);
  }, [refreshList]);

  useEffect(() => {
    if (!selectedId) {
      setAssessment(null);
      return;
    }
    api.getAssessment(selectedId).then(setAssessment).catch((e) => setError(e.message));
  }, [selectedId]);

  // Dashboard sections start collapsed, and collapse again when another assessment is opened.
  const [openSections, setOpenSections] = useState<Partial<Record<SectionId, boolean>>>({});
  const [review, setReview] = useState<ReviewFilter>('ALL');
  useEffect(() => {
    setOpenSections({});
    setReview('ALL');
  }, [selectedId]);
  // Review banner: list the failures that still need a review.
  const showPendingReviews = () => {
    setFilter('ALL');
    setReview('PENDING');
    setOpenSections((s) => ({ ...s, failures: true }));
    requestAnimationFrame(() => document.querySelector('[data-testid=section-failures]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const section = (id: SectionId) => ({
    open: !!openSections[id],
    onToggle: () => setOpenSections((s) => ({ ...s, [id]: !s[id] })),
  });
  // Picking a category in Failure classification opens Failures, where the matching rows are listed.
  const filterFailures = (f: FailureFilter) => {
    setFilter(f);
    if (f !== 'ALL') setOpenSections((s) => ({ ...s, failures: true }));
  };

  const rerun = async () => {
    if (!assessment) return;
    setBusy(true);
    setError(null);
    try {
      const a = await api.runAssessment(assessment.execution.executionId);
      await refreshList(a.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Shows an assessment the server re-evaluated in place (waiver saved, bug reported): no re-run, same id. */
  const showUpdated = (updated?: Assessment) => {
    if (!updated) return;
    setAssessment((cur) => (cur && cur.id === updated.id ? updated : cur));
    setDrill((d) => (d ? updated.failures.find((x) => x.id === d.id) ?? d : d));
    refreshList().catch(() => {}); // the dropdown shows the decision, which may have changed
  };

  const downloadPdf = async () => {
    if (!assessment) return;
    setDownloading(true);
    setError(null);
    try {
      await api.downloadReport(assessment.id);
    } catch (e) {
      setError(`PDF download failed: ${(e as Error).message}`);
    } finally {
      setDownloading(false);
    }
  };

  const latestPerExecution = useMemo(() => {
    const seen = new Set<string>();
    return list.filter((a) => (seen.has(a.executionId) ? false : (seen.add(a.executionId), true)));
  }, [list]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <button type="button" className="logo home-link" onClick={() => setSelectedId(null)} title="Home: About page" aria-label="Home: About page" data-testid="home">◆</button>
          <div>
            <h1>{APP_NAME}</h1>
            <p>Release quality intelligence</p>
          </div>
        </div>
        <div className="controls">
          {list.length > 0 && (
            <>
              <label>
                Assessment
                <select value={selectedId ?? ''} onChange={(e) => setSelectedId(e.target.value || null)} data-testid="assessment-select">
                  {!selectedId && <option value="">Choose a report…</option>}
                  {latestPerExecution.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.build} · {a.environment} · {a.decision.replace('_', '-')}
                    </option>
                  ))}
                  {selectedId && !latestPerExecution.some((a) => a.id === selectedId) && <option value={selectedId}>Earlier run</option>}
                </select>
              </label>
              <button className="btn" onClick={rerun} disabled={busy || !assessment}>
                {busy ? 'Re-assessing…' : 'Re-run assessment'}
              </button>
              <button className="btn ghost light" onClick={downloadPdf} disabled={downloading || !assessment} data-testid="download-pdf"
                title="Download this assessment as a PDF report">
                {downloading ? 'Preparing PDF…' : 'Download PDF'}
              </button>
            </>
          )}
          {aiStatus && <AiToggle status={aiStatus} onChange={setAiStatus} />}
          <button className="btn ghost light" onClick={() => setUploading(true)} data-testid="upload-open">
            Upload Allure results
          </button>
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {!assessment ? (
        selectedId ? (
          <div className="empty">Loading assessment…</div>
        ) : (
          <AboutPage latest={latestPerExecution[0]} reportCount={latestPerExecution.length} onOpen={setSelectedId} />
        )
      ) : (
        <main>
          <ReviewBanner a={assessment} onShowPending={showPendingReviews} onDownload={downloadPdf} downloading={downloading} onFrozen={showUpdated} />
          <DecisionBanner a={assessment} />
          <div className="grid two">
            <HealthPanel a={assessment} {...section('health')} onOpenReport={setSelectedId} />
            <ValidationPanel a={assessment} {...section('validation')} />
          </div>
          <ClassificationPanel a={assessment} filter={filter} onFilter={filterFailures} {...section('classification')} />
          <FailuresTable a={assessment} {...section('failures')} review={review} onReview={setReview} filter={filter} onFilter={setFilter} onOpen={setDrill} onReport={setReporting} onReopen={setReopening} onComment={setCommenting} onChanged={showUpdated} aiEnabled={!!aiStatus?.enabled} onAiReview={setAiReviewing} />
          {/* The mandatory release criteria still decide the release (server side); they are not shown on the dashboard. */}
          <DefectsPanel a={assessment} onWaiverAdded={showUpdated} {...section('defects')} />
        </main>
      )}
      {drill && assessment && <FailureDrawer a={assessment} onChanged={showUpdated} f={drill} onClose={() => setDrill(null)} onReport={setReporting} onReopen={setReopening} onComment={setCommenting} />}
      {aiReviewing && assessment && (
        <AiReviewDialog a={assessment} f={aiReviewing} aiEnabled={!!aiStatus?.enabled} onClose={() => setAiReviewing(null)} onReviewed={showUpdated} />
      )}
      {reopening && assessment && (
        <ReopenBugDialog
          a={assessment}
          f={reopening}
          onClose={() => setReopening(null)}
          onReopened={showUpdated}
          onReportNew={() => {
            setReporting(reopening);
            setReopening(null);
          }}
        />
      )}
      {reporting && assessment && (
        <BugReportDialog
          a={assessment}
          f={reporting}
          onClose={() => setReporting(null)}
          onReported={showUpdated}
        />
      )}
      {commenting && assessment && (
        <JiraCommentDialog a={assessment} f={commenting} onClose={() => setCommenting(null)} onAdded={showUpdated} />
      )}
      {uploading && (
        <UploadPanel
          onClose={() => {
            setUploading(false);
            refreshList().catch(() => {});
          }}
          onAssessed={(id) => {
            setUploading(false);
            refreshList(id).catch((e) => setError(e.message));
          }}
        />
      )}
    </div>
  );
}
