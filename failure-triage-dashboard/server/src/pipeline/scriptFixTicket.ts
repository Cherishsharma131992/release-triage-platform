import type { DefectTrackerAdapter } from '../../../contracts/adapters';
import { APP_NAME, type Assessment, type DefectCreateOptions, type JiraIssue, type JiraPriority, type NewDefectDraft, type ReportedDefect } from '../../../contracts/domain';
import type { ScriptFixReport } from '../../../contracts/scriptFixes';
import type { Store } from '../store/store';
import { scriptFixReportFor } from '../report/scriptFixReport';
import { BugReportError } from './bugReport';

const MAX_DESCRIPTION = 28_000;

/** Label of "Scripts to Fix" tickets: such tickets are never matched to failures as their defect. */
export const SCRIPT_FIX_TICKET_LABEL = 'automation-script-fix';

/** Drops "Scripts to Fix" tickets from Jira search results used to match failures to defects. */
export const defectsOnly = (issues: JiraIssue[]): JiraIssue[] => issues.filter((i) => !i.labels.includes(SCRIPT_FIX_TICKET_LABEL));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Issue type for script maintenance work: a Task when the project has one, else the first type it offers. */
export function ticketIssueType(options: DefectCreateOptions): string {
  return options.issueTypes.find((t) => /^task$/i.test(t)) ?? options.issueTypes.find((t) => /task|story/i.test(t)) ?? options.issueTypes[0] ?? 'Task';
}

/** One Jira ticket listing every script to fix from the "Scripts to Fix Report", by kind of fix. */
export function buildScriptFixTicketDraft(r: ScriptFixReport, options: DefectCreateOptions): NewDefectDraft {
  const high = r.groups.flatMap((g) => g.items).filter((i) => i.priority === 'HIGH').length;
  const summary = clip(`Fix ${r.total} automation script${r.total === 1 ? '' : 's'}: release ${r.release}, build ${r.build}`, 250);

  const lines: string[] = [
    '## Summary',
    `${r.total} automation script${r.total === 1 ? '' : 's'} to fix${high ? ` (${high} high priority)` : ''}, from release ${r.release} build ${r.build} and ${r.pastRunsAnalysed} earlier run${r.pastRunsAnalysed === 1 ? '' : 's'} with failures.`,
    ...r.groups.map((g) => `- ${g.label}: ${g.items.length}`),
  ];
  for (const g of r.groups) {
    lines.push('', `## ${g.label} (${g.items.length})`, g.description);
    for (const i of g.items) {
      lines.push(
        '',
        `### [${i.priority}] ${i.testCaseKey ? `${i.testCaseKey} ` : ''}${i.testName}`,
        `- Script: ${i.location ?? 'location unknown'}${i.method ? ` (${i.method}())` : ''}`,
        ...(i.testCaseUrl ? [`- Test case: ${i.testCaseUrl}`] : []),
        ...(i.businessCritical ? ['- Business critical'] : []),
        `- ${i.inThisRun ? 'Failed in this run' : 'Passed in this run; failed in earlier runs'}${i.past.failedRuns ? `, failed in ${i.past.failedRuns} earlier run${i.past.failedRuns > 1 ? 's' : ''}` : ''}`,
        `- Why: ${i.reason}`,
        '```',
        clip(i.error.trim(), 600),
        '```',
        'Suggested fix:',
        ...i.fixes.map((x) => `- ${x}`),
      );
    }
  }
  lines.push('', `Created from the Scripts to Fix Report of the ${APP_NAME}.`);
  let description = lines.join('\n');
  if (description.length > MAX_DESCRIPTION) {
    description = `${description.slice(0, MAX_DESCRIPTION)}\n\n… (cut: download the Scripts to Fix Report PDF for the full list)`;
  }

  const want: JiraPriority = high ? 'High' : 'Medium';
  return {
    project: options.projects[0] ?? '',
    issueType: ticketIssueType(options),
    summary,
    description,
    priority: options.fields.priority ? (options.priorities.includes(want) ? want : options.priorities[0] ?? null) : null,
    // No test case keys or "automation" label, and the label below keeps it out of defect matching (see defectsOnly).
    labels: options.fields.labels ? ['release-triage', SCRIPT_FIX_TICKET_LABEL] : [],
    components: [],
    affectsVersions: options.fields.affectsVersions && r.release ? [r.release] : [],
  };
}

/** Creates the "Scripts to Fix" Jira ticket of an assessment and records it there (one per assessment). */
export class ScriptFixTicketService {
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly defects: () => DefectTrackerAdapter,
  ) {}

  private tracker() {
    const t = this.defects();
    if (!t.createOptions || !t.createIssue) throw new BugReportError(`${t.name} does not support creating issues`, 501);
    return t as Required<Pick<DefectTrackerAdapter, 'createOptions' | 'createIssue'>> & DefectTrackerAdapter;
  }

  private find(assessmentId: string) {
    const a = this.store.getAssessment(assessmentId);
    if (!a) throw new BugReportError('Assessment not found', 404);
    return a;
  }

  private check(a: Assessment): ScriptFixReport {
    if (a.scriptFixTicket) throw new BugReportError(`A Jira ticket was already created for these fixes: ${a.scriptFixTicket.key}`, 409);
    const report = scriptFixReportFor(this.store, a);
    if (!report.total) throw new BugReportError('No automation scripts to fix', 409);
    return report;
  }

  async draft(assessmentId: string) {
    const report = this.check(this.find(assessmentId));
    const options = await this.tracker().createOptions();
    return { draft: buildScriptFixTicketDraft(report, options), options, evidence: [] };
  }

  async create(assessmentId: string, draft: NewDefectDraft) {
    if (this.inFlight.has(assessmentId)) throw new BugReportError('This ticket is already being created', 409);
    this.inFlight.add(assessmentId);
    try {
      this.check(this.find(assessmentId));
      const created = await this.tracker().createIssue(draft, []);
      const ticket: ReportedDefect = {
        key: created.issue.key,
        url: created.issue.url,
        summary: created.issue.summary,
        issueType: created.issue.issueType,
        reportedAt: new Date().toISOString(),
        attachments: 0,
      };
      // Re-read so a concurrent save of the same assessment is not overwritten with stale data.
      const assessment = this.find(assessmentId);
      assessment.scriptFixTicket = ticket;
      this.store.saveAssessment(assessment);
      return { reported: ticket, warning: created.warning ?? null, assessment };
    } finally {
      this.inFlight.delete(assessmentId);
    }
  }
}
