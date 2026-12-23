import type { Assessment, FailureRecord } from '../api';
import { mcpValidationRows, type McpRowKey } from '../../../contracts/mcpValidation';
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

const TONES: Partial<Record<McpRowKey, { tone?: string; why?: boolean; jiraLinks?: boolean }>> = {
  KNOWN_OPEN: { tone: 'warn', jiraLinks: true },
  NOT_APPROVED: { tone: 'na', why: true },
  MCP_UNAVAILABLE: { tone: 'na', why: true },
  EXECUTED: {},
  PASSED: { tone: 'ok' },
  BUG_VERIFIED: { tone: 'bug', why: true },
  ENVIRONMENT: { tone: 'env', why: true },
  STILL_FAILING: { tone: 'bad' },
};

export function ValidationPanel({ a, open, onToggle }: { a: Assessment; open: boolean; onToggle: () => void }) {
  // Total failures, its sub-categories, and the sub-categories of executed scenarios. Rows with a count of 0 are left out.
  const rows = mcpValidationRows(a.failures);
  const count = (k: McpRowKey) => rows.find((r) => r.key === k)?.items.length ?? 0;
  const summary = `${count('EXECUTED')} re-run · ${count('PASSED')} passed · ${count('STILL_FAILING')} need human validation`;
  return (
    <Collapsible id="validation" title="Playwright MCP validation" summary={summary} open={open} onToggle={onToggle}>
      {rows.length === 0 ? (
        <p className="muted">No failures in this run: nothing for Playwright MCP to validate.</p>
      ) : (
        <table className="mcp-summary" data-testid="mcp-summary">
          <tbody>
            {rows.map((r) => {
              const t = TONES[r.key];
              return (
                <tr key={r.key} className={`lvl-${r.level}`} data-testid={`mcp-row-${r.key}`}>
                  <th>
                    {r.level > 0 && <span className="tree" aria-hidden="true">↳</span>}
                    {r.label}
                    {r.note && <span className="mcp-note"> {r.note}</span>} :
                  </th>
                  <td>
                    <b>{r.items.length}</b>{' '}
                    {t && <Ids items={r.items} tone={t.tone} jiraLinks={t.jiraLinks} why={t.why ? (f) => f.validation.summary : undefined} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Collapsible>
  );
}
