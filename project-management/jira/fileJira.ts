import type { DefectCreateOptions, JiraIssue, JiraPriority, NewDefectDraft } from '../../failure-triage-dashboard/contracts/domain';
import type { AddedComment, CreatedDefect, DefectAttachment, DefectTrackerAdapter, HealthCheckResult, JiraSearchQuery } from '../../failure-triage-dashboard/contracts/adapters';
import { fileHealth, readJsonArray } from '../../failure-triage-dashboard/contracts/jsonFile';

const PRIORITIES: JiraPriority[] = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
const SEVERITY = { Highest: 'Blocker', High: 'Critical', Medium: 'Major', Low: 'Minor', Lowest: 'Trivial' } as const;

/**
 * Jira issues from a JSON export (platform JiraIssue shape). Ranking is done by the correlator.
 * Issues reported from the dashboard are kept in memory (the export file is never modified) and last until restart.
 */
export class FileDefectAdapter implements DefectTrackerAdapter {
  readonly name = 'Jira (file export)';
  readonly adapter = 'file-jira';
  private readonly created: JiraIssue[] = [];

  constructor(private readonly file: string, private readonly available = true) {}

  async healthCheck(): Promise<HealthCheckResult> {
    return this.available ? fileHealth(this.file) : { ok: false, message: 'Jira unreachable (simulated outage)' };
  }

  async getIssues(keys: string[]): Promise<JiraIssue[]> {
    this.assertAvailable();
    const wanted = new Set(keys);
    return this.all().filter((i) => wanted.has(i.key));
  }

  async searchIssues(query: JiraSearchQuery): Promise<JiraIssue[]> {
    this.assertAvailable();
    return this.all().filter((i) => !query.openOnly || i.statusCategory !== 'Done');
  }

  async createOptions(): Promise<DefectCreateOptions> {
    this.assertAvailable();
    const projects = [...new Set(this.all().map((i) => i.key.replace(/-\d+$/, '')))];
    return {
      tracker: this.name,
      projects: projects.length ? projects : ['DEMO'],
      issueTypes: ['Bug'],
      priorities: [...PRIORITIES],
      fields: { priority: true, labels: true, components: true, affectsVersions: true, attachments: true },
    };
  }

  async createIssue(draft: NewDefectDraft, attachments: DefectAttachment[] = []): Promise<CreatedDefect> {
    this.assertAvailable();
    const all = this.all();
    const next = Math.max(0, ...all.filter((i) => i.key.startsWith(`${draft.project}-`)).map((i) => Number(i.key.split('-').pop()) || 0)) + 1;
    const key = `${draft.project}-${next}`;
    const browse = all[0]?.url.replace(/\/browse\/.*$/, '') ?? 'https://jira.example';
    const labels = draft.labels.map((l) => l.trim().replace(/\s+/g, '-')).filter(Boolean);
    const priority = draft.priority ?? 'Medium';
    const now = new Date().toISOString();
    const issue: JiraIssue = {
      key,
      summary: draft.summary.trim(),
      description: draft.description,
      issueType: draft.issueType,
      status: 'Open',
      statusCategory: 'To Do',
      severity: SEVERITY[priority],
      priority,
      components: draft.components,
      labels,
      affectsVersions: draft.affectsVersions,
      fixVersions: [],
      linkedTestCases: labels.filter((l) => /^[A-Z][A-Z0-9]*-T\d+$|^C\d+$/.test(l)),
      created: now,
      updated: now,
      resolutionDate: null,
      url: `${browse}/browse/${key}`,
    };
    this.created.push(issue);
    return { issue, attached: attachments.length };
  }

  /** Comments are kept in memory (file mode has no real Jira). */
  readonly comments: Array<{ issueKey: string; text: string; id: string }> = [];

  async addComment(issueKey: string, text: string): Promise<AddedComment> {
    this.assertAvailable();
    const issue = this.all().find((i) => i.key === issueKey);
    if (!issue) throw new Error(`Jira issue ${issueKey} not found`);
    const id = String(10000 + this.comments.length + 1);
    this.comments.push({ issueKey, text, id });
    return { id, url: `${issue.url}?focusedCommentId=${id}` };
  }

  /** Issues reopened from the dashboard (in memory, like created issues). */
  private readonly reopened = new Map<string, string>();

  async reopenIssue(issueKey: string): Promise<JiraIssue> {
    this.assertAvailable();
    const issue = this.all().find((i) => i.key === issueKey);
    if (!issue) throw new Error(`Jira issue ${issueKey} not found`);
    if (issue.statusCategory !== 'Done') throw new Error(`Jira issue ${issueKey} is not closed (status ${issue.status})`);
    this.reopened.set(issueKey, new Date().toISOString());
    return this.all().find((i) => i.key === issueKey)!;
  }

  private all(): JiraIssue[] {
    return [...readJsonArray<JiraIssue>(this.file), ...this.created].map((i) => {
      const at = this.reopened.get(i.key);
      return at ? { ...i, status: 'Reopened', statusCategory: 'To Do', resolutionDate: null, updated: at } : i;
    });
  }

  private assertAvailable(): void {
    if (!this.available) throw new Error('Jira unreachable (simulated outage)');
  }
}
