import type { JiraIssue, JiraMatch, TestCase } from '../../../contracts/domain';
import { round, textSimilarity } from '../util/text';
import { normalizeMessage } from './fingerprint';

export const MIN_TEXT_SIMILARITY = 0.2;
export const MATCH_THRESHOLD = 0.45;

export interface CorrelationInput {
  testCaseKey: string | null;
  testName: string;
  component: string;
  release: string;
  errorMessage: string | null;
  testCase: TestCase | null;
}

/** Score added when the issue text contains the failure's exact error (see `errorCore`). */
export const SAME_ERROR_BONUS = 0.2;

const normalize = (s: string) => normalizeMessage(s, Infinity);

/**
 * The specific part of a failure's error, normalised: the message up to Playwright's call log. Only used when it
 * names a quoted value (a locator name or expected text such as 'Desk Lamp'), so a generic timeout never counts.
 */
export function errorCore(errorMessage: string | null): string | null {
  const core = normalize((errorMessage ?? '').split(/\n\s*Call log:/)[0]);
  return core.length >= 30 && /"[^"]{2,}"|'[^']{2,}'/.test(core) ? core : null;
}

/**
 * Ranks candidate Jira issues for a failure. Direct test-case links win outright; otherwise a
 * semantic score combines text similarity (failure text vs. issue summary/description) with
 * component and version alignment, plus a bonus when the issue describes the failure's exact error
 * (e.g. a bug reported for another test case that fails the same way). Text similarity must clear a
 * floor so that component/version alone never produce a match.
 */
export function correlateWithJira(input: CorrelationInput, candidates: JiraIssue[]): JiraMatch | null {
  const failureText = [input.testName, input.testCase?.objective ?? '', input.errorMessage ?? ''].join(' ');
  let best: JiraMatch | null = null;
  for (const issue of candidates) {
    const reasons: string[] = [];
    let score: number;
    let method: JiraMatch['method'];
    if (input.testCaseKey && issue.linkedTestCases.includes(input.testCaseKey)) {
      score = 1;
      method = 'TEST_CASE_LINK';
      reasons.push(`Issue is linked to test case ${input.testCaseKey}`);
    } else {
      const issueText = `${issue.summary} ${issue.description}`;
      const textSim = textSimilarity(failureText, issueText);
      if (textSim < MIN_TEXT_SIMILARITY) continue;
      const component = issue.components.some((c) => c.toLowerCase() === input.component.toLowerCase()) ? 1 : 0;
      const version = [...issue.affectsVersions, ...issue.fixVersions].includes(input.release) ? 1 : 0;
      const core = errorCore(input.errorMessage);
      const sameError = core !== null && normalize(issueText).includes(core);
      // Capped below 1, which is reserved for a direct test-case link.
      score = Math.min(0.99, 0.6 * textSim + 0.25 * component + 0.15 * version + (sameError ? SAME_ERROR_BONUS : 0));
      method = 'SEMANTIC';
      reasons.push(`Semantic similarity of failure and issue text: ${round(textSim)}`);
      if (sameError) reasons.push('Issue describes the same error');
      if (component) reasons.push(`Same component (${input.component})`);
      if (version) reasons.push(`Issue targets release ${input.release}`);
    }
    if (score >= MATCH_THRESHOLD && (!best || score > best.score)) {
      best = { issue, score: round(score), method, reasons };
    }
  }
  return best;
}
