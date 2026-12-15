import zlib from 'zlib';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment, AssessmentProgress } from '../../contracts/domain';
import { createApp } from '../src/app';
import { readZip } from '../src/uploads/zip';
import { testContext } from './helpers';

/** Builds a ZIP archive (stored or deflated entries); CRCs are not checked by the reader, so they are left 0. */
function makeZip(files: Record<string, string | Buffer>, deflate = true): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const result = (uuid: string, name: string, status: string, tms?: string, message?: string) =>
  JSON.stringify({
    uuid,
    historyId: `h-${uuid}`,
    name,
    fullName: `upload.spec.ts > ${name}`,
    status,
    statusDetails: message ? { message, trace: `Error: ${message}\n    at upload.spec.ts:10:5` } : {},
    start: 1_700_000_000_000,
    stop: 1_700_000_001_000,
    labels: [],
    links: tms ? [{ type: 'tms', name: tms, url: `https://tcm.example/${tms}` }] : [],
    attachments: [],
  });

const RESULTS = {
  'a1-result.json': result('a1', 'Login with valid credentials', 'passed', 'SHOP-T101'),
  'a2-result.json': result('a2', 'Single sign-on with Google', 'failed', 'SHOP-T110', 'expect(locator).toHaveText(expected) failed\nExpected: "Welcome"\nReceived: "Error"'),
  'a3-result.json': result('a3', 'Untracked check', 'failed', undefined, 'boom'),
  'environment.properties': 'RELEASE=9.9.0\nENVIRONMENT=staging\n',
};

async function waitForDone(app: ReturnType<typeof createApp>, executionId: string): Promise<AssessmentProgress> {
  for (let i = 0; i < 100; i++) {
    const res = await request(app).get(`/api/executions/${executionId}/progress`);
    if (res.status === 200 && res.body.state !== 'RUNNING') return res.body;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('assessment did not finish');
}

describe('readZip', () => {
  it('reads stored and deflated entries and rejects non-zip data', () => {
    for (const deflate of [true, false]) {
      const entries = readZip(makeZip({ 'dir/a.txt': 'hello', 'b.txt': 'world' }, deflate), 1024);
      expect(entries.map((e) => [e.name, e.data.toString()])).toEqual([['dir/a.txt', 'hello'], ['b.txt', 'world']]);
    }
    expect(() => readZip(Buffer.from('not a zip at all, definitely not'), 1024)).toThrow(/not a valid \.zip/);
    expect(() => readZip(makeZip({ 'big.txt': 'x'.repeat(2000) }), 1000)).toThrow(/unpacks to more than/);
  });
});

describe('Allure results upload', () => {
  it('uploads a folder, validates it, then assesses it through the pipeline with progress', async () => {
    const ctx = testContext();
    const app = createApp(ctx);
    const { body: created } = await request(app).post('/api/uploads').send({ build: 'nightly-42' }).expect(201);
    for (const [name, content] of Object.entries(RESULTS)) {
      await request(app)
        .put(`/api/uploads/${created.uploadId}/files/${name}`)
        // A JSON content type must still be stored as the raw file bytes (sent as a string: supertest would re-encode a Buffer).
        .set('content-type', name.endsWith('.json') ? 'application/json' : 'text/plain')
        .send(content)
        .expect(204);
    }
    const { body: done } = await request(app).post(`/api/uploads/${created.uploadId}/complete`).expect(202);
    expect(done.executionId).toMatch(/^upload-\d{8}-\d{6}-/);
    expect(done.validation).toMatchObject({
      tests: 3, passed: 1, failed: 2, broken: 0, skipped: 0, release: '9.9.0', environment: 'staging', build: 'nightly-42',
      failuresWithoutTestCase: ['Untracked check'],
    });
    expect(done.validation.warnings.join(' ')).toMatch(/1 failure\(s\) have no test case link/);

    const progress = await waitForDone(app, done.executionId);
    expect(progress.state).toBe('DONE');
    expect(Object.keys(progress.details)).toEqual(['RESULTS', 'TEST_CASES', 'DEFECTS', 'TRIAGE', 'DECISION']);
    expect(progress.details.RESULTS).toMatch(/3 test\(s\) read, 2 failed\. Release 9\.9\.0, staging/);

    const { body: a } = await request(app).get(`/api/assessments/${progress.assessmentId}`).expect(200) as { body: Assessment };
    expect(a.execution).toMatchObject({ executionId: done.executionId, release: '9.9.0', environment: 'staging', build: 'nightly-42' });
    expect(a.decision.decision).toBe(progress.decision);
    const linked = a.failures.find((f) => f.testCaseKey === 'SHOP-T110')!;
    expect(linked.testCase?.key).toBe('SHOP-T110');
    const untracked = a.failures.find((f) => f.testName === 'Untracked check')!;
    expect(untracked.validation.status).toBe('NOT_ELIGIBLE');
    // The uploaded run is listed with the other executions.
    const { body: executions } = await request(app).get('/api/executions').expect(200);
    expect(executions.find((e: { executionId: string }) => e.executionId === done.executionId)).toMatchObject({ assessed: true });
  });

  it('accepts a .zip of an allure-results folder', async () => {
    const app = createApp(testContext());
    const zip = makeZip(Object.fromEntries(Object.entries(RESULTS).map(([n, c]) => [`allure-results/${n}`, c])));
    const { body: created } = await request(app).post('/api/uploads').send({ release: '10.0.0' }).expect(201);
    await request(app).put(`/api/uploads/${created.uploadId}/files/results.zip`).set('content-type', 'application/zip').send(zip).expect(204);
    const { body } = await request(app).post(`/api/uploads/${created.uploadId}/complete`).expect(202);
    expect(body.validation).toMatchObject({ tests: 3, failed: 2, release: '10.0.0', environment: 'staging' });
    expect((await waitForDone(app, body.executionId)).state).toBe('DONE');
  });

  it('rejects uploads that are not Allure results, with a hint', async () => {
    const app = createApp(testContext());
    const upload = async (files: Record<string, Buffer>) => {
      const { body } = await request(app).post('/api/uploads').send({}).expect(201);
      for (const [n, c] of Object.entries(files)) await request(app).put(`/api/uploads/${body.uploadId}/files/${n}`).send(c).expect(204);
      return request(app).post(`/api/uploads/${body.uploadId}/complete`).expect(400);
    };
    const report = await upload({ 'report.zip': makeZip({ 'allure-report/index.html': '<html>', 'allure-report/app.js': '' }) });
    expect(report.body.error).toMatch(/No Allure results found/);
    expect(report.body.details[0]).toMatch(/generated Allure HTML report/);

    const broken = await upload({ 'x-result.json': Buffer.from('{not json') });
    expect(broken.body.error).toMatch(/None of the \*-result\.json files are valid/);

    const notZip = await upload({ 'results.zip': Buffer.from('plain text') });
    expect(notZip.body.error).toMatch(/Could not read results\.zip: not a valid \.zip file/);
  });

  describe('retry count for Playwright MCP', () => {
    // SHOP-T405 is approved for Playwright MCP re-execution (SHOP-T110 is not).
    const FILES = { ...RESULTS, 'a4-result.json': result('a4', 'Place order with saved card', 'failed', 'SHOP-T405', 'Payment declined: saved card token rejected') };
    const uploadAndAssess = async (app: ReturnType<typeof createApp>, complete: object | undefined) => {
      const { body: created } = await request(app).post('/api/uploads').send({}).expect(201);
      for (const [name, content] of Object.entries(FILES)) {
        await request(app).put(`/api/uploads/${created.uploadId}/files/${name}`).set('content-type', 'text/plain').send(content).expect(204);
      }
      const req = request(app).post(`/api/uploads/${created.uploadId}/complete`);
      const { body: done } = await (complete ? req.send(complete) : req).expect(202);
      const progress = await waitForDone(app, done.executionId);
      return (await request(app).get(`/api/assessments/${progress.assessmentId}`).expect(200)).body as Assessment;
    };
    const rerunAttempts = (a: Assessment) => a.failures.filter((f) => f.validation.attempts.length > 0).map((f) => f.validation.attempts.length);

    it('re-runs each eligible failure once by default', async () => {
      const a = await uploadAndAssess(createApp(testContext()), undefined);
      expect(rerunAttempts(a).length).toBeGreaterThan(0);
      expect(rerunAttempts(a).every((n) => n === 1)).toBe(true);
      expect(a.audit.mcpAttempts).toBe(1);
    });

    it('re-runs each eligible failure the chosen number of times, and keeps it when the run is assessed again', async () => {
      const ctx = testContext();
      const app = createApp(ctx);
      for (const n of [2, 3]) {
        const a = await uploadAndAssess(app, { mcpAttempts: n });
        expect(rerunAttempts(a).length).toBeGreaterThan(0);
        expect(rerunAttempts(a).every((x) => x === n)).toBe(true);
        expect(a.audit.mcpAttempts).toBe(n);
        const { body: again } = await request(app).post('/api/assessments').send({ executionId: a.execution.executionId }).expect(201);
        expect(again.id).not.toBe(a.id);
        expect(rerunAttempts(again).every((x: number) => x === n)).toBe(true);
      }
    });

    it('refuses a retry count other than 1, 2 or 3', async () => {
      const app = createApp(testContext());
      const { body: created } = await request(app).post('/api/uploads').send({}).expect(201);
      for (const [name, content] of Object.entries(FILES)) {
        await request(app).put(`/api/uploads/${created.uploadId}/files/${name}`).set('content-type', 'text/plain').send(content).expect(204);
      }
      for (const mcpAttempts of [0, 4, 1.5]) {
        const res = await request(app).post(`/api/uploads/${created.uploadId}/complete`).send({ mcpAttempts }).expect(400);
        expect(res.body.error).toMatch(/Retry count for Playwright MCP must be 1, 2 or 3|integer/);
      }
      // The upload is untouched and can still be completed.
      await request(app).post(`/api/uploads/${created.uploadId}/complete`).send({ mcpAttempts: 2 }).expect(202);
    });
  });

  it('refuses unsafe file names and unknown uploads', async () => {
    const app = createApp(testContext());
    const { body } = await request(app).post('/api/uploads').send({}).expect(201);
    await request(app).put(`/api/uploads/${body.uploadId}/files/..%2F..%2Fevil.json`).send(Buffer.from('{}')).expect(400);
    await request(app).put(`/api/uploads/${body.uploadId}/files/.hidden`).send(Buffer.from('{}')).expect(400);
    await request(app).post('/api/uploads/00000000-0000-0000-0000-000000000000/complete').expect(400);
  });
});
