import type { IntegrationPlugin } from '../../failure-triage-dashboard/contracts/plugins';
import { TestRailAdapter, testRailConfigFromEnv } from './testRail';
import { localCasesConfigFromEnv, TestRailWithLocalFallback } from './localFallback';

/** TCM_ADAPTER=testrail → TestRail; with TESTRAIL_FALLBACK_CASES, a local copy of the test cases is used while TestRail is unavailable. */
export const plugins: IntegrationPlugin[] = [
  { kind: 'testCases', mode: 'testrail', create: (env) => {
      const testRail = new TestRailAdapter(testRailConfigFromEnv(env));
      const local = localCasesConfigFromEnv(env);
      return local ? new TestRailWithLocalFallback(testRail, local) : testRail;
    },
  },
];
