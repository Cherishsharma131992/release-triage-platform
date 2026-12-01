import type { Adapters, ArtifactSink } from '../../../contracts/adapters';
import type { IntegrationKind, IntegrationPlugin, Plugin } from '../../../contracts/plugins';
import { createMockAdapters } from './mock';
import { PLUGINS } from './registry';

export type AdapterMode = string;
export type AdapterSelection = Record<IntegrationKind, AdapterMode>;

const SELECTORS: Record<IntegrationKind, string> = {
  results: 'RESULTS_ADAPTER',
  testCases: 'TCM_ADAPTER',
  defects: 'DEFECTS_ADAPTER',
  revalidation: 'REVALIDATION_ADAPTER',
};
const KINDS = Object.keys(SELECTORS) as IntegrationKind[];

/**
 * ADAPTER_MODE=mock|live sets the default; RESULTS_/TCM_/DEFECTS_/REVALIDATION_ADAPTER override per integration.
 * Valid values are `mock` plus the `mode` of every registered plugin of that kind (see ./registry).
 */
export function adapterSelection(env: NodeJS.ProcessEnv, plugins: IntegrationPlugin[] = PLUGINS): AdapterSelection {
  if (env.ADAPTER_MODE && !['mock', 'live'].includes(env.ADAPTER_MODE)) throw new Error(`ADAPTER_MODE must be "mock" or "live"`);
  const base = env.ADAPTER_MODE === 'live' ? 'live' : 'mock';
  const sel = (kind: IntegrationKind): AdapterMode => {
    const name = SELECTORS[kind];
    const v = (env[name] ?? base).toLowerCase();
    const allowed = ['mock', ...plugins.filter((p) => p.kind === kind).map((p) => p.mode)];
    if (!allowed.includes(v)) throw new Error(`${name} must be one of ${allowed.join(', ')} (got "${v}")`);
    return v;
  };
  return Object.fromEntries(KINDS.map((k) => [k, sel(k)])) as AdapterSelection;
}

export function createAdapters(
  env: NodeJS.ProcessEnv,
  artifacts: ArtifactSink,
  mockUnavailable: string[] = [],
  plugins: IntegrationPlugin[] = PLUGINS,
): Adapters {
  const s = adapterSelection(env, plugins);
  const mock = createMockAdapters(artifacts, mockUnavailable);
  const pick = <K extends IntegrationKind>(kind: K): Adapters[K] => {
    if (s[kind] === 'mock') return mock[kind];
    const p = plugins.find((x) => x.kind === kind && x.mode === s[kind]) as Plugin<K>;
    return p.create(env, { artifacts });
  };
  return { results: pick('results'), testCases: pick('testCases'), defects: pick('defects'), revalidation: pick('revalidation') };
}
