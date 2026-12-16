import { FAILURE_CLASSIFICATIONS, type AiReview, type FailureClassification, type FailureRecord } from '../../../contracts/domain';
import type { LocalAi } from './localAi';

const SYSTEM = `You are a senior QA triage engineer. A failed automated UI test was re-run through Playwright MCP and the result did not settle the cause
(the re-run failed with a different error, or the evidence is inconclusive). Using ONLY the evidence given, decide what the real issue is and what to do next.
Allowed verdicts: ${FAILURE_CLASSIFICATIONS.join(', ')}.
- APPLICATION_DEFECT: the product behaves wrongly. AUTOMATION_SCRIPT: the test script or locator is wrong. ENVIRONMENT: service down, network, config.
- TEST_DATA: missing or wrong data. TIMING_SYNC: waits / race conditions. FLAKY: passes and fails without a change. INCONCLUSIVE: not enough evidence.
Respond with strict JSON: {"verdict": string, "confidence": <number 0-1>, "issue": "<the issue in at most 2 sentences>", "nextSteps": ["<concrete step>", "..."]} with 2 to 4 next steps.`;

const clip = (s: string | null | undefined, n: number) => (s ?? '').trim().slice(0, n);

export function reviewPrompt(f: FailureRecord): string {
  return JSON.stringify({
    test: {
      key: f.testCaseKey,
      name: f.testName,
      component: f.component,
      businessCritical: f.businessCritical,
      objective: f.testCase?.objective,
      steps: f.testCase?.steps.map((s) => ({ action: s.action, expected: s.expected })),
    },
    originalFailure: { error: clip(f.errorMessage, 1500), stackTrace: clip(f.stackTrace, 1200) },
    playwrightMcpReRun: {
      status: f.validation.status,
      summary: f.validation.summary,
      attempts: f.validation.attempts.map((a) => ({ attempt: a.attempt, status: a.status, error: clip(a.errorMessage, 800), similarityToOriginal: a.similarityToOriginal })),
    },
    currentClassification: { classification: f.finalAnalysis.classification, confidence: f.finalAnalysis.confidence, rootCause: f.finalAnalysis.rootCause },
    history: { seenBefore: f.history.seenBefore, occurrences: f.history.occurrences },
  });
}

/** Reviews one failure with the local chat model. Advisory only: the stored classification and the decision stay as they are. */
export async function reviewFailure(ai: LocalAi, f: FailureRecord): Promise<AiReview> {
  const answer = await ai.chatJson<{ verdict?: string; confidence?: number; issue?: string; nextSteps?: unknown }>(SYSTEM, reviewPrompt(f));
  const verdict = FAILURE_CLASSIFICATIONS.includes(answer.verdict as FailureClassification) ? (answer.verdict as FailureClassification) : 'INCONCLUSIVE';
  const nextSteps = Array.isArray(answer.nextSteps) ? answer.nextSteps.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 5) : [];
  if (!answer.issue?.trim() && !nextSteps.length) throw new Error('The AI returned an empty review');
  return {
    verdict,
    confidence: Math.max(0, Math.min(1, Number(answer.confidence ?? 0))),
    issue: answer.issue?.trim() ?? '',
    nextSteps,
    model: ai.cfg.chatModel,
    reviewedAt: new Date().toISOString(),
  };
}
