import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parseProperties } from '../../../../integrations/automation-results/allure/allureResults';
import type { UploadValidation } from '../../../contracts/domain';
import { readZip } from './zip';

export const UPLOAD_LIMITS = {
  fileBytes: 50 * 1024 * 1024,
  totalBytes: 500 * 1024 * 1024,
  files: 5000,
};

const SAFE_NAME = /^[\w.\- ()]+$/;
const STATUSES = new Set(['passed', 'failed', 'broken', 'skipped', 'unknown']);

/** A rejected upload: shown to the user as-is (HTTP 400). */
export class UploadError extends Error {
  readonly status = 400;
  constructor(message: string, readonly details: string[] = []) {
    super(message);
  }
}

export interface UploadMeta {
  release?: string;
  environment?: string;
  build?: string;
}

interface RawResult {
  uuid?: string;
  historyId?: string;
  fullName?: string;
  name?: string;
  status?: string;
  stop?: number;
  links?: Array<{ type?: string; name?: string }>;
  labels?: Array<{ name?: string; value?: string }>;
  attachments?: Array<{ source?: string }>;
}

const clean = (s: string | undefined) => s?.replace(/[\r\n=:]/g, ' ').trim() || undefined;

/**
 * Receives Allure results through the dashboard (a .zip or the files of an allure-results folder),
 * validates them and publishes them as a new execution under `root`, where an Allure results adapter
 * picks them up. Files are staged in `root/.staging/<uploadId>` until the upload is completed.
 */
export class UploadService {
  private readonly staging: string;
  private readonly meta = new Map<string, UploadMeta>();

  constructor(readonly root: string) {
    this.staging = path.join(root, '.staging');
    fs.mkdirSync(this.staging, { recursive: true });
  }

  create(meta: UploadMeta): string {
    const uploadId = crypto.randomUUID();
    fs.mkdirSync(path.join(this.staging, uploadId));
    this.meta.set(uploadId, { release: clean(meta.release), environment: clean(meta.environment), build: clean(meta.build) });
    return uploadId;
  }

  private dir(uploadId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(uploadId) || !this.meta.has(uploadId)) throw new UploadError('Unknown or expired upload; start the upload again.');
    return path.join(this.staging, uploadId);
  }

  addFile(uploadId: string, name: string, data: Buffer): void {
    const dir = this.dir(uploadId);
    if (!SAFE_NAME.test(name) || name.startsWith('.')) throw new UploadError(`File name not allowed: ${name}`);
    const base = name;
    const files = fs.readdirSync(dir);
    if (files.length >= UPLOAD_LIMITS.files) throw new UploadError(`Too many files (maximum ${UPLOAD_LIMITS.files}).`);
    const used = files.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
    if (used + data.length > UPLOAD_LIMITS.totalBytes) throw new UploadError(`Upload exceeds ${UPLOAD_LIMITS.totalBytes / 1024 / 1024} MB.`);
    fs.writeFileSync(path.join(dir, base), data);
  }

  discard(uploadId: string): void {
    try {
      fs.rmSync(this.dir(uploadId), { recursive: true, force: true });
    } catch {
      // already gone
    }
    this.meta.delete(uploadId);
  }

  /** Unpacks zips, validates the Allure results and publishes them as execution `upload-<timestamp>-<id>`. */
  complete(uploadId: string): { executionId: string; validation: UploadValidation } {
    const dir = this.dir(uploadId);
    const meta = this.meta.get(uploadId)!;
    try {
      this.unpackZips(dir);
      const validation = this.validate(dir, meta);
      this.writeRunInfo(dir, meta, validation);
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
      const executionId = `upload-${stamp}-${uploadId.slice(0, 6)}`;
      if (validation.build === '') validation.build = executionId;
      fs.renameSync(dir, path.join(this.root, executionId));
      this.meta.delete(uploadId);
      return { executionId, validation };
    } catch (err) {
      this.discard(uploadId);
      throw err;
    }
  }

  private unpackZips(dir: string): void {
    for (const zip of fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.zip'))) {
      let entries;
      try {
        entries = readZip(fs.readFileSync(path.join(dir, zip)), UPLOAD_LIMITS.totalBytes);
      } catch (err) {
        throw new UploadError(`Could not read ${zip}: ${(err as Error).message}.`);
      }
      fs.rmSync(path.join(dir, zip));
      const seen = new Map<string, string>();
      for (const e of entries) {
        const base = path.posix.basename(e.name);
        if (e.name.startsWith('__MACOSX/') || base.startsWith('.') || !SAFE_NAME.test(base)) continue;
        if (seen.has(base)) {
          throw new UploadError(`${zip} contains more than one file named ${base} (${seen.get(base)}, ${e.name}).`, [
            'Zip a single allure-results folder from one test run.',
          ]);
        }
        seen.set(base, e.name);
        fs.writeFileSync(path.join(dir, base), e.data);
      }
    }
  }

  private validate(dir: string, meta: UploadMeta): UploadValidation {
    const files = fs.readdirSync(dir);
    const resultFiles = files.filter((f) => f.endsWith('-result.json'));
    if (!resultFiles.length) {
      const looksLikeReport = files.includes('index.html') || files.includes('app.js') || files.includes('widgets');
      throw new UploadError('No Allure results found: expected *-result.json files.', [
        looksLikeReport
          ? 'This looks like a generated Allure HTML report. Upload the raw allure-results folder (or a .zip of it) instead.'
          : 'Upload the allure-results folder written by your test run (or a .zip of it).',
      ]);
    }

    const invalid: string[] = [];
    const latest = new Map<string, RawResult>();
    for (const f of resultFiles) {
      let r: RawResult;
      try {
        r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      } catch {
        invalid.push(`${f}: not valid JSON`);
        continue;
      }
      if (!r || typeof r !== 'object' || !r.uuid || typeof r.name !== 'string' || !STATUSES.has(r.status ?? '')) {
        invalid.push(`${f}: missing uuid, name or a valid status`);
        continue;
      }
      const key = r.historyId ?? r.fullName ?? r.uuid;
      const prev = latest.get(key);
      if (!prev || (r.stop ?? 0) > (prev.stop ?? 0)) latest.set(key, r);
    }
    if (!latest.size) throw new UploadError('None of the *-result.json files are valid Allure results.', invalid.slice(0, 10));

    const results = [...latest.values()];
    const count = (s: string) => results.filter((r) => r.status === s).length;
    const failures = results.filter((r) => r.status === 'failed' || r.status === 'broken');
    const testCaseKey = (r: RawResult) => r.links?.find((l) => l.type === 'tms')?.name ?? r.labels?.find((l) => l.name === 'AS_ID')?.value;
    const missingAttachments = results.flatMap((r) => r.attachments ?? []).filter((a) => a.source && !files.includes(path.basename(a.source))).length;

    const envFile = path.join(dir, 'environment.properties');
    const props = fs.existsSync(envFile) ? parseProperties(fs.readFileSync(envFile, 'utf8')) : {};
    const prop = (...keys: string[]) => {
      const lower = Object.fromEntries(Object.entries(props).map(([k, v]) => [k.toLowerCase(), v]));
      return keys.map((k) => lower[k]).find(Boolean);
    };
    let executorBuild: string | undefined;
    try {
      executorBuild = JSON.parse(fs.readFileSync(path.join(dir, 'executor.json'), 'utf8')).buildName;
    } catch {
      // no executor.json
    }

    const release = meta.release ?? prop('release', 'release.version', 'app.version', 'version') ?? 'unknown';
    const environment = meta.environment ?? prop('environment', 'env', 'stage') ?? 'unknown';
    const warnings: string[] = [];
    if (invalid.length) warnings.push(`${invalid.length} result file(s) skipped as invalid (e.g. ${invalid[0]}).`);
    if (release === 'unknown') warnings.push('Release is unknown: set it here or add RELEASE to environment.properties (used for Jira versions and waivers).');
    if (missingAttachments) warnings.push(`${missingAttachments} attachment(s) referenced by the results are missing (screenshots/logs will not be shown).`);
    const failuresWithoutTestCase = failures.filter((r) => !testCaseKey(r)).map((r) => r.name!);
    if (failuresWithoutTestCase.length) {
      warnings.push(`${failuresWithoutTestCase.length} failure(s) have no test case link (Allure TMS link), so they cannot be re-run through Playwright MCP.`);
    }

    return {
      tests: results.length,
      passed: count('passed'),
      failed: count('failed'),
      broken: count('broken'),
      skipped: count('skipped'),
      release,
      environment,
      build: meta.build ?? prop('build') ?? executorBuild ?? '',
      failuresWithoutTestCase,
      warnings,
    };
  }

  /** Writes the release/environment overrides and an executor.json (which also marks the run as complete). */
  private writeRunInfo(dir: string, meta: UploadMeta, v: UploadValidation): void {
    if (meta.release || meta.environment || meta.build) {
      const envFile = path.join(dir, 'environment.properties');
      const lines = (fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split(/\r?\n/) : []).filter(
        (l) => !/^\s*(release|environment|build)\s*[=:]/i.test(l) || !meta[l.split(/[=:]/)[0].trim().toLowerCase() as keyof UploadMeta],
      );
      if (meta.release) lines.push(`RELEASE=${meta.release}`);
      if (meta.environment) lines.push(`ENVIRONMENT=${meta.environment}`);
      if (meta.build) lines.push(`BUILD=${meta.build}`);
      fs.writeFileSync(envFile, lines.filter((l) => l.trim()).join('\n') + '\n');
    }
    const executorFile = path.join(dir, 'executor.json');
    let executor: Record<string, unknown> = {};
    try {
      executor = JSON.parse(fs.readFileSync(executorFile, 'utf8'));
    } catch {
      // write a new one
    }
    fs.writeFileSync(
      executorFile,
      JSON.stringify({ name: 'Dashboard upload', type: 'upload', ...executor, ...(v.build ? { buildName: v.build } : {}) }, null, 2),
    );
  }
}
