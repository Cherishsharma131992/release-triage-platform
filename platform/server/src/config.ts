import path from 'path';
import { PLATFORM_DIR } from '../../contracts/paths';

const root = path.join(PLATFORM_DIR, 'server');

export const config = {
  port: Number(process.env.PORT ?? 4000),
  dbPath: process.env.DB_PATH ?? path.join(root, 'data', 'triage.db'),
  policyPath: process.env.POLICY_PATH ?? path.join(PLATFORM_DIR, 'config', 'release-policy.yaml'),
  webDist: process.env.WEB_DIST ?? path.join(PLATFORM_DIR, 'web', 'dist'),
  mockUnavailable: (process.env.MOCK_UNAVAILABLE ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  uploadsDir: process.env.UPLOADS_DIR || undefined,
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS ?? 60_000),
  seedDemoData: process.env.SEED_DEMO_DATA === undefined ? undefined : process.env.SEED_DEMO_DATA !== 'false',
};
