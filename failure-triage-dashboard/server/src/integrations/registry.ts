import type { IntegrationPlugin } from '../../../contracts/plugins';
import { plugins as allure } from '../../../allure';
import { plugins as playwrightMcp } from '../../../playwright-mcp';
import { plugins as jira } from '../../../../project-management/jira';
import { plugins as testRail } from '../../../../test-case-management/testrail';
import { plugins as zephyr } from '../../../../test-case-management/zephyr';
import { plugins as uploadsOnly } from '../uploads/withUploads';

/**
 * Every integration the dashboard can use, besides the built-in `mock` mode.
 * To add a tool: create its folder (e.g. test-case-management/xray), export `plugins`, and list it here.
 */
export const PLUGINS: IntegrationPlugin[] = [...allure, ...uploadsOnly, ...playwrightMcp, ...jira, ...zephyr, ...testRail];
