import type { DefectCreateOptions, JiraIssue, JiraPriority, JiraSeverity, JiraStatusCategory, NewDefectDraft } from '../../failure-triage-dashboard/contracts/domain';
import type { AddedComment, CreatedDefect, DefectAttachment, DefectTrackerAdapter, HealthCheckResult, JiraSearchQuery } from '../../failure-triage-dashboard/contracts/adapters';
import { HttpClient, HttpError, requireEnv } from '../../failure-triage-dashboard/contracts/http';

export interface JiraCloudConfig {
  baseUrl: string;
  email: string;
  apiToken: string;
  projects: string[];
  issueTypes: string[];
  /** Custom field holding severity (e.g. customfield_10050). Falls back to priority when unset. */
  severityField: string | null;
  /** Regex used to find test case keys in labels/summary (Zephyr SHOP-T12, or TestRail C123 when TCM_ADAPTER=testrail). */
  testCaseKeyPattern: string;
  maxResults: number;
  fetchImpl?: typeof fetch;
}

export function jiraConfigFromEnv(env: NodeJS.ProcessEnv): JiraCloudConfig {
  return {
    baseUrl: requireEnv(env, 'JIRA_BASE_URL'),
    email: requireEnv(env, 'JIRA_EMAIL'),
    apiToken: requireEnv(env, 'JIRA_API_TOKEN'),
    projects: requireEnv(env, 'JIRA_PROJECT_KEYS').split(',').map((s) => s.trim()).filter(Boolean),
    issueTypes: (env.JIRA_BUG_ISSUE_TYPES ?? 'Bug').split(',').map((s) => s.trim()).filter(Boolean),
    severityField: env.JIRA_SEVERITY_FIELD?.trim() || null,
    testCaseKeyPattern:
      env.ZEPHYR_TEST_CASE_KEY_PATTERN ?? (env.TCM_ADAPTER?.toLowerCase() === 'testrail' ? 'C\\d+' : '[A-Z][A-Z0-9]+-T\\d+'),
    maxResults: Number(env.JIRA_MAX_RESULTS ?? 100),
  };
}

interface JiraApiIssue {
  key: string;
  fields: Record<string, unknown> & {
    summary?: string;
    description?: unknown;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string } | null;
    components?: Array<{ name: string }>;
    labels?: string[];
    versions?: Array<{ name: string }>;
    fixVersions?: Array<{ name: string }>;
    created?: string;
    updated?: string;
    resolutiondate?: string | null;
  };
}

interface CreateIssueType {
  id: string;
  name: string;
  subtask?: boolean;
}

interface CreateField {
  fieldId: string;
  required?: boolean;
  allowedValues?: Array<{ name?: string; value?: string }>;
}

const PRIORITIES: JiraPriority[] = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
const SEVERITIES: JiraSeverity[] = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
const PRIORITY_TO_SEVERITY: Record<JiraPriority, JiraSeverity> = {
  Highest: 'Blocker',
  High: 'Critical',
  Medium: 'Major',
  Low: 'Minor',
  Lowest: 'Trivial',
};

/** Flattens Atlassian Document Format (or plain strings) into text. */
export function adfToText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  const inner = adfToText(n.content ?? []);
  return ['paragraph', 'heading', 'codeBlock', 'listItem', 'blockquote'].includes(n.type ?? '') ? `${inner}\n` : inner;
}

type AdfNode = Record<string, unknown>;
const adfText = (text: string): AdfNode => ({ type: 'text', text });

/**
 * Plain text → Atlassian Document Format: "## " lines become headings, "- " lines bullet lists,
 * ``` fences code blocks, other lines paragraphs (single newlines kept as line breaks).
 */
export function textToAdf(text: string): AdfNode {
  const content: AdfNode[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  let bullets: string[] = [];
  const flushPara = () => {
    if (!para.length) return;
    const inline: AdfNode[] = [];
    para.forEach((l, i) => {
      if (i) inline.push({ type: 'hardBreak' });
      if (l) inline.push(adfText(l));
    });
    content.push({ type: 'paragraph', content: inline });
    para = [];
  };
  const flushBullets = () => {
    if (!bullets.length) return;
    content.push({
      type: 'bulletList',
      content: bullets.map((b) => ({ type: 'listItem', content: [{ type: 'paragraph', content: b ? [adfText(b)] : [] }] })),
    });
    bullets = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trimStart().startsWith('```')) {
      flushPara();
      flushBullets();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trimStart().startsWith('```')) code.push(lines[i]);
      const body = code.join('\n');
      content.push({ type: 'codeBlock', content: body ? [adfText(body)] : [] });
    } else if (/^#{1,6}\s/.test(line)) {
      flushPara();
      flushBullets();
      content.push({ type: 'heading', attrs: { level: 3 }, content: [adfText(line.replace(/^#+\s+/, ''))] });
    } else if (/^\s*[-*]\s+/.test(line)) {
      flushPara();
      bullets.push(line.replace(/^\s*[-*]\s+/, ''));
    } else if (!line.trim()) {
      flushPara();
      flushBullets();
    } else {
      flushBullets();
      para.push(line);
    }
  }
  flushPara();
  flushBullets();
  return { type: 'doc', version: 1, content };
}

function normalizePriority(name: string | undefined): JiraPriority {
  const match = PRIORITIES.find((p) => p.toLowerCase() === (name ?? '').toLowerCase());
  if (match) return match;
  if (/block|critical|p0|p1/i.test(name ?? '')) return 'Highest';
  if (/major|p2/i.test(name ?? '')) return 'High';
  if (/minor|p4/i.test(name ?? '')) return 'Low';
  return 'Medium';
}

function normalizeSeverity(raw: unknown, priority: JiraPriority): JiraSeverity {
  const value = typeof raw === 'string' ? raw : (raw as { value?: string; name?: string } | null)?.value ?? (raw as { name?: string } | null)?.name;
  if (value) {
    const match = SEVERITIES.find((s) => value.toLowerCase().includes(s.toLowerCase()));
    if (match) return match;
    if (/^s?1\b|sev ?1/i.test(value)) return 'Critical';
    if (/^s?2\b|sev ?2/i.test(value)) return 'Major';
    if (/^s?3\b|sev ?3/i.test(value)) return 'Minor';
  }
  return PRIORITY_TO_SEVERITY[priority];
}

function statusCategory(key: string | undefined): JiraStatusCategory {
  if (key === 'done') return 'Done';
  if (key === 'indeterminate') return 'In Progress';
  return 'To Do';
}

export interface JiraTransition {
  id: string;
  name: string;
  to?: { name?: string; statusCategory?: { key?: string } };
}

/** The workflow transition that reopens a closed issue (null when no transition leads to a not-done status). */
export function pickReopenTransition(transitions: JiraTransition[]): JiraTransition | null {
  const open = transitions.filter((t) => t.to?.statusCategory?.key !== 'done');
  const named = (re: RegExp) => open.find((t) => re.test(t.name) || re.test(t.to?.name ?? ''));
  return named(/re-?open/i) ?? named(/\bto ?do\b|\bopen\b|backlog/i) ?? open[0] ?? null;
}

const jqlString =(s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Jira Cloud REST API v3 (enhanced JQL search). Auth: account email + API token (basic). */
export class JiraCloudAdapter implements DefectTrackerAdapter {
  readonly name = 'Jira Cloud';
  readonly adapter = 'jira-cloud';
  private readonly http: HttpClient;

  constructor(private readonly cfg: JiraCloudConfig) {
    this.http = new HttpClient({
      baseUrl: cfg.baseUrl,
      headers: { Authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.apiToken}`).toString('base64')}` },
      fetchImpl: cfg.fetchImpl,
    });
  }

  async healthCheck(): Promise<HealthCheckResult> {
    try {
      await this.http.get('/rest/api/3/myself');
      return { ok: true };
    } catch (err) {
      const message = (err as Error).message;
      // Jira answers 401 for a wrong email/token pair and for expired or revoked API tokens alike.
      if (err instanceof HttpError && err.status === 401) {
        return {
          ok: false,
          message: `${message} Jira did not accept JIRA_EMAIL / JIRA_API_TOKEN: the API token has probably expired or been revoked. ` +
            'Create a new one at https://id.atlassian.com/manage-profile/security/api-tokens, put it in .env as JIRA_API_TOKEN, and restart the platform.',
        };
      }
      return { ok: false, message };
    }
  }

  async getIssues(keys: string[]): Promise<JiraIssue[]> {
    if (!keys.length) return [];
    return this.search(`key in (${keys.map(jqlString).join(',')})`, keys.length);
  }

  /** Returns candidate bugs; ranking happens in the correlator. */
  async searchIssues(query: JiraSearchQuery): Promise<JiraIssue[]> {
    const scope = [
      `project in (${this.cfg.projects.map(jqlString).join(',')})`,
      `issuetype in (${this.cfg.issueTypes.map(jqlString).join(',')})`,
      query.openOnly ? 'statusCategory != Done' : null,
    ].filter(Boolean).join(' AND ');
    const jql = query.testCaseKey ? `(${scope}) OR (labels = ${jqlString(query.testCaseKey)})` : scope;
    return this.search(`${jql} ORDER BY updated DESC`, this.cfg.maxResults);
  }

  private async search(jql: string, max: number): Promise<JiraIssue[]> {
    const fields = ['summary', 'description', 'issuetype', 'status', 'priority', 'components', 'labels', 'versions', 'fixVersions', 'created', 'updated', 'resolutiondate'];
    if (this.cfg.severityField) fields.push(this.cfg.severityField);
    const out: JiraIssue[] = [];
    let nextPageToken: string | undefined;
    do {
      const page = await this.http.get<{ issues: JiraApiIssue[]; nextPageToken?: string; isLast?: boolean }>('/rest/api/3/search/jql', {
        jql,
        fields: fields.join(','),
        maxResults: Math.min(100, max - out.length),
        nextPageToken,
      });
      out.push(...page.issues.map((i) => this.map(i)));
      nextPageToken = page.isLast === false ? page.nextPageToken : undefined;
    } while (nextPageToken && out.length < max);
    return out;
  }

  /** Issue types and fields the configured projects accept, from Jira's create metadata (first project decides the fields). */
  async createOptions(): Promise<DefectCreateOptions> {
    const project = this.cfg.projects[0];
    const types = await this.issueTypesFor(project);
    const fields = types.length ? await this.fieldsFor(project, types[0].id) : new Map<string, CreateField>();
    const priorities = (fields.get('priority')?.allowedValues ?? [])
      .map((v) => PRIORITIES.find((p) => p.toLowerCase() === (v.name ?? '').toLowerCase()))
      .filter((p): p is JiraPriority => !!p);
    return {
      tracker: this.name,
      projects: this.cfg.projects,
      issueTypes: types.map((t) => t.name),
      priorities: priorities.length ? priorities : [...PRIORITIES],
      fields: {
        priority: fields.has('priority'),
        labels: fields.has('labels'),
        components: fields.has('components'),
        affectsVersions: fields.has('versions'),
        attachments: fields.has('attachment'),
      },
    };
  }

  /**
   * Creates the issue with only the fields the project's screen accepts (Jira rejects unknown fields),
   * then uploads the attachments. Fails when the issue cannot be created; attachment problems only add a warning.
   */
  async createIssue(draft: NewDefectDraft, attachments: DefectAttachment[] = []): Promise<CreatedDefect> {
    const types = await this.issueTypesFor(draft.project);
    const type = types.find((t) => t.name.toLowerCase() === draft.issueType.toLowerCase());
    if (!type) throw new Error(`Jira project ${draft.project} has no issue type "${draft.issueType}" (available: ${types.map((t) => t.name).join(', ') || 'none'})`);
    const accepts = await this.fieldsFor(draft.project, type.id);
    const labels = draft.labels.map((l) => l.trim().replace(/\s+/g, '-')).filter(Boolean);
    const fields: Record<string, unknown> = {
      project: { key: draft.project },
      issuetype: { id: type.id },
      summary: draft.summary.trim().slice(0, 255),
      description: textToAdf(draft.description),
    };
    if (draft.priority && accepts.has('priority')) fields.priority = { name: draft.priority };
    if (labels.length && accepts.has('labels')) fields.labels = labels;
    if (draft.components.length && accepts.has('components')) fields.components = draft.components.map((name) => ({ name }));
    if (draft.affectsVersions.length && accepts.has('versions')) fields.versions = draft.affectsVersions.map((name) => ({ name }));
    const created = await this.http.post<{ key: string }>('/rest/api/3/issue', { fields });

    let attached = 0;
    const failed: string[] = [];
    if (attachments.length && accepts.has('attachment')) {
      for (const a of attachments) {
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(a.data)], { type: a.contentType }), a.name);
        try {
          await this.http.postForm(`/rest/api/3/issue/${encodeURIComponent(created.key)}/attachments`, form, { 'X-Atlassian-Token': 'no-check' });
          attached++;
        } catch (err) {
          failed.push(`${a.name}: ${(err as Error).message}`);
        }
      }
    }
    const now = new Date().toISOString();
    const priority = draft.priority ?? 'Medium';
    return {
      issue: {
        key: created.key,
        summary: fields.summary as string,
        description: draft.description,
        issueType: type.name,
        status: 'To Do',
        statusCategory: 'To Do',
        severity: PRIORITY_TO_SEVERITY[priority],
        priority,
        components: fields.components ? draft.components : [],
        labels: fields.labels ? labels : [],
        affectsVersions: fields.versions ? draft.affectsVersions : [],
        fixVersions: [],
        linkedTestCases: [...new Set([...labels.join(' ').matchAll(new RegExp(`\\b${this.cfg.testCaseKeyPattern}\\b`, 'g'))].map((m) => m[0]))],
        created: now,
        updated: now,
        resolutionDate: null,
        url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/browse/${created.key}`,
      },
      attached,
      warning: failed.length ? `Issue ${created.key} was created, but ${failed.length} attachment(s) could not be uploaded: ${failed.join('; ')}` : undefined,
    };
  }

  /**
   * Reopens a closed issue with one workflow transition to a not-done status: a transition named or leading to
   * "Reopen(ed)" first, then one to "To Do" / "Open" / "Backlog", then any other. Returns the issue as Jira has it now.
   */
  async reopenIssue(issueKey: string): Promise<JiraIssue> {
    const path = `/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`;
    const res = await this.http.get<{ transitions?: JiraTransition[] }>(path);
    const transition = pickReopenTransition(res.transitions ?? []);
    if (!transition) {
      throw new Error(
        `Jira offers no transition that reopens ${issueKey}. Check the project's workflow, or that the API user may transition the issue.`,
      );
    }
    await this.http.post(path, { transition: { id: transition.id } });
    const [issue] = await this.getIssues([issueKey]);
    if (!issue) throw new Error(`Jira issue ${issueKey} not found after reopening`);
    return issue;
  }

  /** Adds a comment (plain text, same markup as descriptions) to an issue. */
  async addComment(issueKey: string, text: string): Promise<AddedComment> {
    const res = await this.http.post<{ id: string }>(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, { body: textToAdf(text) });
    return { id: res.id, url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/browse/${issueKey}?focusedCommentId=${res.id}` };
  }

  /** Creatable, non-subtask issue types of a project; the configured bug types (JIRA_BUG_ISSUE_TYPES) come first and, when any exist, are the only ones offered. */
  private async issueTypesFor(project: string): Promise<Array<{ id: string; name: string }>> {
    const res = await this.http.get<{ issueTypes?: CreateIssueType[]; values?: CreateIssueType[] }>(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(project)}/issuetypes`,
      { maxResults: 100 },
    );
    const all = (res.issueTypes ?? res.values ?? []).filter((t) => !t.subtask && t.name.toLowerCase() !== 'epic');
    const preferred = this.cfg.issueTypes
      .map((name) => all.find((t) => t.name.toLowerCase() === name.toLowerCase()))
      .filter((t): t is CreateIssueType => !!t);
    return (preferred.length ? preferred : all).map(({ id, name }) => ({ id, name }));
  }

  private async fieldsFor(project: string, issueTypeId: string): Promise<Map<string, CreateField>> {
    const res = await this.http.get<{ fields?: CreateField[]; values?: CreateField[] }>(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(project)}/issuetypes/${encodeURIComponent(issueTypeId)}`,
      { maxResults: 200 },
    );
    return new Map((res.fields ?? res.values ?? []).map((f) => [f.fieldId, f]));
  }

  map(i: JiraApiIssue): JiraIssue {
    const f = i.fields;
    const priority = normalizePriority(f.priority?.name);
    const summary = f.summary ?? '';
    const labels = f.labels ?? [];
    const keyRe = new RegExp(`\\b${this.cfg.testCaseKeyPattern}\\b`, 'g');
    const linked = new Set([...labels.join(' ').matchAll(keyRe), ...summary.matchAll(keyRe)].map((m) => m[0]));
    return {
      key: i.key,
      summary,
      description: adfToText(f.description).trim(),
      issueType: f.issuetype?.name ?? 'Bug',
      status: f.status?.name ?? 'Unknown',
      statusCategory: statusCategory(f.status?.statusCategory?.key),
      severity: normalizeSeverity(this.cfg.severityField ? f[this.cfg.severityField] : null, priority),
      priority,
      components: (f.components ?? []).map((c) => c.name),
      labels,
      affectsVersions: (f.versions ?? []).map((v) => v.name),
      fixVersions: (f.fixVersions ?? []).map((v) => v.name),
      linkedTestCases: [...linked],
      created: f.created ?? new Date(0).toISOString(),
      updated: f.updated ?? f.created ?? new Date(0).toISOString(),
      resolutionDate: f.resolutiondate ?? null,
      url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/browse/${i.key}`,
    };
  }
}
