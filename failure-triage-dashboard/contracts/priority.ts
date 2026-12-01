import type { TestCasePriority } from './domain';

/** Maps a tool's priority name (Critical/Blocker/P1, High/Major, Low/Minor, ...) to the platform's priority. */
export function normalizePriority(name: string | undefined): TestCasePriority {
  const n = (name ?? '').toLowerCase();
  if (/critical|blocker|highest|p0|p1/.test(n)) return 'Critical';
  if (/high|major|p2/.test(n)) return 'High';
  if (/low|minor|trivial|p4/.test(n)) return 'Low';
  return 'Normal';
}
