import type { ReactNode } from 'react';
import type { Assessment, FailureRecord } from '../api';
import { bugVerifiedByPlaywrightMcp, displayCategory } from '../../../contracts/domain';
import { Collapsible } from './Collapsible';

const id = (f: FailureRecord) => f.testCaseKey ?? f.testName;

function Ids({ items, tone, why, jiraLinks }: { items: FailureRecord[]; tone?: string; why?: (f: FailureRecord) => string; jiraLinks?: boolean }) {
  if (!items.length) return <span className="muted">None</span>;
  return (
    <span className="pills">
      {items.map((f) => {
        const issue = jiraLinks ? f.jira?.issue : undefined;
        // Known open defects: the test case ID opens its Jira bug.
        if (issue?.url)
          return (
            <a
              key={f.id}
              className={`pill link ${tone ?? ''}`}
              href={issue.url}
              target="_blank"
              rel="noreferrer"
              title={`${f.testName}: open ${issue.key} in Jira (${issue.summary})`}
              data-testid="known-defect-link"
            >
              {id(f)} · <span className="mono">{issue.key}</span>
            </a>
          );
        const title = why ? `${f.testName}: ${why(f)}` : f.testName;
        // Every other row: the test case ID opens the test case in TestRail.
        const caseUrl = jiraLinks ? undefined : f.testCase?.url;
        if (caseUrl)
          return (
            <a key={f.id} className={`pill link ${tone ?? ''}`} href={caseUrl} target="_blank" rel="noreferrer" title={`${title} (open in TestRail)`} data-testid="test-case-link">
              {id(f)}
            </a>
          );
        return (
          <span key={f.id} className={`pill ${tone ?? ''}`} title={title}>
            {id(f)}
          </span>
        );
      })}
    </span>
  );
}

export function ValidationPanel({ a, open, onToggle }: { a: Assessment; open: boolean; onToggle: () => void }) {
  const executed = a.failures.filter((f) => f.validation.attempts.length > 0);
  const passed = executed.filter((f) => f.validation.status === 'NOT_REPRODUCED');
  // Reproduced application defects are confirmed bugs (report them in Jira), so they don't need human validation.
  const bugVerified = executed.filter(bugVerifiedByPlaywrightMcp);
  const stillFailing = executed.filter((f) => f.validation.status !== 'NOT_REPRODUCED' && !bugVerifiedByPlaywrightMcp(f));
  const knownOpen = a.failures.filter((f) => displayCategory(f.category) === 'KNOWN_OPEN_DEFECT');
  // New failures Playwright MCP could not re-run: test case not approved for revalidation (or not mapped / revalidation disabled).
  const notApproved = a.failures.filter((f) => f.validation.status === 'NOT_ELIGIBLE');
  const allRows: Array<[string, number, ReactNode]> = [
    ['Total failures in Allure report', a.failures.length, null],
    ['Test case IDs of known open defects', knownOpen.length, <Ids items={knownOpen} tone="warn" jiraLinks />],
    ['Test case IDs and count of not approved for Playwright revalidation', notApproved.length, <Ids items={notApproved} tone="na" why={(f) => f.validation.summary} />],
    ['Test case IDs and count of executed scenarios in Playwright MCP', executed.length, <Ids items={executed} />],
    ['Test cases passed in manual execution from Playwright MCP', passed.length, <Ids items={passed} tone="ok" />],
    ['Bug verified by Playwright MCP', bugVerified.length, <Ids items={bugVerified} tone="bug" why={(f) => f.validation.summary} />],
    ['Test cases still failing and need human validation', stillFailing.length, <Ids items={stillFailing} tone="bad" />],
  ];
  // Rows with nothing to show (count 0) are left out; they come back as soon as their count changes.
  const rows = allRows.filter(([, count]) => count > 0);
  const summary = `${executed.length} re-run · ${passed.length} passed · ${stillFailing.length} need human validation`;
  return (
    <Collapsible id="validation" title="Playwright MCP validation" summary={summary} open={open} onToggle={onToggle}>
      {rows.length === 0 ? (
        <p className="muted">No failures in this run: nothing for Playwright MCP to validate.</p>
      ) : (
        <table className="mcp-summary" data-testid="mcp-summary">
          <tbody>
            {rows.map(([label, count, ids]) => (
              <tr key={label}>
                <th>{label} :</th>
                <td><b>{count}</b> {ids}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Collapsible>
  );
}
