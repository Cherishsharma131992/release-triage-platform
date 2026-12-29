import type { IntegrationPlugin } from '../../../platform/contracts/plugins';
import { PlaywrightMcpAdapter, playwrightMcpConfigFromEnv } from './playwrightMcp';

/** REVALIDATION_ADAPTER=live → re-runs failures in a real browser through Playwright MCP. */
export const plugins: IntegrationPlugin[] = [
  { kind: 'revalidation', mode: 'live', create: (env, { artifacts }) => new PlaywrightMcpAdapter(playwrightMcpConfigFromEnv(env), artifacts) },
];
