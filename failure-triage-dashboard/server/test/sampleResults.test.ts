import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testContext } from './helpers';

const SAMPLES = path.join(__dirname, '..', '..', '..', 'applications', 'demo-shop', 'sample-allure-results');

// The sample uploads in applications/demo-shop/sample-allure-results must stay valid Allure results.
describe.each([
  { zip: 'go.zip', build: 'sample-go', tests: 10, failed: 0 },
  { zip: 'no-go.zip', build: 'sample-no-go', tests: 10, failed: 2 },
  { zip: 'hold.zip', build: 'sample-hold', tests: 10, failed: 1 },
  { zip: 'selected.zip', build: 'sample-selected', tests: 5, failed: 5 },
])('sample $zip', ({ zip, build, tests, failed }) => {
  it('is accepted by the upload', async () => {
    const app = createApp({ ...testContext(), webDist: undefined });
    const { body: created } = await request(app).post('/api/uploads').send({}).expect(201);
    await request(app)
      .put(`/api/uploads/${created.uploadId}/files/${zip}`)
      .set('content-type', 'application/zip')
      .send(fs.readFileSync(path.join(SAMPLES, zip)))
      .expect(204);
    const { body } = await request(app).post(`/api/uploads/${created.uploadId}/complete`).expect(202);
    expect(body.validation).toMatchObject({ tests, failed, build, release: '1.0.0', environment: 'local-demo' });
  });
});
