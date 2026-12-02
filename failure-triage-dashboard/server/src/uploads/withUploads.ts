import type { AutomationResultsAdapter, HealthCheckResult } from '../../../contracts/adapters';
import type { Execution, ExecutionSummary } from '../../../contracts/domain';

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
