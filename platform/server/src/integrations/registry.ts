import type { IntegrationPlugin } from '../../../contracts/plugins';
import { plugins as allure } from '../../../../integrations/automation-results/allure';
import { plugins as playwrightMcp } from '../../../../integrations/revalidation/playwright-mcp';
import { plugins as jira } from '../../../../integrations/project-management/jira';
import { plugins as testRail } from '../../../../integrations/test-management/testrail';
import { plugins as zephyr } from '../../../../integrations/test-management/zephyr';
import { plugins as uploadsOnly } from '../uploads/withUploads';

/**
 * Every integration the dashboard can use, besides the built-in `mock` mode.
 * To add a tool: create its folder under integrations/<kind>/ (e.g. integrations/test-management/xray), export `plugins`,
 * and list it here. See integrations/README.md.
 */
export const PLUGINS: IntegrationPlugin[] = [...allure, ...uploadsOnly, ...playwrightMcp, ...jira, ...zephyr, ...testRail];
