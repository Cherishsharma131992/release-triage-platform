import { describe, expect, it } from 'vitest';
import { JiraCloudAdapter, adfToText, jiraConfigFromEnv, pickReopenTransition, textToAdf } from '../jiraCloud';
import { fakeFetch } from '../../../failure-triage-dashboard/contracts/testing/fakeFetch';

const issue = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: `Checkout total wrong for SHOP-T402`,
    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'VAT is ' }, { type: 'text', text: 'missing' }] }] },
    issuetype: { name: 'Bug' },
    status: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    components: [{ name: 'Checkout' }],
    labels: ['regression', 'SHOP-T405'],
    versions: [{ name: '2.14.0' }],
    fixVersions: [],
    created: '2026-11-01T10:00:00.000+0000',
    updated: '2026-11-02T10:00:00.000+0000',
    resolutiondate: null,
    customfield_10050: { value: 'Critical' },
    ...extra,
  },
});

function adapter(routes: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(routes);
  const cfg = jiraConfigFromEnv({ JIRA_BASE_URL: 'https://acme.atlassian.net', JIRA_EMAIL: 'qa@acme.io', JIRA_API_TOKEN: 'tok', JIRA_PROJECT_KEYS: 'SHOP, PAY', JIRA_SEVERITY_FIELD: 'customfield_10050' });
  return { a: new JiraCloudAdapter({ ...cfg, fetchImpl: f.impl }), calls: f.calls };
}

describe('JiraCloudAdapter', () => {
  it('requires credentials', () => {
    expect(() => jiraConfigFromEnv({})).toThrow(/JIRA_BASE_URL/);
  });

  it('maps issues, severity field, ADF text and linked test cases', async () => {
    const { a, calls } = adapter({ '/rest/api/3/search/jql': () => ({ issues: [issue('SHOP-1')], isLast: true }) });
    const [i] = await a.getIssues(['SHOP-1']);
    expect(i).toMatchObject({
      key: 'SHOP-1',
      description: 'VAT is missing',
      statusCategory: 'In Progress',
      severity: 'Critical',
      priority: 'High',
      components: ['Checkout'],
      affectsVersions: ['2.14.0'],
      url: 'https://acme.atlassian.net/browse/SHOP-1',
    });
    expect(i.linkedTestCases.sort()).toEqual(['SHOP-T402', 'SHOP-T405']);
    expect(calls[0].url.searchParams.get('jql')).toBe('key in ("SHOP-1")');
    expect(calls[0].url.searchParams.get('fields')).toContain('customfield_10050');
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from('qa@acme.io:tok').toString('base64')}`);
  });

  it('falls back to priority-derived severity and builds scoped JQL with pagination', async () => {
    let page = 0;
    const { a, calls } = adapter({
      '/rest/api/3/search/jql': () =>
        page++ === 0
          ? { issues: [issue('SHOP-2', { customfield_10050: null, priority: { name: 'Highest' } })], isLast: false, nextPageToken: 'p2' }
          : { issues: [issue('SHOP-3', { status: { name: 'Done', statusCategory: { key: 'done' } } })], isLast: true },
    });
    const res = await a.searchIssues({ text: 'x', testCaseKey: 'SHOP-T402', components: [], openOnly: true });
    expect(res.map((r) => r.key)).toEqual(['SHOP-2', 'SHOP-3']);
    expect(res[0].severity).toBe('Blocker');
    expect(res[1].statusCategory).toBe('Done');
    expect(calls[0].url.searchParams.get('jql')).toBe(
      '(project in ("SHOP","PAY") AND issuetype in ("Bug") AND statusCategory != Done) OR (labels = "SHOP-T402") ORDER BY updated DESC',
    );
    expect(calls[1].url.searchParams.get('nextPageToken')).toBe('p2');
  });

  it('reports health from /myself without leaking credentials', async () => {
    const ok = adapter({ '/rest/api/3/myself': () => ({ accountId: '1' }) });
    expect(await ok.a.healthCheck()).toEqual({ ok: true });
    const bad = adapter({});
    const h = await bad.a.healthCheck();
    expect(h.ok).toBe(false);
    expect(h.message).toMatch(/HTTP 404/);
    expect(h.message).not.toContain('tok');
  });

  it('explains a rejected API token (HTTP 401)', async () => {
    const cfg = jiraConfigFromEnv({ JIRA_BASE_URL: 'https://acme.atlassian.net', JIRA_EMAIL: 'qa@acme.io', JIRA_API_TOKEN: 'tok', JIRA_PROJECT_KEYS: 'SHOP' });
    const unauthorized = (async () =>
      new Response('Client must be authenticated to access this resource.', { status: 401 })) as typeof fetch;
    const h = await new JiraCloudAdapter({ ...cfg, fetchImpl: unauthorized }).healthCheck();
    expect(h.ok).toBe(false);
    expect(h.message).toMatch(/HTTP 401: Client must be authenticated/);
    expect(h.message).toMatch(/API token has probably expired or been revoked/);
    expect(h.message).toContain('https://id.atlassian.com/manage-profile/security/api-tokens');
    expect(h.message).not.toContain('tok ');
  });

  describe('creating issues', () => {
    const meta = {
      '/createmeta/SHOP/issuetypes': () => ({ issueTypes: [{ id: '1', name: 'Task' }, { id: '2', name: 'Bug' }, { id: '3', name: 'Subtask', subtask: true }, { id: '4', name: 'Epic' }] }),
      // Bug screen: no components or versions.
      '/createmeta/SHOP/issuetypes/2': () => ({
        fields: [
          { fieldId: 'summary', required: true },
          { fieldId: 'description' },
          { fieldId: 'labels' },
          { fieldId: 'attachment' },
          { fieldId: 'priority', allowedValues: [{ name: 'High' }, { name: 'Medium' }, { name: 'Weird' }] },
        ],
      }),
    };
    const draft = {
      project: 'SHOP', issueType: 'Bug', summary: 'Checkout total wrong', description: '## Steps\n- open cart\n- pay\n\nActual:\n```\nError: 1 != 2\n```',
      priority: 'High' as const, labels: ['SHOP-T402', 'release triage'], components: ['Checkout'], affectsVersions: ['2.14.0'],
    };

    it('offers the configured bug types and the fields the project accepts', async () => {
      const { a } = adapter(meta);
      const o = await a.createOptions();
      expect(o.issueTypes).toEqual(['Bug']); // JIRA_BUG_ISSUE_TYPES defaults to Bug, which exists
      expect(o.priorities).toEqual(['High', 'Medium']);
      expect(o.fields).toEqual({ priority: true, labels: true, components: false, affectsVersions: false, attachments: true });
    });

    it('sends only accepted fields, converts the description to ADF and uploads attachments', async () => {
      const { a, calls } = adapter({ ...meta, '/rest/api/3/issue': () => ({ id: '100', key: 'SHOP-7' }), '/issue/SHOP-7/attachments': () => [{ id: '9' }] });
      const r = await a.createIssue(draft, [{ name: 'shot.png', contentType: 'image/png', data: Buffer.from([1, 2, 3]) }]);
      const create = calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/rest/api/3/issue'))!;
      const fields = (create.body as { fields: Record<string, unknown> }).fields;
      expect(fields).toMatchObject({ project: { key: 'SHOP' }, issuetype: { id: '2' }, summary: 'Checkout total wrong', priority: { name: 'High' }, labels: ['SHOP-T402', 'release-triage'] });
      expect(fields).not.toHaveProperty('components');
      expect(fields).not.toHaveProperty('versions');
      expect((fields.description as { content: Array<{ type: string }> }).content.map((n) => n.type)).toEqual(['heading', 'bulletList', 'paragraph', 'codeBlock']);
      const upload = calls.find((c) => c.url.pathname.endsWith('/attachments'))!;
      expect(upload.headers['X-Atlassian-Token']).toBe('no-check');
      expect(upload.body).toBeInstanceOf(FormData);
      expect(r).toMatchObject({ attached: 1, issue: { key: 'SHOP-7', url: 'https://acme.atlassian.net/browse/SHOP-7', issueType: 'Bug', linkedTestCases: ['SHOP-T402'] } });
      expect(r.warning).toBeUndefined();
    });

    it('rejects an issue type the project does not have', async () => {
      const { a } = adapter(meta);
      await expect(a.createIssue({ ...draft, issueType: 'Story' })).rejects.toThrow(/no issue type "Story" \(available: Bug\)/);
    });

    it('keeps the issue when an attachment fails, with a warning', async () => {
      const { a } = adapter({ ...meta, '/rest/api/3/issue': () => ({ key: 'SHOP-8' }) }); // attachments route → 404
      const r = await a.createIssue(draft, [{ name: 'shot.png', contentType: 'image/png', data: Buffer.from([1]) }]);
      expect(r.issue.key).toBe('SHOP-8');
      expect(r.attached).toBe(0);
      expect(r.warning).toMatch(/SHOP-8 was created, but 1 attachment/);
    });
  });

  it('reopens a closed issue with the workflow transition that leads to an open status', async () => {
    const transitions = [
      { id: '31', name: 'Close', to: { name: 'Closed', statusCategory: { key: 'done' } } },
      { id: '11', name: 'Back to backlog', to: { name: 'Backlog', statusCategory: { key: 'new' } } },
      { id: '41', name: 'Reopen issue', to: { name: 'Reopened', statusCategory: { key: 'new' } } },
    ];
    const { a, calls } = adapter({
      '/rest/api/3/issue/SHOP-7/transitions': (_u, call) => (call.method === 'GET' ? { transitions } : ''),
      '/rest/api/3/search/jql': () => ({ issues: [issue('SHOP-7', { status: { name: 'Reopened', statusCategory: { key: 'new' } } })], isLast: true }),
    });
    const reopened = await a.reopenIssue('SHOP-7');
    const post = calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/transitions'))!;
    expect(post.body).toEqual({ transition: { id: '41' } });
    expect(reopened).toMatchObject({ key: 'SHOP-7', status: 'Reopened', statusCategory: 'To Do' });
  });

  it('picks a reopen transition: "Reopen" first, then To Do / Open / Backlog, never a done status', () => {
    const t = (id: string, name: string, to: string, key = 'new') => ({ id, name, to: { name: to, statusCategory: { key } } });
    expect(pickReopenTransition([t('1', 'In progress', 'In Progress', 'indeterminate'), t('2', 'To Do', 'To Do')])!.id).toBe('2');
    expect(pickReopenTransition([t('1', 'Start', 'In Progress', 'indeterminate')])!.id).toBe('1');
    expect(pickReopenTransition([t('1', 'Done', 'Done', 'done')])).toBeNull();
    expect(pickReopenTransition([])).toBeNull();
  });

  it('explains when Jira offers no transition that reopens the issue', async () => {
    const { a } = adapter({ '/rest/api/3/issue/SHOP-8/transitions': () => ({ transitions: [] }) });
    await expect(a.reopenIssue('SHOP-8')).rejects.toThrow(/no transition that reopens SHOP-8/);
  });

  it('adds a comment as ADF and links to it', async () => {
    const { a, calls } = adapter({ '/rest/api/3/issue/SHOP-5/comment': () => ({ id: '10042' }) });
    const r = await a.addComment('SHOP-5', 'This defect re-occurred in release 2.14.0.\nTest SHOP-T405 failed again.');
    const call = calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/comment'))!;
    expect((call.body as { body: { type: string } }).body.type).toBe('doc');
    expect(adfToText((call.body as { body: unknown }).body as never)).toContain('re-occurred in release 2.14.0');
    expect(r).toEqual({ id: '10042', url: 'https://acme.atlassian.net/browse/SHOP-5?focusedCommentId=10042' });
  });

  it('converts plain text to ADF without empty text nodes', () => {
    const doc = textToAdf('Line 1\nLine 2\n\n## Head\n- a\n-  b\n```\ncode\n```');
    expect(doc.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Line 1' }, { type: 'hardBreak' }, { type: 'text', text: 'Line 2' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Head' }] },
      { type: 'bulletList', content: ['a', 'b'].map((t) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) },
      { type: 'codeBlock', content: [{ type: 'text', text: 'code' }] },
    ]);
  });

  it('flattens nested ADF', () => {
    expect(adfToText({ type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'A' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'B' }, { type: 'hardBreak' }, { type: 'text', text: 'C' }] }] })).toBe('A\nB\nC\n');
  });
});
