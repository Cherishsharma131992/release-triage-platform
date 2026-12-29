import { isManuallyVerified, type Assessment, type FailureClassification, type FailureRecord } from './domain';

/**
 * "Scripts to Fix Report": which automation scripts need fixing, grouped by the kind of fix, with suggested changes.
 * Built from this run's failures and the failure history of earlier runs. Deterministic: no AI involved, except that an
 * existing "Validate using AI" review of a failure is shown as extra advice.
 */

export type ScriptFixCategory = 'LOCATOR' | 'WAIT_SYNC' | 'FUNCTIONALITY_CHANGE' | 'SCRIPT_ERROR' | 'TEST_DATA' | 'FLAKY';
export type ScriptFixPriority = 'HIGH' | 'MEDIUM' | 'LOW';

/** One failure of an earlier run (from the failure history). */
export interface PastFailure {
  executionId: string;
  release: string;
  build: string;
  executedAt: string;
  testCaseKey: string | null;
  normalizedMessage: string;
  classification: FailureClassification | null;
}

export interface ScriptFixPast {
  /** Earlier runs in which this test failed. */
  failedRuns: number;
  /** Of those, runs in which it failed for an automation reason (script, timing, flaky, test data). */
  scriptRuns: number;
  releases: string[];
  lastFailed: string | null;
}

export interface ScriptFixItem {
  testCaseKey: string | null;
  testName: string;
  testCaseUrl: string | null;
  component: string | null;
  businessCritical: boolean;
  category: ScriptFixCategory;
  priority: ScriptFixPriority;
  /** False: the test passed (or did not run) this time and is listed because of earlier runs. */
  inThisRun: boolean;
  /** Script file and line of the failing step, e.g. "tests/pages/ProfilePage.ts:88". */
  location: string | null;
  /** Page-object / helper method of the failing step, e.g. "ProfilePage.uploadAvatar". */
  method: string | null;
  error: string;
  /** Why the failure is in this category. */
  reason: string;
  fixes: string[];
  /** Next steps from "Validate using AI", when that review saw a script problem. */
  aiAdvice: string[];
  past: ScriptFixPast;
}

export interface ScriptFixGroup {
  category: ScriptFixCategory;
  label: string;
  description: string;
  items: ScriptFixItem[];
}

export interface ScriptFixReport {
  assessmentId: string;
  release: string;
  build: string;
  generatedAt: string;
  /** Earlier runs whose failure history was used. */
  pastRunsAnalysed: number;
  total: number;
  groups: ScriptFixGroup[];
  /** Failures of this run left out, by reason (not a script problem, or not settled yet). */
  notIncluded: Array<{ reason: string; tests: string[] }>;
}

export const SCRIPT_FIX_CATEGORIES: Record<ScriptFixCategory, { label: string; description: string }> = {
  LOCATOR: { label: 'Locator issues', description: 'The script cannot find the element, finds more than one, or uses a locator the page object never defined.' },
  WAIT_SYNC: { label: 'Wait / synchronization issues', description: 'The element or result was there, but not yet: the script checks too early or waits too briefly.' },
  FUNCTIONALITY_CHANGE: { label: 'Functionality changes', description: 'The application works but behaves differently from what the script expects: the expected values or flow are out of date.' },
  SCRIPT_ERROR: { label: 'Script code errors', description: 'A bug in the automation code itself (wrong call, renamed helper, undefined variable).' },
  TEST_DATA: { label: 'Test data / setup issues', description: 'The data the test relies on is missing, used up or conflicting in the test environment.' },
  FLAKY: { label: 'Flaky / unstable tests', description: 'The test passes and fails on the same build without a clear signature: it depends on order, shared state or timing.' },
};
const ORDER: ScriptFixCategory[] = ['LOCATOR', 'WAIT_SYNC', 'FUNCTIONALITY_CHANGE', 'SCRIPT_ERROR', 'TEST_DATA', 'FLAKY'];

const SCRIPT_CLASSES: FailureClassification[] = ['AUTOMATION_SCRIPT', 'TIMING_SYNC', 'FLAKY', 'TEST_DATA'];
const N = '(?:\\d+|<n>)'; // numbers are "<n>" in the normalized history messages

const LOCATOR_SELECTOR = /strict mode violation|resolved to \S+ elements|Invalid selector|Unknown engine|is not a valid selector|No (?:node|element)s? (?:found|match)|element\(s\) not found/i;
const LOCATOR_UNDEFINED = /Cannot read propert(?:y|ies) of (?:undefined|null) \(reading '(click|fill|type|press|check|uncheck|hover|setInputFiles|selectOption|locator|getBy\w+|textContent|innerText|inputValue|isVisible|waitFor|focus|dblclick)'\)/i;
const WAIT_STATE = /element is not (?:stable|visible|attached|enabled|editable)|detached from (?:the )?DOM|waiting for (?:animation|navigation|load state|event)|Received:\s*"[^"]*(?:loading|please wait|…|\.\.\.)/i;
const TIMEOUT = new RegExp(`TimeoutError|Timeout ${N}\\s?ms exceeded|exceeded (?:the )?timeout`, 'i');
const WAITING_FOR_ELEMENT = /waiting for (?:locator|selector|getBy\w+)/i;
const ASYNC_RESULT = /\bpoll(?:ed|ing)?\b|mailbox|returned 0 messages|eventually|not yet (?:available|ready)|still processing|queue/i;
const CODE_ERROR = /ReferenceError|SyntaxError|is not a function|is not defined|TypeError|Cannot find module/i;
const MISMATCH = /Expected[^\n]*\n?[^\n]*Received/i;

const firstLine = (s: string | null | undefined) => (s ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
/** The first lines of an error message (the first line alone is often just "expect(…).toContain(expected)"). */
const errorLines = (s: string | null | undefined, n = 4) =>
  (s ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('at ')).slice(0, n).join('\n');
/** Error text without stack frames, so file and runtime names (e.g. node:internal task_queues) do not trigger patterns. */
const messageOnly = (s: string) => s.split('\n').filter((l) => !/^\s*at /.test(l)).join('\n');
const quoted = (s: string, re: RegExp) => re.exec(s)?.[1]?.trim() ?? null;
const locatorIn = (s: string) =>
  quoted(s, /((?:getBy\w+|locator|page\.locator|\$\$?)\((?:[^()]|\([^()]*\))*\))/) ?? quoted(s, /waiting for ((?:locator|selector)\s*\([^)]*\))/i);

/** First stack frame in the test project (not node_modules / node internals): file:line and method. */
export function scriptLocation(stack: string | null, fallbackPath: string | null): { location: string | null; method: string | null } {
  for (const raw of (stack ?? '').split('\n')) {
    const l = raw.trim();
    if (!l.startsWith('at ') || l.includes('node_modules') || l.includes('node:internal')) continue;
    const m = /^at (?:(.+?) \()?(.+?):(\d+):\d+\)?$/.exec(l);
    if (!m) continue;
    const file = m[2].replace(/\\/g, '/');
    const rel = /(?:^|\/)((?:automation-scripts|tests?|e2e|specs?|src|pages|page-objects)\/.*)$/.exec(file)?.[1] ?? file.split('/').pop()!;
    return { location: `${rel}:${m[3]}`, method: m[1] ?? null };
  }
  return { location: fallbackPath, method: null };
}

/** The fix category of an automation failure, from its error text, classification and re-run outcome. */
export function scriptFixCategory(
  classification: FailureClassification,
  text: string,
  rerun: 'REPRODUCED' | 'INTERMITTENT' | 'NOT_REPRODUCED' | string | null = null,
): { category: ScriptFixCategory; reason: string } {
  text = messageOnly(text);
  if (LOCATOR_SELECTOR.test(text)) return { category: 'LOCATOR', reason: 'The locator matched no element or several elements, or is not a valid selector.' };
  const undef = LOCATOR_UNDEFINED.exec(text);
  if (undef) {
    return { category: 'LOCATOR', reason: `The script called ${undef[1]}() on an element that is undefined: the page object does not define or initialise that locator.` };
  }
  if (classification === 'TEST_DATA') return { category: 'TEST_DATA', reason: 'The error points to missing or conflicting test data.' };
  if (WAIT_STATE.test(text)) return { category: 'WAIT_SYNC', reason: 'The element was found but was not ready yet (moving, hidden, detached or still loading).' };
  if (ASYNC_RESULT.test(text)) return { category: 'WAIT_SYNC', reason: 'The script checked for an asynchronous result (e-mail, job, queue) before it arrived.' };
  if (TIMEOUT.test(text) && WAITING_FOR_ELEMENT.test(text)) {
    return rerun === 'NOT_REPRODUCED' || rerun === 'INTERMITTENT' || classification === 'FLAKY'
      ? { category: 'WAIT_SYNC', reason: 'Timed out waiting for an element that appeared on a re-run: the wait is too short or waits for the wrong state.' }
      : { category: 'LOCATOR', reason: 'Timed out waiting for an element that never appeared, also on re-run: the locator has probably changed.' };
  }
  if (TIMEOUT.test(text)) return { category: 'WAIT_SYNC', reason: 'The script timed out waiting for the application.' };
  if (classification === 'AUTOMATION_SCRIPT' && CODE_ERROR.test(text)) return { category: 'SCRIPT_ERROR', reason: 'A runtime error in the automation code.' };
  if (classification === 'AUTOMATION_SCRIPT' && MISMATCH.test(text)) {
    return { category: 'FUNCTIONALITY_CHANGE', reason: 'Tracked as an automation issue: the application now shows a different value than the script expects.' };
  }
  if (classification === 'TIMING_SYNC') return { category: 'WAIT_SYNC', reason: 'Classified as a timing / synchronization issue.' };
  if (classification === 'FLAKY') return { category: 'FLAKY', reason: 'Passes and fails on the same build without a stable error.' };
  return { category: 'SCRIPT_ERROR', reason: 'Classified as an automation script issue.' };
}

const expectedReceived = (text: string) => {
  const exp = quoted(text, /Expected(?: pattern| substring| string)?:\s*(.+)/i);
  const rec = quoted(text, /Received(?: string)?:\s*(.+)/i);
  return exp && rec ? { exp, rec } : null;
};

function fixesFor(category: ScriptFixCategory, text: string, where: string | null, method: string | null): string[] {
  text = messageOnly(text);
  const at = where ? ` (${where})` : '';
  const loc = locatorIn(text);
  switch (category) {
    case 'LOCATOR': {
      const undef = LOCATOR_UNDEFINED.exec(text);
      if (undef) {
        return [
          `Define and initialise the element used for ${undef[1]}() in ${method?.split('.')[0] ?? 'the page object'}${at}, e.g. in the constructor: this.x = page.getByRole(…) / page.getByTestId(…).`,
          'Check the property name where it is used matches the one defined (a rename in the page object leaves it undefined).',
          'Prefer user-facing locators (getByRole, getByLabel, getByTestId) over CSS / XPath tied to the layout.',
        ];
      }
      return [
        loc ? `Open the page and check that ${loc} still matches exactly one element; update it to the current UI.` : `Open the page and check the locator used${at} still matches exactly one element; update it to the current UI.`,
        'If several elements match, narrow it: filter({ hasText }), a parent locator, or a unique data-testid.',
        'Prefer user-facing locators (getByRole, getByLabel, getByTestId) over CSS / XPath tied to the layout.',
        'Ask the developers to add a stable data-testid where the UI has none.',
      ];
    }
    case 'WAIT_SYNC':
      return [
        `Replace fixed sleeps and one-off checks${at} with web-first assertions that retry: await expect(locator).toBeVisible() / toHaveText(…).`,
        ASYNC_RESULT.test(text)
          ? 'Poll for the asynchronous result with expect.poll(…, { timeout }) or expect(…).toPass() instead of a single check.'
          : 'Wait for what the step depends on: page.waitForResponse for the API call behind the element, or waitForLoadState.',
        /stable|animation/i.test(text) ? 'Wait for the animation to finish, or turn animations off in the test config (reducedMotion / CSS).' : 'Give slow steps an explicit, longer timeout rather than raising the global timeout.',
        'Avoid waitForTimeout(): it is either too short on a slow run or wastes time on a fast one.',
      ];
    case 'FUNCTIONALITY_CHANGE': {
      const er = expectedReceived(text);
      return [
        'Confirm with the product owner or the release notes that the new behaviour is intended.',
        er ? `Update the expected value${at}: the script expects ${er.exp}, the application now gives ${er.rec}.` : `Update the expected values and steps${at} to the current behaviour.`,
        'Update the test case steps in TestRail / Zephyr so the manual and automated test agree.',
        'If the change is not intended, report it as a bug instead of changing the script.',
      ];
    }
    case 'SCRIPT_ERROR':
      return [
        `Fix the code error${at}: ${firstLine(text)}`,
        'Look for helpers or page-object methods that were renamed, removed or now return something else.',
        'Run the test locally with --debug or open its trace (npx playwright show-trace) to see the failing line.',
      ];
    case 'TEST_DATA': {
      const id = quoted(text, /\b((?:SKU|ID|USER|ACC|ORDER)[-_][A-Z0-9-]+)\b/i);
      return [
        id ? `Create or re-seed ${id} in the test environment, then re-run.` : 'Create or re-seed the data the test needs in the test environment, then re-run.',
        'Let the test create its own data (API call in beforeEach) and clean it up afterwards, instead of relying on shared data.',
        'Use unique values (timestamp / UUID) so repeated runs do not collide ("already exists", duplicate key).',
      ];
    }
    case 'FLAKY':
      return [
        'Run it repeatedly (npx playwright test <file> --repeat-each=20) to find the unstable step.',
        'Remove dependencies on test order and shared state: each test sets up and cleans up its own data.',
        'Use web-first assertions for the unstable step instead of fixed waits.',
        'Quarantine it (tag it, or test.fixme) until fixed, so it does not block releases.',
      ];
  }
}

const isScriptClass = (c: FailureClassification | null): c is FailureClassification => !!c && SCRIPT_CLASSES.includes(c);
const keyOf = (f: { testCaseKey: string | null; testName?: string }) => f.testCaseKey ?? f.testName ?? '';

function pastFor(key: string | null, past: PastFailure[]): ScriptFixPast {
  const mine = key ? past.filter((p) => p.testCaseKey === key) : [];
  const runs = new Set(mine.map((p) => p.executionId));
  const scriptRuns = new Set(mine.filter((p) => isScriptClass(p.classification)).map((p) => p.executionId));
  return {
    failedRuns: runs.size,
    scriptRuns: scriptRuns.size,
    releases: [...new Set(mine.map((p) => p.release))],
    lastFailed: mine.length ? mine.reduce((a, b) => (a.executedAt > b.executedAt ? a : b)).build : null,
  };
}

function priority(businessCritical: boolean, inThisRun: boolean, past: ScriptFixPast): ScriptFixPriority {
  if (businessCritical || (inThisRun && past.scriptRuns >= 1) || past.scriptRuns >= 3) return 'HIGH';
  return inThisRun || past.scriptRuns >= 2 ? 'MEDIUM' : 'LOW';
}

/** Why a failure of this run is not a script fix (null: it is one). */
function exclusion(f: FailureRecord): string | null {
  const c = f.finalAnalysis.classification;
  if (isScriptClass(c)) return null;
  if ((c === 'APPLICATION_DEFECT' || c === 'INCONCLUSIVE') && isManuallyVerified(f)) return null;
  if (f.aiReview && isScriptClass(f.aiReview.verdict)) return null;
  if (c === 'ENVIRONMENT') return 'Environment issue (not a script problem)';
  if (c === 'APPLICATION_DEFECT') return f.jira ? 'Known Jira product defect (not a script problem)' : 'Probable product defect (not a script problem)';
  return 'Inconclusive: verify by hand or "Validate using AI" first';
}

/**
 * @param past failure history of earlier runs (any order; records of this run's execution are ignored).
 * @param details optional details of tests that only failed in earlier runs (name, script, stack), by test case key.
 */
export function buildScriptFixReport(
  a: Assessment,
  past: PastFailure[],
  details: Map<string, Pick<FailureRecord, 'testName' | 'testCase' | 'component' | 'businessCritical' | 'scriptPath' | 'stackTrace' | 'errorMessage'>> = new Map(),
  generatedAt = new Date(),
): ScriptFixReport {
  const earlier = past.filter((p) => p.executionId !== a.execution.executionId && p.executedAt <= a.execution.finishedAt);
  const items: ScriptFixItem[] = [];
  const excluded = new Map<string, string[]>();

  for (const f of a.failures) {
    const why = exclusion(f);
    if (why) {
      excluded.set(why, [...(excluded.get(why) ?? []), keyOf(f)]);
      continue;
    }
    const text = `${f.errorMessage ?? ''}\n${f.stackTrace ?? ''}`;
    const verifiedByHand = !isScriptClass(f.finalAnalysis.classification) && isManuallyVerified(f);
    const fromAi = !verifiedByHand && !isScriptClass(f.finalAnalysis.classification) ? f.aiReview!.verdict : null;
    const { category, reason } = verifiedByHand
      ? {
          category: 'FUNCTIONALITY_CHANGE' as const,
          reason: `Verified by hand as working, but the script still fails: its expected values or flow are probably out of date.`,
        }
      : scriptFixCategory(fromAi ?? f.finalAnalysis.classification, text, f.validation.status);
    const { location, method } = scriptLocation(f.stackTrace, f.scriptPath);
    const p = pastFor(f.testCaseKey, earlier);
    items.push({
      testCaseKey: f.testCaseKey,
      testName: f.testName,
      testCaseUrl: f.testCase?.url ?? null,
      component: f.component,
      businessCritical: f.businessCritical,
      category,
      priority: priority(f.businessCritical, true, p),
      inThisRun: true,
      location,
      method,
      error: errorLines(f.errorMessage) || '(no error message)',
      reason: fromAi ? `${reason} ("Validate using AI" saw a ${fromAi.replace(/_/g, ' ').toLowerCase()} issue.)` : reason,
      fixes: fixesFor(category, text, location, method),
      aiAdvice: f.aiReview && isScriptClass(f.aiReview.verdict) ? f.aiReview.nextSteps : [],
      past: p,
    });
  }

  // Tests that pass now but failed for automation reasons in 2+ earlier runs: still unstable scripts.
  const failingNow = new Set(a.failures.map((f) => f.testCaseKey).filter(Boolean));
  const byTest = new Map<string, PastFailure[]>();
  for (const p of earlier) if (p.testCaseKey && !failingNow.has(p.testCaseKey)) byTest.set(p.testCaseKey, [...(byTest.get(p.testCaseKey) ?? []), p]);
  for (const [key, recs] of byTest) {
    const p = pastFor(key, earlier);
    if (p.scriptRuns < 2) continue;
    const scriptRecs = recs.filter((r) => isScriptClass(r.classification)).sort((x, y) => (x.executedAt < y.executedAt ? 1 : -1));
    const latest = scriptRecs[0];
    const d = details.get(key);
    const text = d ? `${d.errorMessage ?? ''}\n${d.stackTrace ?? ''}` : latest.normalizedMessage;
    const kinds = new Set(scriptRecs.map((r) => r.classification));
    let { category, reason } = scriptFixCategory(latest.classification!, text, kinds.size > 1 ? 'INTERMITTENT' : null);
    if (category === 'LOCATOR' && !LOCATOR_SELECTOR.test(text) && !LOCATOR_UNDEFINED.test(text)) category = 'WAIT_SYNC';
    if (latest.classification === 'FLAKY' && category !== 'WAIT_SYNC') ({ category, reason } = { category: 'FLAKY', reason: 'Classified as flaky in earlier runs.' });
    const { location, method } = d ? scriptLocation(d.stackTrace, d.scriptPath) : { location: null, method: null };
    items.push({
      testCaseKey: key,
      testName: d?.testName ?? key,
      testCaseUrl: d?.testCase?.url ?? null,
      component: d?.component ?? null,
      businessCritical: d?.businessCritical ?? false,
      category,
      priority: priority(d?.businessCritical ?? false, false, p),
      inThisRun: false,
      location,
      method,
      error: errorLines(d?.errorMessage) || latest.normalizedMessage.slice(0, 200),
      reason: `Passed in this run, but failed for automation reasons in ${p.scriptRuns} earlier runs. ${reason}`,
      fixes: fixesFor(category, text, location, method),
      aiAdvice: [],
      past: p,
    });
  }

  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  const groups = ORDER.map((category) => ({
    category,
    ...SCRIPT_FIX_CATEGORIES[category],
    items: items
      .filter((i) => i.category === category)
      .sort((x, y) => rank[x.priority] - rank[y.priority] || Number(y.inThisRun) - Number(x.inThisRun) || keyOf(x).localeCompare(keyOf(y))),
  })).filter((g) => g.items.length);

  return {
    assessmentId: a.id,
    release: a.execution.release,
    build: a.execution.build,
    generatedAt: generatedAt.toISOString(),
    pastRunsAnalysed: new Set(earlier.map((p) => p.executionId)).size,
    total: items.length,
    groups,
    notIncluded: [...excluded].map(([reason, tests]) => ({ reason, tests })),
  };
}
