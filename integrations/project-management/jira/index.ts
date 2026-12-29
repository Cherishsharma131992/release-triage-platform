import { requireEnv } from '../../../platform/contracts/http';
import type { IntegrationPlugin } from '../../../platform/contracts/plugins';
import { FileDefectAdapter } from './fileJira';
import { JiraCloudAdapter, jiraConfigFromEnv } from './jiraCloud';

/** DEFECTS_ADAPTER=live → Jira Cloud; DEFECTS_ADAPTER=file → Jira issues JSON export (JIRA_ISSUES_FILE). */
export const plugins: IntegrationPlugin[] = [
  { kind: 'defects', mode: 'live', create: (env) => new JiraCloudAdapter(jiraConfigFromEnv(env)) },
  { kind: 'defects', mode: 'file', create: (env) => new FileDefectAdapter(requireEnv(env, 'JIRA_ISSUES_FILE')) },
];
