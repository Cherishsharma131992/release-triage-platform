import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ApiError,
  APP_ENVIRONMENTS,
  ASSESSMENT_STEPS,
  decisionLabel,
  uploads,
  type AppEnvironment,
  type AssessmentProgress,
  type AssessmentStep,
  type RevalidationEnvironmentUrl,
  type UploadValidation,
} from '../api';

type Phase = 'select' | 'uploading' | 'assessing' | 'done' | 'failed';
type StepState = 'pending' | 'running' | 'done' | 'failed';

const STEP_LABELS: Record<AssessmentStep, string> = {
  RESULTS: 'Read results and check integrations',
  TEST_CASES: 'Fetch linked test cases',
  DEFECTS: 'Match failure history and Jira defects',
  TRIAGE: 'Classify failures and re-run them through Playwright MCP',
  DECISION: 'Apply the release policy (GO / NO-GO / HOLD)',
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** "Retry count for Playwright MCP" choices; 1 is selected by default. */
const MCP_ATTEMPT_OPTIONS = [1, 2, 3] as const;
const mb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const ICON: Record<StepState, string> = { pending: '○', running: '◐', done: '✓', failed: '✕' };

function Step({ state, title, children }: { state: StepState; title: string; children?: ReactNode }) {
  return (
    <li className={`step step-${state}`}>
      <span className="step-icon" aria-hidden>{ICON[state]}</span>
      <div>
        <div className="step-title">{title}</div>
        {children && <div className="step-detail">{children}</div>}
      </div>
    </li>
  );
}

/** Upload an Allure results folder or .zip, validate it, then follow its assessment (Playwright MCP included) to a decision. */
export function UploadPanel({ onClose, onAssessed }: { onClose: () => void; onAssessed: (assessmentId: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [meta, setMeta] = useState<{ release: string; environment: AppEnvironment | ''; build: string }>({ release: '', environment: '', build: '' });
  const [envUrls, setEnvUrls] = useState<RevalidationEnvironmentUrl[]>([]);
  useEffect(() => {
    uploads.environments().then(setEnvUrls).catch(() => setEnvUrls([]));
  }, []);
  const envUrl = envUrls.find((e) => e.environment === meta.environment) ?? null;
  const [mcpAttempts, setMcpAttempts] = useState(1);
  const [phase, setPhase] = useState<Phase>('select');
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<{ message: string; details: string[]; step: 'upload' | 'validate' | 'assess' } | null>(null);
  const [validation, setValidation] = useState<UploadValidation | null>(null);
  const [progress, setProgress] = useState<AssessmentProgress | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const summary = useMemo(() => {
    const zips = files.filter((f) => f.name.toLowerCase().endsWith('.zip')).length;
    const results = files.filter((f) => f.name.endsWith('-result.json')).length;
    const bytes = files.reduce((s, f) => s + f.size, 0);
    const tooBig = files.filter((f) => f.size > MAX_FILE_BYTES).map((f) => f.name);
    return { zips, results, bytes, tooBig };
  }, [files]);

  const choose = (list: FileList | null) => {
    // Folder picks include every nested file; hidden files (.DS_Store…) are never Allure output.
    setFiles([...(list ?? [])].filter((f) => !f.name.startsWith('.')));
    setError(null);
  };

  const canUpload = phase === 'select' && files.length > 0 && !!meta.environment && !summary.tooBig.length && (summary.zips > 0 || summary.results > 0);

  const start = async () => {
    setPhase('uploading');
    setError(null);
    setSent(0);
    let uploadId: string | null = null;
    let step: 'upload' | 'validate' = 'upload';
    try {
      uploadId = (await uploads.start({
        release: meta.release.trim() || undefined,
        environment: meta.environment || undefined,
        build: meta.build.trim() || undefined,
      })).uploadId;
      const queue = [...files];
      const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          await uploads.sendFile(uploadId!, f);
          setSent((n) => n + 1);
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      step = 'validate';
      const done = await uploads.complete(uploadId, mcpAttempts);
      setValidation(done.validation);
      setPhase('assessing');
      await follow(done.executionId);
    } catch (e) {
      if (uploadId && step === 'upload') void uploads.discard(uploadId);
      setError({ message: (e as Error).message, details: e instanceof ApiError ? e.details : [], step });
      setPhase('failed');
    }
  };

  const follow = async (executionId: string) => {
    while (alive.current) {
      const p = await uploads.progress(executionId).catch(() => null);
      if (p) setProgress(p);
      if (p?.state === 'DONE') return setPhase('done');
      if (p?.state === 'FAILED') {
        setError({ message: p.error ?? 'Assessment failed', details: [], step: 'assess' });
        return setPhase('failed');
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  };

  // Keep the dialog from being dismissed by accident while files are still being sent.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => phase === 'uploading' && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase]);

  const uploadState: StepState = phase === 'select' ? 'pending' : phase === 'uploading' ? 'running' : error?.step === 'upload' ? 'failed' : 'done';
  const validateState: StepState =
    error?.step === 'validate' ? 'failed' : validation ? 'done' : phase === 'uploading' && sent === files.length ? 'running' : 'pending';
  const stepState = (s: AssessmentStep): StepState => {
    if (!progress) return 'pending';
    if (progress.state === 'DONE') return 'done';
    const current = progress.step ? ASSESSMENT_STEPS.indexOf(progress.step) : -1;
    const i = ASSESSMENT_STEPS.indexOf(s);
    if (i < current) return 'done';
    if (i > current) return 'pending';
    return progress.state === 'FAILED' ? 'failed' : 'running';
  };
  const v = validation;

  return (
    <div className="modal-backdrop" onClick={phase === 'uploading' ? undefined : onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} data-testid="upload-panel">
        <h3>Upload Allure results</h3>
        {phase === 'select' && (
          <>
            <p className="muted small">
              Choose the <span className="mono">allure-results</span> folder written by your test run, or a .zip of it. After it is validated,
              failures are triaged and re-run through Playwright MCP, then the release policy gives GO, NO-GO or HOLD.
            </p>
            <div className="upload-pick">
              <button className="btn ghost" onClick={() => folderInput.current?.click()}>Choose folder…</button>
              <button className="btn ghost" onClick={() => zipInput.current?.click()}>Choose .zip…</button>
              <input ref={folderInput} type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(e) => choose(e.target.files)} />
              <input ref={zipInput} type="file" hidden accept=".zip,application/zip" onChange={(e) => choose(e.target.files)} />
            </div>
            {files.length > 0 && (
              <p className="small">
                {files.length} file(s), {mb(summary.bytes)}
                {summary.zips ? ` · ${summary.zips} .zip` : ` · ${summary.results} result file(s)`}
              </p>
            )}
            {files.length > 0 && !summary.zips && !summary.results && (
              <p className="warn-text small">No <span className="mono">*-result.json</span> files in this folder. Pick the raw allure-results folder, not the HTML report.</p>
            )}
            {summary.tooBig.length > 0 && <p className="warn-text small">Larger than 50 MB: {summary.tooBig.join(', ')}</p>}
            <div className="upload-meta">
              <label>Release <input value={meta.release} placeholder="from environment.properties" onChange={(e) => setMeta({ ...meta, release: e.target.value })} /></label>
              <label>
                Environment
                <select
                  data-testid="upload-environment"
                  value={meta.environment}
                  required
                  onChange={(e) => setMeta({ ...meta, environment: e.target.value as AppEnvironment })}
                >
                  <option value="" disabled>Choose…</option>
                  {APP_ENVIRONMENTS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                </select>
              </label>
              <label>Build <input value={meta.build} placeholder="optional" onChange={(e) => setMeta({ ...meta, build: e.target.value })} /></label>
            </div>
            <p className={`env-url small ${envUrl?.problem ? 'warn-text' : 'muted'}`} data-testid="upload-env-url">
              {!meta.environment
                ? 'Choose the environment the tests ran on: Playwright MCP re-runs failures on that environment.'
                : envUrl?.problem
                  ? `Failures will not be re-run: ${envUrl.problem}.`
                  : envUrl?.url
                    ? <>Playwright MCP re-runs failures on <span className="mono">{envUrl.url}</span></>
                    : `Playwright MCP re-runs failures on the ${APP_ENVIRONMENTS.find((e) => e.value === meta.environment)!.label} application.`}
            </p>
            <fieldset className="retry-count" data-testid="mcp-retry-count">
              <legend>Retry count for Playwright MCP</legend>
              <div className="segmented" role="radiogroup">
                {MCP_ATTEMPT_OPTIONS.map((n) => (
                  <label key={n} className={mcpAttempts === n ? 'on' : ''}>
                    <input type="radio" name="mcp-attempts" value={n} checked={mcpAttempts === n} onChange={() => setMcpAttempts(n)} />
                    {n}
                  </label>
                ))}
              </div>
              <span className="muted small">Each failure approved for revalidation is re-run {mcpAttempts === 1 ? 'once' : `${mcpAttempts} times`}.</span>
            </fieldset>
          </>
        )}

        {phase !== 'select' && (
          <ol className="steps">
            <Step state={uploadState} title="Upload files">
              {uploadState === 'running' ? `${sent} of ${files.length} file(s) sent…` : `${files.length} file(s), ${mb(summary.bytes)}`}
            </Step>
            <Step state={validateState} title="Validate Allure results">
              {v && (
                <>
                  {v.tests} test(s): {v.passed} passed, {v.failed} failed, {v.broken} broken, {v.skipped} skipped · release {v.release}, {v.environment}
                  {v.warnings.length > 0 && <ul className="warn-list">{v.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
                </>
              )}
            </Step>
            {ASSESSMENT_STEPS.map((s) => (
              <Step key={s} state={stepState(s)} title={STEP_LABELS[s]}>
                {progress?.details[s]}
              </Step>
            ))}
          </ol>
        )}

        {error && (
          <div className="error inline">
            <strong>{error.step === 'assess' ? 'Assessment failed' : error.step === 'validate' ? 'Upload rejected' : 'Upload failed'}:</strong> {error.message}
            {error.details.length > 0 && <ul>{error.details.map((d) => <li key={d}>{d}</li>)}</ul>}
          </div>
        )}

        {phase === 'done' && progress?.decision && (
          <div className={`upload-result decision-${progress.decision}`}>
            <span className="decision-badge">{decisionLabel(progress.decision)}</span>
            <span>{progress.details.DECISION?.replace(/^[A-Z-]+ — /, '')}</span>
          </div>
        )}

        {phase === 'assessing' && (
          <p className="muted small">Playwright MCP re-runs can take a few minutes. You can close this window; the assessment continues and appears in the list.</p>
        )}

        <div className="modal-actions">
          {phase === 'failed' && error?.step !== 'assess' && (
            <button className="btn ghost" onClick={() => { setPhase('select'); setError(null); setValidation(null); setProgress(null); }}>
              Try again
            </button>
          )}
          <button className="btn ghost" onClick={onClose} disabled={phase === 'uploading'}>
            {phase === 'done' ? 'Close' : phase === 'assessing' ? 'Hide' : 'Cancel'}
          </button>
          {phase === 'select' && <button className="btn" onClick={start} disabled={!canUpload}>Upload and assess</button>}
          {phase === 'done' && progress?.assessmentId && (
            <button className="btn" onClick={() => onAssessed(progress.assessmentId!)}>View assessment</button>
          )}
        </div>
      </div>
    </div>
  );
}
