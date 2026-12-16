import type { JiraIssue, JiraMatch } from '../../../contracts/domain';
import type { CorrelationInput } from '../pipeline/jiraCorrelation';
import { round } from '../util/text';
import { cosine, type LocalAi } from './localAi';

/** Bugs whose text is closest in meaning to the failure that the chat model is asked to judge. */
export const AI_SHORTLIST = 3;
/** Embedding similarity a bug needs to be short-listed (nomic-embed-text: unrelated QA texts score about 0.3–0.5). */
export const AI_MIN_SIMILARITY = 0.5;
/** The chat model must be at least this sure that it is the same bug. */
export const AI_MIN_CONFIDENCE = 0.7;

const SYSTEM = `You are a senior QA engineer matching a failed automated test to existing Jira bugs.
A bug is the same problem only if it describes the same broken product behaviour (same feature, same wrong result), even when it is worded differently.
Sharing a component, or a generic error such as a timeout, is NOT enough. If none of the bugs is the same problem, answer null.
Respond with strict JSON: {"key": "<Jira key of the matching bug> or null", "confidence": <number 0-1>, "reason": "<one short sentence>"}`;

const firstPart = (error: string) => error.split(/\n\s*Call log:/)[0].trim().slice(0, 400);

export function failureText(input: CorrelationInput, extraErrors: string[] = []): string {
  const errors = [...new Set([input.errorMessage, ...extraErrors].filter((e): e is string => !!e?.trim()).map(firstPart))];
  return [
    `Test: ${input.testName}`,
    input.testCase?.objective && input.testCase.objective !== input.testName ? `Objective: ${input.testCase.objective}` : '',
    input.testCase?.steps.length ? `Steps: ${input.testCase.steps.slice(0, 6).map((s) => s.action).join('; ')}` : '',
    `Component: ${input.component}`,
    ...errors.map((e) => `Error: ${e}`),
  ]
    .filter(Boolean)
    .join('\n');
}

const issueText = (i: JiraIssue) => `${i.summary}\n${i.description.slice(0, 800)}\nComponents: ${i.components.join(', ')}`;

/**
 * Finds the Jira bug that means the same as a failure when the word-based match found none: embeddings short-list the
 * closest bugs, then the chat model decides whether one of them is the same problem.
 */
export class AiBugMatcher {
  /** Bug vectors, by key and last update, so each bug is embedded once per process. */
  private readonly vectors = new Map<string, number[]>();

  constructor(private readonly ai: LocalAi) {}

  async match(input: CorrelationInput, candidates: JiraIssue[], extraErrors: string[] = []): Promise<JiraMatch | null> {
    if (!candidates.length) return null;
    const text = failureText(input, extraErrors);
    const missing = candidates.filter((i) => !this.vectors.has(this.cacheKey(i)));
    const [query, ...docs] = await this.ai.embed([`search_query: ${text}`, ...missing.map((i) => `search_document: ${issueText(i)}`)]);
    missing.forEach((i, n) => this.vectors.set(this.cacheKey(i), docs[n]));

    const shortlist = candidates
      .map((issue) => ({ issue, similarity: cosine(query, this.vectors.get(this.cacheKey(issue))!) }))
      .filter((c) => c.similarity >= AI_MIN_SIMILARITY)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, AI_SHORTLIST);
    if (!shortlist.length) return null;

    const answer = await this.ai.chatJson<{ key?: string | null; confidence?: number; reason?: string }>(
      SYSTEM,
      JSON.stringify({
        failure: text,
        candidateBugs: shortlist.map(({ issue }) => ({
          key: issue.key,
          summary: issue.summary,
          description: issue.description.slice(0, 800),
          status: issue.status,
          components: issue.components,
        })),
      }),
    );
    const chosen = shortlist.find((c) => c.issue.key === answer.key);
    const confidence = Math.max(0, Math.min(1, Number(answer.confidence ?? 0)));
    if (!chosen || confidence < AI_MIN_CONFIDENCE) return null;
    return {
      issue: chosen.issue,
      // Below 1, which is reserved for a direct test-case link.
      score: round(Math.min(0.95, confidence)),
      method: 'AI_SEMANTIC',
      reasons: [
        `Local AI (${this.ai.cfg.chatModel}) matched by meaning: ${answer.reason?.trim() || 'same problem, different wording'}`,
        `Meaning similarity of failure and issue text: ${round(chosen.similarity)}`,
      ],
    };
  }

  private cacheKey(i: JiraIssue): string {
    return `${i.key}|${i.updated}`;
  }
}
