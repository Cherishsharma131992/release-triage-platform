import type { IntegrationPlugin } from '../../failure-triage-dashboard/contracts/plugins';
import { TestRailAdapter, testRailConfigFromEnv } from './testRail';

/** TCM_ADAPTER=testrail → TestRail. */
export const plugins: IntegrationPlugin[] = [
  { kind: 'testCases', mode: 'testrail', create: (env) => new TestRailAdapter(testRailConfigFromEnv(env)) },
];
