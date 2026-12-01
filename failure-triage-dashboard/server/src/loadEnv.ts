import fs from 'fs';
import path from 'path';
import { REPO_ROOT } from '../../contracts/paths';

/** Loads the repo-root `.env` (or ENV_FILE) into process.env; variables already set in the shell win. */
const envFile = process.env.ENV_FILE ?? path.join(REPO_ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
