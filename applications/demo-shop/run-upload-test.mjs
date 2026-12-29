// Upload-only dashboard for the demo shop: starts the demo shop once per environment (Develop on
// http://develop.shop.localhost:4101, Staging on http://staging.shop.localhost:4102) and then the dashboard with
// APP=demo-shop, so every other setting comes from applications/demo-shop/application.json and .env.
// Reports are kept between launches (Assessment dropdown, pass rate trend); FRESH=1 starts from an empty database.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENVIRONMENTS } from './app/environments.mjs';
import { ROOT, isUp, log as say, shutdown, start, startDashboard, waitFor } from '../../scripts/lib/launch.mjs';

const demoDir = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const log = (msg) => say('upload-test', msg);
// vat: the no-go sample's failures reproduce on MCP re-runs; search: the hold sample's known defect.
const bugs = env.BUGS ?? 'vat,search';
// One shop per environment; SHOP_PORT_DEVELOP / SHOP_PORT_STAGING move them to other ports.
const shops = Object.values(ENVIRONMENTS).map((e) => {
  const port = Number(env[`SHOP_PORT_${e.name.toUpperCase()}`] ?? e.port);
  return { ...e, port, url: `http://${e.name}.shop.localhost:${port}`, local: `http://127.0.0.1:${port}` };
});

try {
  // The application under test, once per environment: Playwright MCP re-runs an upload's failures on the environment chosen for it.
  for (const shop of shops) {
    if (await isUp(`${shop.local}/health`)) {
      const running = await fetch(`${shop.local}/api/build`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (running?.environment !== shop.name) {
        throw new Error(`Port ${shop.port} is already used by ${running?.environment ? `the ${running.environment} shop` : 'another program'}. ` +
          `Close it, or set SHOP_PORT_${shop.name.toUpperCase()} to a free port.`);
      }
      log(`${shop.label} demo shop already running on ${shop.url} (bugs: ${running.bugs?.join(', ') || 'none'})`);
    } else {
      log(`Starting the ${shop.label} demo shop on ${shop.url} (bugs: ${bugs || 'none'})`);
      start(process.execPath, [path.join(demoDir, 'app', 'server.mjs'), `--env=${shop.name}`], { env: { ...env, SHOP_PORT: String(shop.port), BUGS: bugs } });
      await waitFor(`${shop.local}/health`);
    }
  }

  await startDashboard({
    app: 'demo-shop',
    // This launcher's database and uploads (clean-dashboard-data.bat clears it).
    dataDir: path.join(demoDir, '.upload-test'),
    tag: 'upload-test',
    // The shops' actual URLs, in case SHOP_PORT_* moved them.
    env: Object.fromEntries(shops.map((s) => [`PLAYWRIGHT_BASE_URL_${s.name.toUpperCase()}`, s.url])),
  });
  console.log(`  Sample uploads: ${path.relative(ROOT, path.join(demoDir, 'sample-allure-results'))}\\{go,no-go,hold,selected}.zip`);
  console.log('  Press Ctrl+C to stop the dashboard and the demo shops.');
} catch (err) {
  console.error(`\n[upload-test] ${err.message}`);
  shutdown(1);
}
