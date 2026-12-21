import fs from 'fs';
import { describe, expect, it } from 'vitest';
import type { FailureRecord } from '../../contracts/domain';
import { evaluatePolicy } from '../src/policy/engine';
import { parsePolicy } from '../src/policy/policy';
import { POLICY_PATH } from './helpers';

describe('policy loader', () => {
  it('loads and hashes the default policy', () => {
    const p = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
    expect(p.rules).toHaveLength(12);
    expect(p.hash).toHaveLength(12);
  });

  it('rejects unknown checks', () => {
    const bad = fs.readFileSync(POLICY_PATH, 'utf8').replace('check: min-pass-rate', 'check: vibes');
    expect(() => parsePolicy(bad)).toThrow();
  });
});

describe('policy engine decision summary', () => {
  const policy = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
  // Business-critical German VAT failure, reproduced by Playwright MCP, no Jira defect: flagged by REL-003 and REL-004.
  const failure = (id: string, key: string, name: string) =>
    ({
      id, resultId: id, testCaseKey: key, testName: name, component: 'Checkout', businessCritical: true, testPriority: 'Critical',
      category: 'NEW_NO_JIRA', jira: null, waiver: null,
      finalAnalysis: { classification: 'APPLICATION_DEFECT', confidence: 0.9 },
      validation: { status: 'REPRODUCED', summary: 'reproduced 3/3' },
    }) as unknown as FailureRecord;
  const ctx = {
    release: '1.0.0',
    health: { total: 10, passed: 8, failed: 2, broken: 0, skipped: 0, executed: 10, passRate: 80 },
    failures: [failure('f1', 'C76', 'German VAT on Office Chair'), failure('f2', 'C77', 'German VAT on a multi-item cart')],
    integrations: [],
  };

  it('lists each failing test once in the release blockers, grouped by reason, even when several rules flag it', () => {
    const { decision } = evaluatePolicy(policy, ctx);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-001', 'REL-003', 'REL-004', 'REL-005', 'REL-010']);
    expect(decision.blockers).toEqual([
      'Pass rate 80% vs. required 90%',
      'Reproduced via Playwright MCP, no Jira defect: C76, C77',
      expect.stringMatching(/^Risk score \d+(\.\d+)? vs\. maximum 60$/),
    ]);
    // The test case names are kept for the hover, not written in the line.
    expect(decision.blockerGroups![1]).toEqual({
      reason: 'Reproduced via Playwright MCP, no Jira defect',
      items: [
        { id: 'C76', title: 'German VAT on Office Chair' },
        { id: 'C77', title: 'German VAT on a multi-item cart' },
      ],
    });
    // Each rule still keeps its own evidence for the criteria panel.
    expect(decision.criteria.find((c) => c.ruleId === 'REL-004')!.evidence).toEqual([
      'C76 German VAT on Office Chair (Checkout)',
      'C77 German VAT on a multi-item cart (Checkout)',
    ]);
  });
});

describe('reproduced application defect not reported in Jira (REL-010)', () => {
  const policy = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
  // C90 (sample-hold): normal priority, not business-critical, reproduced by Playwright MCP, no Jira bug. 9/10 passed = 90%.
  const c90 = {
    id: 'f1', resultId: 'f1', testCaseKey: 'C90', testName: 'Product search is case-insensitive', component: 'Catalog',
    businessCritical: false, testPriority: 'Normal', status: 'failed', category: 'NEW_NO_JIRA', jira: null, waiver: null,
    reportedDefect: null, manualVerification: null,
    finalAnalysis: { classification: 'APPLICATION_DEFECT', confidence: 0.8 },
    validation: { status: 'REPRODUCED', summary: 'reproduced 3/3', attempts: [{ status: 'failed' }, { status: 'failed' }, { status: 'failed' }] },
  } as unknown as FailureRecord;
  const ctx = (f: FailureRecord) => ({
    release: '1.0.0',
    health: { total: 10, passed: 9, failed: 1, broken: 0, skipped: 0, executed: 10, passRate: 90 },
    failures: [f],
    integrations: [],
  });

  it('is NO-GO while the bug is waiting for "Report bug in Jira", even at 90% and low risk', () => {
    const { decision } = evaluatePolicy(policy, ctx(c90));
    expect(decision.passRate).toBe(90);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-010']);
    expect(decision.blockers).toEqual([
      'Reproduced via Playwright MCP, report the bug in Jira: C90',
    ]);
  });

  it('still holds once reported (REL-006 asks for a waiver), and is GO only after the waiver', () => {
    const issue = { key: 'SCRUM-30', summary: 'Search is case-sensitive', severity: 'Major', priority: 'Medium', status: 'To Do', statusCategory: 'To Do' };
    const reported = {
      ...c90, category: 'KNOWN_OPEN_DEFECT', reportedDefect: { key: 'SCRUM-30' }, jira: { issue, score: 1, method: 'TEST_CASE_LINK', reasons: [] },
    } as unknown as FailureRecord;
    const afterReport = evaluatePolicy(policy, ctx(reported)).decision;
    expect(afterReport.decision).toBe('HOLD');
    expect(afterReport.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-006']);

    const waived = { ...reported, waiver: { approvedBy: 'qa lead', approverRole: 'VP', expiresAt: '2099-01-01T00:00:00Z' } } as unknown as FailureRecord;
    expect(evaluatePolicy(policy, ctx(waived)).decision.decision).toBe('GO');
  });
});

describe('declined waiver ("Record waiver: No", REL-012)', () => {
  const policy = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
  const known = (severity: string, declined: boolean) =>
    ({
      id: 'f1', resultId: 'f1', testCaseKey: 'C40', testName: 'Apply promo code in cart', component: 'Cart', businessCritical: false,
      testPriority: 'Normal', status: 'failed', category: 'KNOWN_OPEN_DEFECT', waiver: null,
      jira: { issue: { key: 'SCRUM-40', summary: 'Promo code ignored', severity, priority: 'Medium', status: 'To Do', statusCategory: 'To Do' }, score: 1, method: 'TEST_CASE_LINK', reasons: [] },
      waiverDeclined: declined ? { declinedAt: '2026-12-21T10:00:00Z' } : null,
      finalAnalysis: { classification: 'APPLICATION_DEFECT', confidence: 0.9 },
      validation: { status: 'NOT_REQUIRED', summary: '', attempts: [] },
    }) as unknown as FailureRecord;
  const ctx = (f: FailureRecord) => ({
    release: '1.0.0',
    health: { total: 10, passed: 9, failed: 1, broken: 0, skipped: 0, executed: 10, passRate: 90 },
    failures: [f],
    integrations: [],
  });
  const failedRules = (f: FailureRecord) => evaluatePolicy(policy, ctx(f)).decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId);

  it('is HOLD while the waiver is undecided, NO-GO once it is declined', () => {
    expect(failedRules(known('Minor', false))).toEqual(['REL-006']);
    const { decision, impacts } = evaluatePolicy(policy, ctx(known('Minor', true)));
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-012']);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.blockers).toEqual(['Waiver declined: open defect must be fixed before release: SCRUM-40']);
    expect(decision.outstandingValidations).toEqual([]);
    expect(impacts.f1.releaseImpact).toBe('BLOCKING');
  });

  it('moves a blocking defect from "waiting for a waiver" (HOLD) to the release blockers', () => {
    expect(failedRules(known('Critical', false))).toEqual(['REL-002']);
    const { decision } = evaluatePolicy(policy, ctx(known('Critical', true)));
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-012']);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.outstandingValidations).toEqual([]);
  });

  it('is overruled by an approved waiver', () => {
    const waived = { ...known('Minor', true), waiver: { approvedBy: 'qa lead', approverRole: 'VP', expiresAt: '2099-01-01T00:00:00Z' } } as unknown as FailureRecord;
    expect(evaluatePolicy(policy, ctx(waived)).decision.decision).toBe('GO');
  });
});

describe('different failure on Playwright MCP re-run (REL-011)', () => {
  const policy = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
  // C56 (sample-selected): normal priority, not business-critical; the re-run failed with a different error. 9/10 passed.
  const c56 = (verified: boolean) =>
    ({
      id: 'f1', resultId: 'f1', testCaseKey: 'C56', testName: 'VAT line shows on the cart', component: 'Checkout',
      businessCritical: false, testPriority: 'Normal', status: 'failed', category: 'NEW_NO_JIRA', jira: null, waiver: null, reportedDefect: null,
      manualVerification: verified ? { verifiedAt: '2026-12-15T10:00:00Z' } : null,
      finalAnalysis: { classification: 'INCONCLUSIVE', confidence: 0.4 },
      validation: { status: 'DIFFERENT_FAILURE', summary: 'Re-execution failed in 1/1 attempts with a different signature than the original.', attempts: [{ status: 'failed' }] },
    }) as unknown as FailureRecord;
  const ctx = (f: FailureRecord) => ({
    release: '1.0.0',
    health: { total: 10, passed: 9, failed: 1, broken: 0, skipped: 0, executed: 10, passRate: 90 },
    failures: [f],
    integrations: [],
  });

  it('is NO-GO while the test case is not manually verified, even at 90% and low risk', () => {
    const { decision } = evaluatePolicy(policy, ctx(c56(false)));
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-011']);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.blockers).toEqual(['Different failure on Playwright MCP re-run, not manually verified: C56']);
  });

  it('lists several such test cases on one line, with their names only on hover', () => {
    const c57 = { ...c56(false), id: 'f2', resultId: 'f2', testCaseKey: 'C57', testName: 'Loyalty customer can sign in' } as FailureRecord;
    const { decision } = evaluatePolicy(policy, { ...ctx(c56(false)), failures: [c56(false), c57] });
    expect(decision.blockers).toContain('Different failure on Playwright MCP re-run, not manually verified: C56, C57');
    expect(decision.blockerGroups!.find((g) => g.reason.startsWith('Different failure'))!.items).toEqual([
      { id: 'C56', title: 'VAT line shows on the cart' },
      { id: 'C57', title: 'Loyalty customer can sign in' },
    ]);
  });

  it('passes once the test case is manually verified', () => {
    const { decision } = evaluatePolicy(policy, ctx(c56(true)));
    expect(decision.criteria.find((c) => c.ruleId === 'REL-011')!.passed).toBe(true);
    expect(decision.decision).toBe('GO');
  });
});

describe('pass rate after Playwright MCP re-runs', () => {
  const policyText = fs.readFileSync(POLICY_PATH, 'utf8');
  // C54: timed out in automation (800 ms), passed on all Playwright MCP re-runs.
  const timeout = {
    id: 'f1', resultId: 'f1', testCaseKey: 'C54', testName: 'Recommendations load', component: 'Catalog', businessCritical: false, testPriority: 'Normal',
    status: 'failed', category: 'NEW_NO_JIRA', jira: null, waiver: null,
    finalAnalysis: { classification: 'TIMING_SYNC', confidence: 0.8 },
    validation: { status: 'NOT_REPRODUCED', summary: 'passed 3/3', attempts: [{ status: 'passed' }, { status: 'passed' }, { status: 'passed' }] },
  } as unknown as FailureRecord;
  const ctx = {
    release: '1.0.0',
    health: { total: 1, passed: 0, failed: 1, broken: 0, skipped: 0, executed: 1, passRate: 0 },
    failures: [timeout],
    integrations: [],
  };

  it('is GO when the only failure passed on its re-run (default policy)', () => {
    const { decision } = evaluatePolicy(parsePolicy(policyText), ctx);
    expect(decision.decision).toBe('GO');
    expect(decision.passRate).toBe(100);
    expect(decision.passRateBasis).toBe('AFTER_REVALIDATION');
    expect(decision.riskScore).toBe(3); // timing-sync weight only, no pass-rate penalty
    expect(decision.criteria.find((c) => c.ruleId === 'REL-001')!.details).toBe(
      'Pass rate 100% after Playwright MCP re-runs (automation run 0%; 1 failure(s) passed on re-run) vs. required 90%.',
    );
  });

  it('still judges reproduced failures as failed', () => {
    const reproduced = { ...timeout, validation: { ...timeout.validation, status: 'REPRODUCED' } } as FailureRecord;
    const { decision } = evaluatePolicy(parsePolicy(policyText), { ...ctx, failures: [reproduced] });
    expect(decision.passRate).toBe(0);
    expect(decision.decision).toBe('NO_GO');
  });

  it('can be switched back to the automation-run pass rate', () => {
    const policy = parsePolicy(policyText.replace('passRateBasis: after-revalidation', 'passRateBasis: automation-run'));
    const { decision } = evaluatePolicy(policy, ctx);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.passRateBasis).toBe('AUTOMATION_RUN');
    expect(decision.blockers[0]).toBe('Pass rate 0% vs. required 90%');
  });
});

describe('waived defects', () => {
  const policyText = fs.readFileSync(POLICY_PATH, 'utf8');
  // C76 / C77: business-critical German VAT failures, each reported as a Blocker bug in Jira (known open defect, not re-run).
  const known = (id: string, key: string, jiraKey: string, waived: boolean) =>
    ({
      id, resultId: id, testCaseKey: key, testName: `German VAT ${key}`, component: 'Checkout', businessCritical: true, testPriority: 'Critical',
      status: 'failed', category: 'KNOWN_OPEN_DEFECT', waiver: waived ? { id: `W-${jiraKey}`, approvedBy: 'cherish', approverRole: 'VP', expiresAt: '2027-03-09T23:59:59Z' } : null,
      jira: { issue: { key: jiraKey, summary: `VAT wrong (${key})`, severity: 'Blocker', priority: 'Highest', status: 'To Do', statusCategory: 'To Do' } },
      finalAnalysis: { classification: 'APPLICATION_DEFECT', confidence: 0.92 },
      validation: { status: 'NOT_REQUIRED', summary: 'tracked in Jira', attempts: [] },
    }) as unknown as FailureRecord;
  const ctx = (waived: boolean) => ({
    release: '1.0.0',
    health: { total: 10, passed: 8, failed: 2, broken: 0, skipped: 0, executed: 10, passRate: 80 },
    failures: [known('f1', 'C76', 'SCRUM-8', waived), known('f2', 'C77', 'SCRUM-9', waived)],
    integrations: [],
  });

  it('counts failures with an approved waiver as passed, so a fully waived run is GO', () => {
    const { decision } = evaluatePolicy(parsePolicy(policyText), ctx(true));
    expect(decision.criteria.find((c) => c.ruleId === 'REL-001')).toMatchObject({
      passed: true,
      details: 'Pass rate 100% after Playwright MCP re-runs and waivers (automation run 80%; 2 waived failure(s) counted as passed) vs. required 90%.',
    });
    expect(decision.passRate).toBe(100);
    expect(decision.waivedCountedAsPassed).toBe(2);
    expect(decision.decision).toBe('GO');
    expect(decision.acceptedRisks).toHaveLength(2);
  });

  it('keeps waived failures as failed when the policy says so', () => {
    const policy = parsePolicy(policyText.replace('waivedFailuresCountAsPassed: true', 'waivedFailuresCountAsPassed: false'));
    const { decision } = evaluatePolicy(policy, ctx(true));
    expect(decision.passRate).toBe(80);
    expect(decision.decision).toBe('NO_GO');
  });

  it('holds an unwaived known open defect, even a Blocker on a business-critical test', () => {
    const one = {
      ...ctx(false),
      health: { total: 10, passed: 9, failed: 1, broken: 0, skipped: 0, executed: 10, passRate: 90 },
      failures: [known('f1', 'C76', 'SCRUM-8', false)],
    };
    const { decision } = evaluatePolicy(parsePolicy(policyText), one);
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-002']);
    expect(decision.decision).toBe('HOLD');
    expect(decision.blockers).toEqual([]);
    expect(decision.outstandingValidations).toEqual(['Open blocking defect without waiver (needs a business waiver or a fix): SCRUM-8']);
  });

  it('lists unwaived blocking defects as waiting for approval; pass rate and risk can still make it NO-GO', () => {
    const { decision } = evaluatePolicy(parsePolicy(policyText), ctx(false));
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-001', 'REL-002', 'REL-005']);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.blockers.join()).not.toContain('SCRUM-8');
    expect(decision.outstandingValidations).toEqual([
      'Open blocking defect without waiver (needs a business waiver or a fix): SCRUM-8, SCRUM-9',
    ]);
    expect(decision.outstandingGroups![0].items[0]).toMatchObject({ id: 'SCRUM-8', title: 'VAT wrong (C76) — Blocker/Highest, To Do · test C76' });
  });
});
