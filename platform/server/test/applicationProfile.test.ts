import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { APPLICATIONS_DIR } from '../../contracts/paths';
import { applicationSettings, applyApplicationProfile, readApplicationProfile } from '../src/applicationProfile';

const demo = path.join(APPLICATIONS_DIR, 'demo-shop');

describe('application profiles (applications/<app>/application.json)', () => {
  it('turns the demo shop profile into settings, with paths inside the application folder', () => {
    const s = applicationSettings('demo-shop');
    expect(s).toMatchObject({
      APP: 'demo-shop',
      APP_NAME: 'Demo Shop',
      PLAYWRIGHT_BASE_URL_DEVELOP: 'http://develop.shop.localhost:4101',
      PLAYWRIGHT_BASE_URL_STAGING: 'http://staging.shop.localhost:4102',
      TCM_ADAPTER: 'testrail',
      TESTCASES_FILE: path.join(demo, 'test-cases', 'test-cases.json'),
      TESTRAIL_KEY_MAP_FILE: path.join(demo, 'mapping', 'testrail-key-map.json'),
      TESTRAIL_FALLBACK_CASES: path.join(demo, 'test-cases', 'test-cases.json'),
      DEFECTS_ADAPTER: 'live',
    });
    // Left out of the profile, so .env decides.
    expect(s).not.toHaveProperty('TESTRAIL_PROJECT');
    expect(s).not.toHaveProperty('JIRA_PROJECT_KEYS');
    for (const k of ['TESTCASES_FILE', 'TESTRAIL_KEY_MAP_FILE']) expect(fs.existsSync(s[k])).toBe(true);
  });

  it('maps each tool to its adapter and settings', () => {
    const s = applicationSettings('x', {
      name: 'X',
      testManagement: { tool: 'zephyr', project: 'XP', testCases: 'tc.json', keyMap: 'map.json' },
      projectManagement: { tool: 'file', projectKeys: ['A', 'B'], issues: 'issues.json' },
    });
    expect(s).toMatchObject({ TCM_ADAPTER: 'live', ZEPHYR_PROJECT_KEY: 'XP', DEFECTS_ADAPTER: 'file', JIRA_PROJECT_KEYS: 'A,B' });
    expect(s.JIRA_ISSUES_FILE).toBe(path.join(APPLICATIONS_DIR, 'x', 'issues.json'));
    // A tool added later is selected by its plugin mode, without changing this loader.
    expect(applicationSettings('x', { name: 'X', testManagement: { tool: 'xray' } }).TCM_ADAPTER).toBe('xray');
    expect(() => applicationSettings('x', { name: 'X', testManagement: { tool: '' } })).toThrow(/testManagement.tool is missing/);
  });

  it('does not override settings already made in the shell', () => {
    const env: NodeJS.ProcessEnv = { APP: 'demo-shop', TCM_ADAPTER: 'mock' };
    expect(applyApplicationProfile(env)).toBe('demo-shop');
    expect(env.TCM_ADAPTER).toBe('mock');
    expect(env.PLAYWRIGHT_BASE_URL_DEVELOP).toBe('http://develop.shop.localhost:4101');
    expect(applyApplicationProfile({})).toBeNull();
  });

  it('names the known applications when one is missing, and the template is a valid profile', () => {
    expect(() => readApplicationProfile('nope')).toThrow(/Known applications: .*demo-shop/);
    expect(applicationSettings('_template')).toMatchObject({ TCM_ADAPTER: 'testrail', TESTRAIL_PROJECT: 'My Application', JIRA_PROJECT_KEYS: 'MYAPP' });
  });
});
