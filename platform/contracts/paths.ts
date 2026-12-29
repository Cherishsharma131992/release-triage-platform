import fs from 'fs';
import path from 'path';

/** Repo root: the nearest ancestor holding package.json and the platform workspace (works from src and dist). */
function findRepoRoot(start: string): string {
  for (let d = start; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'platform', 'server', 'package.json'))) return d;
    if (path.dirname(d) === d) throw new Error(`Repository root not found above ${start}`);
  }
}

export const REPO_ROOT = findRepoRoot(__dirname);
/** The utility itself: contracts, server, web, config. */
export const PLATFORM_DIR = path.join(REPO_ROOT, 'platform');
/** One folder per application under test, each with an application.json. */
export const APPLICATIONS_DIR = path.join(REPO_ROOT, 'applications');
