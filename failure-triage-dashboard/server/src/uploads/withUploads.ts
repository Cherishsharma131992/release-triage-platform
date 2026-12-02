import type { AutomationResultsAdapter, HealthCheckResult } from '../../../contracts/adapters';
import type { Execution, ExecutionSummary } from '../../../contracts/domain';
import type { IntegrationPlugin } from '../../../contracts/plugins';

/** No CI results source: executions arrive only through dashboard uploads (RESULTS_ADAPTER=uploads). */
export class UploadsOnlyResultsAdapter implements AutomationResultsAdapter {
  readonly name = 'Automation Framework (Allure uploads)';
  readonly adapter = 'allure-uploads';

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true };
  }

  async listExecutions(): Promise<ExecutionSummary[]> {
    return [];
  }

  async getExecution(executionId: string): Promise<Execution> {
    throw new Error(`Execution ${executionId} not found`);
  }
}

export const plugins: IntegrationPlugin[] = [{ kind: 'results', mode: 'uploads', create: () => new UploadsOnlyResultsAdapter() }];

/**
 * Serves executions uploaded through the dashboard alongside the configured results source (mock or live),
 * so an upload is assessed exactly like a CI run. Health is that of the configured source.
 */
export class WithUploadsResultsAdapter implements AutomationResultsAdapter {
  readonly name: string;
  readonly adapter: string;

  constructor(
    private readonly primary: AutomationResultsAdapter,
    private readonly uploads: AutomationResultsAdapter,
  ) {
    this.name = primary.name;
    this.adapter = primary.adapter;
  }

  healthCheck(): Promise<HealthCheckResult> {
    return this.primary.healthCheck();
  }

  async listExecutions(): Promise<ExecutionSummary[]> {
    const [own, uploaded] = await Promise.all([this.primary.listExecutions(), this.uploads.listExecutions()]);
    return [...own, ...uploaded].sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
  }

  async getExecution(executionId: string): Promise<Execution> {
    if (executionId.startsWith('upload-')) return this.uploads.getExecution(executionId);
    return this.primary.getExecution(executionId);
  }
}
