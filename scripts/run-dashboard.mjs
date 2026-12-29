// Starts the dashboard for one application under test: node scripts/run-dashboard.mjs <application>
// (a folder under applications/ with an application.json). Reports are kept in applications/<app>/.dashboard-data.
import path from 'node:path';
import { APPLICATIONS_DIR, shutdown, startDashboard } from './lib/launch.mjs';

const app = process.argv[2] ?? process.env.APP;
try {
  await startDashboard({ app, dataDir: path.join(APPLICATIONS_DIR, app ?? '', '.dashboard-data'), tag: app ?? 'dashboard' });
  console.log('  Press Ctrl+C to stop the dashboard.');
} catch (err) {
  console.error(`\n[dashboard] ${err.message}`);
  shutdown(1);
}
