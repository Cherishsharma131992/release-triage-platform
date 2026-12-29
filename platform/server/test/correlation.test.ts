import { describe, expect, it } from 'vitest';
import { FAILURE_LIBRARY } from '../../mock-data/failures';
import fs from 'fs';
import path from 'path';
import { TEST_CASES } from '../../mock-data/testCases';
import { correlateWithJira, errorCore } from '../src/pipeline/jiraCorrelation';

const JIRA_ISSUES = JSON.parse(fs.readFileSync(path.join(__dirname, '../../mock-data/jira-issues.json'), 'utf8'));
const open = JIRA_ISSUES.filter((i: { statusCategory: string }) => i.statusCategory !== 'Done');
const input = (key: string) => {
  const tc = TEST_CASES.find((t) => t.key === key)!;
  return { testCaseKey: key, testName: tc.name, component: tc.component, release: '2.14.0', errorMessage: FAILURE_LIBRARY[key].errorMessage, testCase: tc };
};

describe('jira correlation', () => {
  it('semantically matches the checkout tax failure to SHOP-1301', () => {
    const m = correlateWithJira(input('SHOP-T402'), open);
    expect(m?.issue.key).toBe('SHOP-1301');
    expect(m?.method).toBe('SEMANTIC');
  });

  it('matches direct test case links', () => {
    expect(correlateWithJira(input('SHOP-T205'), open)?.method).toBe('TEST_CASE_LINK');
  });

  describe('a bug reported from the dashboard for another test case with the same error', () => {
    // SCRUM-19 was reported for C49; C90 (another suite) fails on the same case-sensitive search bug.
    const error = (key: string) =>
      "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('heading', { name: 'Desk Lamp' })\nExpected: visible\nTimeout: 3000ms\n" +
      `Error: element(s) not found\n\nCall log:\n  - Expect "toBeVisible" getByRole('heading', { name: 'Desk Lamp' }) with timeout 3000ms\n  - waiting for ${key}`;
    const scrum19 = {
      key: 'SCRUM-19', summary: '[C49] Product search is case-insensitive: expect(locator).toBeVisible() failed',
      description: 'Summary\nApplication behaviour deviates from the expected result defined in the test case.\nTest case\nKey: C49\n\nName: Product search is case-insensitive\n\n' +
        'Component: Search\n\nAutomation script: automation-scripts/catalog.spec.ts\n\nEnvironment\nRelease: 1.0.0\n\nBuild: sample-selected\n\n' +
        `Steps to reproduce\nNavigate to /products?q=lamp (expected: Shows "Desk Lamp")\n\nExpected result\nShows "Desk Lamp"\nActual result\n${error('C49')}`,
      issueType: 'Bug', status: 'To Do', statusCategory: 'To Do', severity: 'Critical', priority: 'High', components: [], labels: ['C49'],
      affectsVersions: [], fixVersions: [], linkedTestCases: ['C49'], created: '', updated: '', resolutionDate: null, url: '',
    };
    const c90 = (errorMessage: string) => ({
      testCaseKey: 'C90', testName: 'Payment readiness: product search ignores letter case', component: 'Search', release: '1.0.0', errorMessage, testCase: null,
    });

    it('matches on the same error, even with no Jira components or versions set', () => {
      const m = correlateWithJira(c90(error('C90')), [scrum19 as never]);
      expect(m?.issue.key).toBe('SCRUM-19');
      expect(m?.method).toBe('SEMANTIC');
      expect(m?.score).toBeLessThan(1);
      expect(m?.reasons).toContain('Issue describes the same error');
    });

    it('does not count a generic error without a specific value as the same error', () => {
      expect(errorCore('TimeoutError: page.goto: Timeout 30000ms exceeded.')).toBeNull();
      expect(errorCore(error('C90'))).toContain("'Desk Lamp'");
    });

    it('does not match a failure with the same error shape but a different expectation', () => {
      const other = error('C90').replace(/Desk Lamp/g, 'Office Chair');
      expect(correlateWithJira({ ...c90(other), testName: 'Checkout shows the chair' }, [scrum19 as never])).toBeNull();
    });
  });

  it.each(['SHOP-T405', 'SHOP-T512', 'SHOP-T610', 'SHOP-T702', 'SHOP-T215', 'SHOP-T803', 'SHOP-T120'])('does not falsely match %s', (key) => {
    expect(correlateWithJira(input(key), open)).toBeNull();
  });
});
