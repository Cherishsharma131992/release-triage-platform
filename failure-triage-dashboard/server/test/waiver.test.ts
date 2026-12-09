import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testContext } from './helpers';

const app = () => createApp({ ...testContext(), webDist: undefined });
const future = new Date(Date.now() + 30 * 864e5).toISOString();
const waiver = { jiraKey: 'SCRUM-8', release: '1.0.0', approvedBy: 'cherish', approverRole: 'VP', justification: 'Fix ships in 1.0.1; VAT impact accepted', expiresAt: future };

describe('waivers', () => {
  it('records a valid waiver', async () => {
    const res = await request(app()).post('/api/waivers').send(waiver).expect(201);
    expect(res.body).toMatchObject({ jiraKey: 'SCRUM-8', approvedBy: 'cherish' });
  });

  it('explains a too-short justification instead of a bare "Validation failed"', async () => {
    const res = await request(app()).post('/api/waivers').send({ ...waiver, justification: '11' }).expect(400);
    expect(res.body.error).toMatch(/^Justification must be at least 10 characters/);
    expect(res.body.details).toHaveLength(1);
  });

  it('lists every problem when several fields are wrong', async () => {
    const res = await request(app()).post('/api/waivers').send({ ...waiver, approvedBy: ' ', justification: 'short', expiresAt: '2020-01-01T00:00:00Z' }).expect(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toEqual([
      'Approved by is required',
      expect.stringMatching(/^Justification must be at least 10 characters/),
      'Expiry date must be in the future',
    ]);
  });
});
