import fs from 'fs';
import path from 'path';

/** Repo root: the nearest ancestor holding package.json and the dashboard workspace (works from src and dist). */
function findRepoRoot(start: string): string {
  for (let d = start; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'failure-triage-dashboard', 'server', 'package.json'))) return d;
    if (path.dirname(d) === d) throw new Error(`Repository root not found above ${start}`);
  }
}

export const REPO_ROOT = findRepoRoot(__dirname);
export const DASHBOARD_DIR = path.join(REPO_ROOT, 'failure-triage-dashboard');
