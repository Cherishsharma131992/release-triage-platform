import fs from 'fs';
import { describe, expect, it } from 'vitest';
import type { FailureRecord } from '../../contracts/domain';
import { evaluatePolicy } from '../src/policy/engine';
import { parsePolicy } from '../src/policy/policy';
import { POLICY_PATH } from './helpers';

describe('policy loader', () => {
  it('loads and hashes the default policy', () => {
    const p = parsePolicy(fs.readFileSync(POLICY_PATH, 'utf8'));
    expect(p.rules).toHaveLength(9);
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

  it('lists each failing test once in the release blockers, even when several rules flag it', () => {
    const { decision } = evaluatePolicy(policy, ctx);
    expect(decision.decision).toBe('NO_GO');
    expect(decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId)).toEqual(['REL-001', 'REL-003', 'REL-004', 'REL-005']);
    expect(decision.blockers).toEqual([
      'Pass rate 80% vs. required 90%.',
      'C76 German VAT on Office Chair — reproduced via Playwright MCP, no Jira defect',
      'C77 German VAT on a multi-item cart — reproduced via Playwright MCP, no Jira defect',
      expect.stringMatching(/^Risk score \d+(\.\d+)? vs\. maximum 60\.$/),
    ]);
    // Each rule still keeps its own evidence for the criteria panel.
    expect(decision.criteria.find((c) => c.ruleId === 'REL-004')!.evidence).toEqual([
      'C76 German VAT on Office Chair (Checkout)',
      'C77 German VAT on a multi-item cart (Checkout)',
    ]);
  });
});
