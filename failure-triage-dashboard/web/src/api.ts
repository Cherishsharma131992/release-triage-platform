import type { Assessment, AssessmentListItem, ExecutionSummary, Waiver } from '../../contracts/domain';

export type * from '../../contracts/domain';

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listAssessments: () => fetch('/api/assessments').then((r) => json<AssessmentListItem[]>(r)),
  getAssessment: (id: string) => fetch(`/api/assessments/${id}`).then((r) => json<Assessment>(r)),
  listExecutions: () => fetch('/api/executions').then((r) => json<Array<ExecutionSummary & { assessed: boolean }>>(r)),
  runAssessment: (executionId: string) =>
    fetch('/api/assessments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ executionId }),
    }).then((r) => json<Assessment>(r)),
  addWaiver: (w: Omit<Waiver, 'id' | 'approvedAt'>) =>
    fetch('/api/waivers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(w),
    }).then((r) => json<Waiver>(r)),
  artifactUrl: (id: string) => `/api/artifacts/${encodeURIComponent(id)}`,
};

export const pretty = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const decisionLabel = (d: string) => d.replace('_', '-');
export const pct = (n: number) => `${Math.round(n * 100)}%`;

/** True only when an LLM (openai/anthropic) did the analysis; the built-in provider is rule-based, not AI. */
export const usesAI = (model: { provider: string }) => model.provider !== 'builtin';
