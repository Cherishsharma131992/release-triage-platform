import fs from 'fs';
import path from 'path';
import { REPO_ROOT } from '../../contracts/paths';
import { applyApplicationProfile } from './applicationProfile';

/**
 * Settings, in order of precedence:
 * 1. variables set in the shell,
 * 2. the application profile applications/<APP>/application.json, when APP (or a --app=<name> argument) is set,
 * 3. the repo-root `.env` (or ENV_FILE): shared settings and secrets.
 */
const appArg = process.argv.find((a) => a.startsWith('--app='));
if (appArg) process.env.APP = appArg.slice('--app='.length);
applyApplicationProfile(process.env);
const envFile = process.env.ENV_FILE ?? path.join(REPO_ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
