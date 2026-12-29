import type { Adapters, ArtifactSink } from './adapters';

export type IntegrationKind = keyof Adapters;

/**
 * One way of providing an integration, e.g. TestRail for test cases or Jira Cloud for defects.
 * Each tool folder exports `plugins: IntegrationPlugin[]`; the dashboard registry lists them.
 */
export interface Plugin<K extends IntegrationKind> {
  kind: K;
  /** Selector value that picks this plugin: RESULTS_ADAPTER / TCM_ADAPTER / DEFECTS_ADAPTER / REVALIDATION_ADAPTER. */
  mode: string;
  create(env: NodeJS.ProcessEnv, ctx: { artifacts: ArtifactSink }): Adapters[K];
}

export type IntegrationPlugin = { [K in IntegrationKind]: Plugin<K> }[IntegrationKind];
