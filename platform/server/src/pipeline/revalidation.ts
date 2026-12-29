import type { TestCase, ValidationAttempt, ValidationResult } from '../../../contracts/domain';
import type { RevalidationAdapter } from '../../../contracts/adapters';
import { computeFingerprint } from './fingerprint';
import { round, textSimilarity } from '../util/text';

export interface RevalidationOptions {
  attempts: number;
  similarityThreshold: number;
  /** Called before each re-execution attempt (progress reporting). */
  onAttempt?: (attempt: number, total: number) => void;
}

export interface RevalidationTarget {
  executionId: string;
  testCase: TestCase;
  errorMessage: string | null;
  stackTrace: string | null;
  originalSignature: string;
  /** The run's environment: re-runs open its application URL. */
  environment?: string | null;
}

export function notRequired(summary: string): ValidationResult {
  return { eligible: false, status: 'NOT_REQUIRED', attempts: [], summary };
}

export function notEligible(summary: string): ValidationResult {
  return { eligible: false, status: 'NOT_ELIGIBLE', attempts: [], summary };
}

/** Values in "double" or 'single' quotes (Playwright writes locators with single quotes, expected text with double). */
const quotedValues = (s: string | null) => [...(s ?? '').matchAll(/"([^"\n]{2,})"|'([^'\n]{2,})'/g)].map((m) => m[1] ?? m[2]);

/**
 * True when every quoted value in the re-run failure (e.g. the expected text MCP could not find) is also a quoted
 * value in the original error, in either quote style. Runner and MCP word the same unmet expectation differently
 * (e.g. getByRole('heading', { name: 'Desk Lamp' }) vs. Expected: "Desk Lamp" is visible), so text similarity alone misses it.
 */
export function sameUnmetExpectation(rerunError: string | null, originalError: string | null): boolean {
  const values = quotedValues(rerunError);
  const original = new Set(quotedValues(originalError));
  return values.length > 0 && values.every((v) => original.has(v));
}

/** Kinds of infrastructure failure, as Node / API clients and browsers word them. */
const INFRA_KINDS: Array<[kind: string, pattern: RegExp]> = [
  ['connection refused', /ECONNREFUSED|ERR_CONNECTION_REFUSED|connection refused/i],
  ['connection reset', /ECONNRESET|ERR_CONNECTION_RESET|socket hang up|ERR_EMPTY_RESPONSE/i],
  ['host not found', /ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED/i],
  ['connection timed out', /ETIMEDOUT|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT/i],
  ['gateway error', /\b50[234]\b|Bad Gateway|Service Unavailable|Gateway Timeout/i],
];
const infraKind = (s: string | null) => INFRA_KINDS.find(([, re]) => re.test(s ?? ''))?.[0] ?? null;
/** 127.x, localhost and *.localhost are all this machine, e.g. 127.0.0.1:4199 and inventory.develop.shop.localhost:4199. */
const LOOPBACK = /^(127(?:\.\d{1,3}){3}|localhost|.+\.localhost)$/i;
const hostPort = (s: string | null) => {
  const m = /\b((?:\d{1,3}\.){3}\d{1,3}|localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+):(\d{2,5})\b/i.exec(s ?? '');
  return m ? `${LOOPBACK.test(m[1]) ? 'loopback' : m[1].toLowerCase()}:${m[2]}` : null;
};

/**
 * True when the re-run hit the same kind of infrastructure failure as the original run (e.g. "connect ECONNREFUSED
 * 127.0.0.1:4199" from the API client vs. "net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/health" from the
 * browser), and on the same host:port when both name one. The wording differs, so text similarity alone misses it.
 */
export function sameInfrastructureFailure(rerunError: string | null, originalError: string | null): boolean {
  const kind = infraKind(originalError);
  if (!kind || infraKind(rerunError) !== kind) return false;
  const a = hostPort(rerunError), b = hostPort(originalError);
  return !a || !b || a === b;
}

/**
 * Re-executes an approved test case through Playwright MCP and compares each attempt with the
 * original failure. All attempts are run (no early exit) so intermittency can be detected.
 */
export async function revalidate(
  adapter: RevalidationAdapter,
  target: RevalidationTarget,
  opts: RevalidationOptions,
): Promise<ValidationResult> {
  const original = computeFingerprint(target.testCase.key, target.errorMessage, target.stackTrace);
  const attempts: ValidationAttempt[] = [];
  for (let i = 1; i <= opts.attempts; i++) {
    opts.onAttempt?.(i, opts.attempts);
    const executedAt = new Date().toISOString();
    try {
      const run = await adapter.runTestCase({
        executionId: target.executionId,
        testCase: target.testCase,
        attempt: i,
        originalErrorMessage: target.errorMessage,
        originalStackTrace: target.stackTrace,
        environment: target.environment ?? null,
      });
      let signature: string | null = null;
      let similarity: number | null = null;
      if (run.status === 'failed') {
        const fp = computeFingerprint(target.testCase.key, run.errorMessage, run.stackTrace);
        signature = fp.signature;
        similarity = fp.signature === target.originalSignature ? 1 : round(textSimilarity(fp.normalizedMessage, original.normalizedMessage));
        if (sameUnmetExpectation(run.errorMessage, target.errorMessage) || sameInfrastructureFailure(run.errorMessage, target.errorMessage)) {
          similarity = Math.max(similarity, 0.9);
        }
      }
      attempts.push({ attempt: i, status: run.status, durationMs: run.durationMs, errorMessage: run.errorMessage, signature, similarityToOriginal: similarity, attachments: run.attachments, executedAt });
    } catch (err) {
      attempts.push({ attempt: i, status: 'error', durationMs: 0, errorMessage: (err as Error).message, signature: null, similarityToOriginal: null, attachments: [], executedAt });
    }
  }
  const passed = attempts.filter((a) => a.status === 'passed').length;
  const errored = attempts.filter((a) => a.status === 'error').length;
  const failedSame = attempts.filter((a) => a.status === 'failed' && (a.similarityToOriginal ?? 0) >= opts.similarityThreshold).length;
  const failedOther = attempts.filter((a) => a.status === 'failed').length - failedSame;
  const n = attempts.length;

  let status: ValidationResult['status'];
  let summary: string;
  if (errored === n) {
    status = 'INCONCLUSIVE';
    summary = `All ${n} re-execution attempts errored (${attempts[0]?.errorMessage ?? 'unknown error'}).`;
  } else if (failedSame > 0 && passed === 0) {
    status = 'REPRODUCED';
    summary = `Original failure reproduced in ${failedSame}/${n} attempts with the same signature.`;
  } else if (failedSame > 0) {
    status = 'INTERMITTENT';
    summary = `Failure reproduced in ${failedSame}/${n} attempts and passed in ${passed}/${n}: intermittent.`;
  } else if (failedOther > 0) {
    status = 'DIFFERENT_FAILURE';
    summary = `Re-execution failed in ${failedOther}/${n} attempts with a different signature than the original.`;
  } else {
    status = 'NOT_REPRODUCED';
    summary = `Passed in ${passed}/${n} re-execution attempts${errored ? ` (${errored} errored)` : ''}; original failure not reproduced.`;
  }
  return { eligible: true, status, attempts, summary };
}
