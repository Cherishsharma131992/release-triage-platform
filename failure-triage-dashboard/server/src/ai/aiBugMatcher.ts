import type { JiraIssue, JiraMatch } from '../../../contracts/domain';
import type { CorrelationInput } from '../pipeline/jiraCorrelation';
import { round, textSimilarity } from '../util/text';
import type { AiClient } from './aiClient';

/**
 * Most bugs sent to the model per failure. Smaller projects send every bug; larger ones send the bugs that share the
 * most words or the component, so the prompt (and a free model's limits) stay small.
 */
export const AI_MAX_CANDIDATES = 25;
/** The model must be at least this sure that it is the same bug. */
export const AI_MIN_CONFIDENCE = 0.7;

const SYSTEM = `You are a senior QA engineer matching a failed automated test to existing Jira bugs.
A bug is the same problem only if it describes the same broken product behaviour (same feature, same wrong result), even when it is worded differently.
Sharing a component, or a generic error such as a timeout, is NOT enough. If none of the bugs is the same problem, answer null.
Respond with only a JSON object: {"key": "<Jira key of the matching bug> or null", "confidence": <number 0-1>, "reason": "<one short sentence>"}`;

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

/** The bugs to show the model: all of them, or the closest `AI_MAX_CANDIDATES` by shared words and component. */
export function shortlist(input: CorrelationInput, text: string, candidates: JiraIssue[]): JiraIssue[] {
  if (candidates.length <= AI_MAX_CANDIDATES) return candidates;
  const component = input.component.toLowerCase();
  return candidates
    .map((issue) => ({
      issue,
      score:
        textSimilarity(text, `${issue.summary} ${issue.description}`) + (issue.components.some((c) => c.toLowerCase() === component) ? 0.3 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, AI_MAX_CANDIDATES)
    .map((c) => c.issue);
}

/**
 * Finds the Jira bug that means the same as a failure when the word-based match found none: the model reads the
 * failure and the (short-listed) bugs and names the one that is the same problem, if any.
 */
export class AiBugMatcher {
  constructor(private readonly ai: AiClient) {}

  async match(input: CorrelationInput, candidates: JiraIssue[], extraErrors: string[] = []): Promise<JiraMatch | null> {
    if (!candidates.length) return null;
    const text = failureText(input, extraErrors);
    const bugs = shortlist(input, text, candidates);
    const answer = await this.ai.chatJson<{ key?: string | null; confidence?: number; reason?: string }>(
      SYSTEM,
      JSON.stringify({
        failure: text,
        candidateBugs: bugs.map((issue) => ({
          key: issue.key,
          summary: issue.summary,
          description: issue.description.slice(0, 400),
          status: issue.status,
          components: issue.components,
        })),
      }),
    );
    const chosen = bugs.find((i) => i.key === answer.key);
    const confidence = Math.max(0, Math.min(1, Number(answer.confidence ?? 0)));
    if (!chosen || confidence < AI_MIN_CONFIDENCE) return null;
    return {
      issue: chosen,
      // Below 1, which is reserved for a direct test-case link.
      score: round(Math.min(0.95, confidence)),
      method: 'AI_SEMANTIC',
      reasons: [`AI (${this.ai.cfg.model}) matched by meaning: ${answer.reason?.trim() || 'same problem, different wording'}`],
    };
  }
}
