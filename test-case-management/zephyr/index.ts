import { requireEnv } from '../../failure-triage-dashboard/contracts/http';
import type { IntegrationPlugin } from '../../failure-triage-dashboard/contracts/plugins';
import { FileTestCaseAdapter } from './fileZephyr';
import { ZephyrScaleAdapter, zephyrConfigFromEnv } from './zephyrScale';

/** TCM_ADAPTER=live → Zephyr Scale Cloud; TCM_ADAPTER=file → test-case JSON export (ZEPHYR_TESTCASES_FILE). */
export const plugins: IntegrationPlugin[] = [
  { kind: 'testCases', mode: 'live', create: (env) => new ZephyrScaleAdapter(zephyrConfigFromEnv(env)) },
  { kind: 'testCases', mode: 'file', create: (env) => new FileTestCaseAdapter(requireEnv(env, 'ZEPHYR_TESTCASES_FILE')) },
];
