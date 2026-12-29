import { requireEnv } from '../../../platform/contracts/http';
import type { IntegrationPlugin } from '../../../platform/contracts/plugins';
import { AllureResultsDirAdapter } from './allureResults';

/** RESULTS_ADAPTER=live → Allure results directories under ALLURE_RESULTS_DIR. */
export const plugins: IntegrationPlugin[] = [
  {
    kind: 'results',
    mode: 'live',
    create: (env, { artifacts }) =>
      new AllureResultsDirAdapter(requireEnv(env, 'ALLURE_RESULTS_DIR'), artifacts, Number(env.ALLURE_SETTLE_MS ?? 60_000)),
  },
];
