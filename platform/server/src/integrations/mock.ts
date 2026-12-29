import type { ArtifactSink } from '../../../contracts/adapters';
import type { Adapters } from '../../../contracts/adapters';
import { MockAllureAdapter } from '../../../../integrations/automation-results/allure/mockAllure';
import path from 'path';
import { PLATFORM_DIR } from '../../../contracts/paths';
import { FileDefectAdapter } from '../../../../integrations/project-management/jira/fileJira';
import { MockPlaywrightMcpAdapter } from '../../../../integrations/revalidation/playwright-mcp/mockPlaywrightMcp';
import { MockZephyrAdapter } from '../../../mock-data/mockZephyr';

/** `unavailable` lists integrations to simulate as down: allure, zephyr, jira, playwright. */
export function createMockAdapters(artifacts: ArtifactSink, unavailable: string[] = []): Adapters {
  const up = (n: string) => !unavailable.includes(n);
  return {
    results: new MockAllureAdapter(artifacts, up('allure')),
    testCases: new MockZephyrAdapter(up('zephyr')),
    // Mock mode reads the bundled Jira seed through the file adapter (no separate mock Jira adapter).
    defects: new FileDefectAdapter(path.join(PLATFORM_DIR, 'mock-data', 'jira-issues.json'), up('jira')),
    revalidation: new MockPlaywrightMcpAdapter(artifacts, up('playwright')),
  };
}
