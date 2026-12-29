import fs from 'fs';
import os from 'os';
import path from 'path';
import { AllureResultsDirAdapter } from '../../../integrations/automation-results/allure/allureResults';
import { adapterSelection, createAdapters } from './integrations';
import { UploadService } from './uploads/uploadService';
import { WithUploadsResultsAdapter } from './uploads/withUploads';
import type { Adapters } from '../../contracts/adapters';
import { createAIProvider, type AIProvider } from './ai';
import { AiAssist } from './ai/aiAssist';
import { aiConfigFromEnv } from './ai/aiClient';
import { AssessmentService } from './pipeline/assessmentService';
import { loadPolicy, type ReleasePolicy } from './policy/policy';
import { seedDemoData } from './store/seed';
import { Store } from './store/store';

export interface BootstrapOptions {
  dbPath: string;
  policyPath: string;
  /** Adapter selection and live-integration settings (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  mockUnavailable?: string[];
  seedDemoData?: boolean;
  ai?: AIProvider;
  /** AI behind the "Enable AI" switch (default: OpenRouter settings from env). */
  aiAssist?: AiAssist;
  /** Where Allure results uploaded through the dashboard are kept (default: `uploads/` next to the database). */
  uploadsDir?: string;
}

function defaultUploadsDir(dbPath: string): string {
  if (dbPath === ':memory:') return fs.mkdtempSync(path.join(os.tmpdir(), 'rtp-uploads-'));
  return path.join(path.dirname(path.resolve(dbPath)), 'uploads');
}

export function bootstrap(opts: BootstrapOptions) {
  const store = new Store(opts.dbPath);
  const env = opts.env ?? process.env;
  const configured: Adapters = createAdapters(env, store, opts.mockUnavailable ?? []);
  // Uploaded runs are served next to the configured results source and assessed the same way.
  const uploads = new UploadService(opts.uploadsDir ?? defaultUploadsDir(opts.dbPath));
  const adapters: Adapters = {
    ...configured,
    results: new WithUploadsResultsAdapter(configured.results, new AllureResultsDirAdapter(uploads.root, store)),
  };
  const selection = adapterSelection(env);
  if (opts.seedDemoData ?? selection.results === 'mock') seedDemoData(store);
  // Re-read on every assessment so policy edits apply without a restart.
  const policy = (): ReleasePolicy => loadPolicy(opts.policyPath);
  policy();
  const ai = opts.ai ?? createAIProvider();
  const aiAssist = opts.aiAssist ?? new AiAssist(store, aiConfigFromEnv(env), /^(1|true|yes)$/i.test(env.AI_ENABLED ?? ''));
  const service = new AssessmentService({ adapters, ai, policy, store, aiAssist });
  return { store, adapters, selection, policy, ai, service, uploads, aiAssist };
}
