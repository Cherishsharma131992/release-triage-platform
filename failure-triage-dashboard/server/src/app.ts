import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { Adapters } from '../../contracts/adapters';
import type { AssessmentService } from './pipeline/assessmentService';
import type { ReleasePolicy } from './policy/policy';
import type { Store } from './store/store';
import { UPLOAD_LIMITS, UploadError, type UploadService } from './uploads/uploadService';
import { newId } from './util/ids';
import { HttpError } from '../../contracts/http';
import { BugReportError, BugReporter } from './pipeline/bugReport';
import { ScriptFixTicketService } from './pipeline/scriptFixTicket';
import { COMMENT_MAX, JiraCommenter } from './pipeline/jiraComment';
import { DefectReopener } from './pipeline/reopenDefect';
import { canAiReview, canManuallyVerify, needsBugReport, passedInPlaywrightMcp } from '../../contracts/domain';
import { reviewState } from '../../contracts/review';
import { healthTrend } from '../../contracts/trend';
import { ReportFrozenError } from './store/store';
import type { AiAssist } from './ai/aiAssist';
import { reviewFailure } from './ai/aiFailureReview';
import { htmlToPdf, PdfUnavailableError } from './report/pdf';
import { renderReportHtml, reportFileName } from './report/reportHtml';
import { renderScriptFixHtml, scriptFixFileName, scriptFixReportFor } from './report/scriptFixReport';

export interface AppDeps {
  store: Store;
  adapters: Adapters;
  service: AssessmentService;
  policy: () => ReleasePolicy;
  uploads: UploadService;
  webDist?: string;
  /** HTML → PDF renderer for report downloads (default: headless Chromium). */
  renderPdf?: (html: string) => Promise<Buffer>;
  /** AI behind the "Enable AI" switch (absent: the switch reports AI as unavailable). */
  aiAssist?: AiAssist;
}

const AiSettingInput = z.object({ enabled: z.boolean() });

export const WAIVER_MIN_JUSTIFICATION = 10;

const WaiverInput = z.object({
  jiraKey: z.string().trim().min(1, 'Jira key is required'),
  release: z.string().trim().min(1, 'Release is required'),
  approvedBy: z.string().trim().min(1, 'Approved by is required'),
  approverRole: z.string().trim().min(1, 'Approver role is required'),
  justification: z
    .string()
    .trim()
    .min(WAIVER_MIN_JUSTIFICATION, `Justification must be at least ${WAIVER_MIN_JUSTIFICATION} characters (why the business accepts this defect for the release)`),
  expiresAt: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), 'Expiry date is not a valid date')
    .refine((s) => Number.isNaN(Date.parse(s)) || Date.parse(s) > Date.now(), 'Expiry date must be in the future'),
});

/** Readable validation messages, e.g. "Justification must be at least 10 characters …". */
const zodDetails = (err: z.ZodError) => err.issues.map((i) => i.message);

/** "Retry count for Playwright MCP": how many times Playwright MCP re-runs each eligible failure. */
const McpAttempts = z.number().int().min(1, 'Retry count for Playwright MCP must be 1, 2 or 3').max(3, 'Retry count for Playwright MCP must be 1, 2 or 3');

const ExecutionInput = z.object({ executionId: z.string().min(1), mcpAttempts: McpAttempts.optional() });

/** Upload completion: the retry count chosen in the upload dialog, 1 by default. */
const UploadCompleteInput = z.object({ mcpAttempts: McpAttempts.default(1) });

const UploadInput = z.object({
  release: z.string().max(80).optional(),
  environment: z.string().max(80).optional(),
  build: z.string().max(120).optional(),
});

const BugReportInput = z.object({
  draft: z.object({
    project: z.string().trim().min(1, 'Choose a project'),
    issueType: z.string().trim().min(1, 'Choose an issue type'),
    summary: z.string().trim().min(5, 'Summary must be at least 5 characters').max(255),
    description: z.string().trim().min(10, 'Description must be at least 10 characters').max(30_000),
    priority: z.enum(['Highest', 'High', 'Medium', 'Low', 'Lowest']).nullable(),
    labels: z.array(z.string().trim().min(1).max(255)).max(20),
    components: z.array(z.string().trim().min(1)).max(10),
    affectsVersions: z.array(z.string().trim().min(1)).max(10),
  }),
  attachEvidence: z.boolean().default(true),
});

const WaiverDecisionInput = z.object({ declined: z.boolean({ required_error: 'declined (true or false) is required' }) });
const ManualVerificationInput = z.object({ verified: z.boolean({ required_error: 'verified (true or false) is required' }) });

const CommentInput = z.object({
  text: z.string().trim().min(5, 'Comment must be at least 5 characters').max(COMMENT_MAX, `Comment must be at most ${COMMENT_MAX} characters`),
});

const ReopenInput = z.object({
  comment: z.string().max(COMMENT_MAX, `Comment must be at most ${COMMENT_MAX} characters`).default(''),
});

type Handler =(req: Request, res: Response) => Promise<unknown> | unknown;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);

export function createApp({ store, adapters, service, policy, uploads, webDist, renderPdf = htmlToPdf, aiAssist }: AppDeps): express.Express {
  const app = express();
  const bugs = new BugReporter(store, () => adapters.defects, (id, change) => service.reevaluate(id, change));
  const fixTickets = new ScriptFixTicketService(store, () => adapters.defects);
  const comments = new JiraCommenter(store, () => adapters.defects);
  const reopener = new DefectReopener(store, () => adapters.defects, (id, change) => service.reevaluate(id, change));

  // Upload of Allure results from the dashboard: create → PUT each file (or a .zip) → complete.
  // Registered before express.json so result files (JSON) arrive as raw bytes.
  app.put(
    '/api/uploads/:uploadId/files/:name',
    express.raw({ type: () => true, limit: UPLOAD_LIMITS.fileBytes }),
    (req, res) => {
      uploads.addFile(req.params.uploadId, req.params.name, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
      res.status(204).end();
    },
  );

  app.use(express.json({ limit: '1mb' }));

  /**
   * Every change to a report (reviews, Jira actions, waiver decisions, AI validation, the script fix ticket) is
   * refused once the report is frozen, before anything is sent to Jira or the AI.
   */
  app.use('/api/assessments/:id/', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (store.getAssessment(req.params.id)?.frozen) return next(new ReportFrozenError());
    next();
  });

  app.post('/api/uploads', (req, res) => {
    const uploadId = uploads.create(UploadInput.parse(req.body ?? {}));
    res.status(201).json({ uploadId, limits: UPLOAD_LIMITS });
  });

  app.delete('/api/uploads/:uploadId', (req, res) => {
    uploads.discard(req.params.uploadId);
    res.status(204).end();
  });

  /** Validates the uploaded results, publishes them as an execution and starts its assessment (Playwright MCP included). */
  app.post('/api/uploads/:uploadId/complete', (req, res) => {
    const { mcpAttempts } = UploadCompleteInput.parse(req.body ?? {});
    const { executionId, validation } = uploads.complete(req.params.uploadId);
    service.assess(executionId, { mcpAttempts }).catch((err) => console.error(`[upload] assessment of ${executionId} failed: ${(err as Error).message}`));
    res.status(202).json({ executionId, validation, progress: service.progress(executionId) });
  });

  app.get('/api/executions/:executionId/progress', (req, res) => {
    const { executionId } = req.params;
    const live = service.progress(executionId);
    if (live) return res.json(live);
    const done = store.listAssessments().find((a) => a.executionId === executionId);
    if (!done) return res.status(404).json({ error: `No assessment for execution ${executionId}` });
    res.json({
      executionId, state: 'DONE', step: null, details: {}, startedAt: done.createdAt, updatedAt: done.createdAt,
      assessmentId: done.id, decision: done.decision, error: null,
    });
  });

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  // Application URL Playwright MCP re-runs open for each environment the upload dialog offers.
  app.get('/api/revalidation/environments', (_req, res) => res.json({ environments: adapters.revalidation.environmentUrls?.() ?? [] }));

  app.get('/api/executions', wrap(async (_req, res) => {
    const executions = await adapters.results.listExecutions();
    res.json(executions.map((e) => ({ ...e, assessed: store.hasAssessmentForExecution(e.executionId) })));
  }));

  app.get('/api/assessments', (_req, res) => res.json(store.listAssessments()));

  app.get('/api/assessments/latest', (_req, res) => {
    const a = store.latestAssessment();
    if (!a) return res.status(404).json({ error: 'No assessments yet' });
    res.json(a);
  });

  app.get('/api/assessments/:id', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    res.json(a);
  });

  /** Release health trend: pass rates of this report and the earlier reports of the same environment. */
  app.get('/api/assessments/:id/trend', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    res.json(healthTrend(a, store.assessmentsForEnvironment(a.execution.environment)));
  });

  /** The assessment as a downloadable PDF report (?inline=1 opens it in the browser instead). */
  app.get('/api/assessments/:id/report.pdf', wrap(async (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const pdf = await renderPdf(renderReportHtml(a, new Date(), healthTrend(a, store.assessmentsForEnvironment(a.execution.environment))));
    const disposition = req.query.inline ? 'inline' : 'attachment';
    res.set('Content-Disposition', `${disposition}; filename="${reportFileName(a)}"`).type('application/pdf').send(pdf);
  }));

  /** Same report as HTML (what the PDF is rendered from). */
  app.get('/api/assessments/:id/report.html', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    res.type('html').send(renderReportHtml(a, new Date(), healthTrend(a, store.assessmentsForEnvironment(a.execution.environment))));
  });

  /** Scripts to Fix Report: automation scripts that need fixing (locators, waits, changed functionality …), using earlier runs too. */
  app.get('/api/assessments/:id/script-fixes', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    res.json(scriptFixReportFor(store, a));
  });

  app.get('/api/assessments/:id/script-fixes.pdf', wrap(async (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const pdf = await renderPdf(renderScriptFixHtml(scriptFixReportFor(store, a)));
    const disposition = req.query.inline ? 'inline' : 'attachment';
    res.set('Content-Disposition', `${disposition}; filename="${scriptFixFileName(a)}"`).type('application/pdf').send(pdf);
  }));

  app.get('/api/assessments/:id/script-fixes.html', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    res.type('html').send(renderScriptFixHtml(scriptFixReportFor(store, a)));
  });

  /** Prefilled Jira ticket listing the scripts to fix; reviewed in the dashboard before it is created. */
  app.get('/api/assessments/:id/script-fixes/ticket-draft', wrap(async (req, res) => {
    res.json(await fixTickets.draft(req.params.id));
  }));

  /** Creates the reviewed "Scripts to Fix" ticket in Jira and records its key on the assessment. */
  app.post('/api/assessments/:id/script-fixes/ticket', wrap(async (req, res) => {
    const { draft } = BugReportInput.parse(req.body);
    res.status(201).json(await fixTickets.create(req.params.id, draft));
  }));

  /** "Freeze report": once no review is pending, makes the report final. Cannot be undone. */
  app.post('/api/assessments/:id/freeze', (req, res) => {
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const pending = a.failures.filter((f) => reviewState(f) === 'PENDING').length;
    if (pending) {
      return res.status(409).json({ error: `${pending} ${pending === 1 ? 'review is' : 'reviews are'} still pending: complete them before freezing the report` });
    }
    a.frozen = { frozenAt: new Date().toISOString() };
    store.saveAssessment(a);
    res.json({ assessment: a });
  });

  app.post('/api/assessments', wrap(async (req, res) => {
    const { executionId, mcpAttempts } = ExecutionInput.parse(req.body);
    res.status(201).json(await service.assess(executionId, { mcpAttempts }));
  }));

  /** Called by CI / Allure when an automation execution completes (FR-01). */
  app.post('/api/webhooks/execution-completed', wrap(async (req, res) => {
    const { executionId, mcpAttempts } = ExecutionInput.parse(req.body);
    const a = await service.assess(executionId, { mcpAttempts });
    res.status(202).json({ assessmentId: a.id, decision: a.decision.decision });
  }));

  /**
   * Marks a new failure (no Jira) as manually verified, or clears the mark. The release policy is re-applied to the
   * stored assessment (no re-run): a verified failure counts as passed and no longer fails the release criteria.
   */
  app.put('/api/assessments/:id/failures/:failureId/manual-verification', wrap(async (req, res) => {
    const { verified } = ManualVerificationInput.parse(req.body);
    const { id, failureId } = req.params;
    const a = store.getAssessment(id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const f = a.failures.find((x) => x.id === failureId);
    if (!f) return res.status(404).json({ error: 'Failure not found' });
    if (!canManuallyVerify(f)) {
      return res.status(409).json({
        error: passedInPlaywrightMcp(f)
          ? 'This test case already passed in the Playwright MCP re-run and is counted as passed'
          : needsBugReport(f)
            ? 'Playwright MCP reproduced this application defect: report the bug in Jira instead of verifying it manually'
            : f.finalAnalysis.classification === 'ENVIRONMENT'
              ? 'Environment issues are checked by the Playwright MCP re-run, not manually: report the environment issue in Jira'
              : 'Only new failures without a Jira defect can be marked as manually verified',
      });
    }
    const assessment = await service.reevaluate(id, (stored) => {
      const target = stored.failures.find((x) => x.id === failureId)!;
      target.manualVerification = verified ? { verifiedAt: new Date().toISOString() } : null;
    });
    res.json({ assessment });
  }));

  /**
   * "Record waiver: No / Yes" for an open Jira defect of the assessment. No (declined: true) means the business will
   * not accept the defect for this release: it must be fixed, and the release policy (REL-012) decides NO-GO.
   * Yes (declined: false) clears that decision so a waiver can be recorded. Re-applies the policy (no re-run).
   */
  app.put('/api/assessments/:id/defects/:key/waiver-decision', wrap(async (req, res) => {
    const { declined } = WaiverDecisionInput.parse(req.body);
    const { id, key } = req.params;
    const a = store.getAssessment(id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const linked = a.failures.filter((f) => f.jira?.issue.key === key);
    if (!linked.length) return res.status(404).json({ error: `No failure of this assessment is linked to ${key}` });
    if (declined && linked.some((f) => f.waiver)) {
      return res.status(409).json({ error: `${key} already has an approved business waiver for this release` });
    }
    const assessment = await service.reevaluate(id, (stored) => {
      for (const f of stored.failures) {
        if (f.jira?.issue.key === key) f.waiverDeclined = declined ? { declinedAt: new Date().toISOString() } : null;
      }
    });
    res.json({ assessment });
  }));

  /** Predefined comments (and comments added so far) for the Jira defect of a known open defect. */
  app.get('/api/assessments/:id/failures/:failureId/jira-comment', (req, res) => {
    res.json(comments.options(req.params.id, req.params.failureId));
  });

  /** Adds the reviewed comment to the failure's Jira defect and records it on the failure. */
  app.post('/api/assessments/:id/failures/:failureId/jira-comment', wrap(async (req, res) => {
    const { text } = CommentInput.parse(req.body);
    res.status(201).json(await comments.add(req.params.id, req.params.failureId, text));
  }));

  /** Prefilled bug report for a failure (new, application defect, reproduced by Playwright MCP); reviewed in the dashboard before submitting. */
  app.get('/api/assessments/:id/failures/:failureId/bug-draft', wrap(async (req, res) => {
    res.json(await bugs.draft(req.params.id, req.params.failureId));
  }));

  /** Creates the reviewed bug in Jira and records its key on the failure. */
  app.post('/api/assessments/:id/failures/:failureId/bug', wrap(async (req, res) => {
    const { draft, attachEvidence } = BugReportInput.parse(req.body);
    res.status(201).json(await bugs.report(req.params.id, req.params.failureId, draft, attachEvidence));
  }));

  /** The closed Jira bug a failure matches, with a prefilled comment; reviewed in the dashboard before reopening. */
  app.get('/api/assessments/:id/failures/:failureId/reopen', (req, res) => {
    res.json(reopener.options(req.params.id, req.params.failureId));
  });

  /** Reopens the failure's closed Jira bug (plus the reviewed comment) and links the failure to it. */
  app.post('/api/assessments/:id/failures/:failureId/reopen', wrap(async (req, res) => {
    const { comment } = ReopenInput.parse(req.body ?? {});
    res.json(await reopener.reopen(req.params.id, req.params.failureId, comment));
  }));

  // "Enable AI" switch: AI through OpenRouter (free NVIDIA Nemotron by default).
  app.get('/api/ai', wrap(async (_req, res) => {
    if (!aiAssist) return res.status(404).json({ error: 'AI is not available on this server' });
    res.json(await aiAssist.status());
  }));

  app.put('/api/ai', wrap(async (req, res) => {
    if (!aiAssist) return res.status(404).json({ error: 'AI is not available on this server' });
    aiAssist.setEnabled(AiSettingInput.parse(req.body).enabled);
    res.json(await aiAssist.status());
  }));

  /**
   * "Validate using AI": the AI reviews a failure the Playwright MCP re-run could not settle (different failure or
   * inconclusive) and suggests the issue and next steps. Advisory: saved on the failure, the decision is unchanged.
   */
  app.post('/api/assessments/:id/failures/:failureId/ai-review', wrap(async (req, res) => {
    if (!aiAssist?.enabled()) return res.status(409).json({ error: 'Turn on "Enable AI" first' });
    const a = store.getAssessment(req.params.id);
    if (!a) return res.status(404).json({ error: 'Assessment not found' });
    const f = a.failures.find((x) => x.id === req.params.failureId);
    if (!f) return res.status(404).json({ error: 'Failure not found' });
    if (!canAiReview(f)) return res.status(409).json({ error: 'AI validation is for failures with a different failure on re-run or an inconclusive result' });
    const health = await aiAssist.ai.health();
    if (!health.ready) return res.status(503).json({ error: health.message });
    try {
      f.aiReview = await reviewFailure(aiAssist.ai, f);
    } catch (err) {
      return res.status(502).json({ error: `AI validation failed: ${(err as Error).message}` });
    }
    store.saveAssessment(a);
    res.json({ assessment: a, review: f.aiReview });
  }));

  app.get('/api/policy',(_req, res) => res.json(policy()));

  app.get('/api/waivers', (_req, res) => res.json(store.listWaivers()));

  /**
   * Records a business waiver. With `assessmentId`, that assessment is re-evaluated against the release policy
   * (waivers and decision only; nothing is re-run through Playwright MCP) and returned as `assessment`.
   */
  app.post('/api/waivers', wrap(async (req, res) => {
    const { assessmentId, ...input } = WaiverInput.extend({ assessmentId: z.string().optional() }).parse(req.body);
    const target = assessmentId ? store.getAssessment(assessmentId) : undefined;
    if (assessmentId && !target) return res.status(404).json({ error: 'Assessment not found' });
    if (target?.frozen) throw new ReportFrozenError();
    const waiver = { id: newId('WVR'), approvedAt: new Date().toISOString(), ...input };
    store.addWaiver(waiver);
    // A waiver replaces an earlier "Record waiver: No" for the same defect.
    const assessment = assessmentId
      ? await service.reevaluate(assessmentId, (a) => {
          for (const f of a.failures) if (f.jira?.issue.key === input.jiraKey) f.waiverDeclined = null;
        })
      : undefined;
    res.status(201).json({ ...waiver, ...(assessment ? { assessment } : {}) });
  }));

  app.get('/api/artifacts/:id', (req, res) => {
    const a = store.getArtifact(req.params.id);
    if (!a) return res.status(404).json({ error: 'Artifact not found' });
    res.type(a.contentType).send(a.encoding === 'base64' ? Buffer.from(a.content, 'base64') : a.content);
  });

  if (webDist && fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      const details = zodDetails(err);
      return res.status(400).json({ error: details.length === 1 ? details[0] : 'Validation failed', details, issues: err.issues });
    }
    if (err instanceof ReportFrozenError) return res.status(409).json({ error: err.message });
    if (err instanceof UploadError) return res.status(400).json({ error: err.message, details: err.details });
    if (err instanceof BugReportError) return res.status(err.status).json({ error: err.message });
    if (err instanceof PdfUnavailableError) return res.status(503).json({ error: err.message });
    // Defect tracker refused the request (e.g. Jira 400 for a field value): show its reason instead of a bare 500.
    if (err instanceof HttpError) return res.status(502).json({ error: err.message });
    if ((err as { type?: string }).type === 'entity.too.large') {
      return res.status(413).json({ error: `File too large (maximum ${UPLOAD_LIMITS.fileBytes / 1024 / 1024} MB per file).` });
    }
    const message = (err as Error).message ?? 'Internal error';
    const status = /not found/i.test(message) ? 404 : 500;
    res.status(status).json({ error: message });
  });

  return app;
}
