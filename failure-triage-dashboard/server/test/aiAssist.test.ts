import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment, JiraIssue } from '../../contracts/domain';
import { AiAssist } from '../src/ai/aiAssist';
import { AI_MAX_CANDIDATES, AiBugMatcher } from '../src/ai/aiBugMatcher';
import { AiClient, aiConfigFromEnv, type AiClientConfig } from '../src/ai/aiClient';
import { HeuristicProvider } from '../src/ai/heuristicProvider';
import { createApp } from '../src/app';
import { bootstrap } from '../src/bootstrap';
import { Store } from '../src/store/store';
import { POLICY_PATH, testContext } from './helpers';

const KEY = 'test-key';

interface FakeOpenRouter {
  /** HTTP status for every call (e.g. 401 for a rejected key). */
  status?: number;
  down?: boolean;
  /** JSON object the model answers with (or raw text). */
  chat?: (user: string) => unknown;
}

function fakeOpenRouter(o: FakeOpenRouter, apiKey = KEY) {
  const calls: Array<{ path: string; body: any; auth: string | null }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1/, '');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body, auth: new Headers(init?.headers).get('authorization') });
    if (o.down) throw new Error('getaddrinfo ENOTFOUND openrouter.ai');
    if (o.status && o.status !== 200) return new Response(JSON.stringify({ error: { message: 'nope' } }), { status: o.status });
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/key') return json({ data: { label: 'test', is_free_tier: true } });
    if (path === '/chat/completions') {
      const answer = (o.chat ?? (() => ({})))(body.messages[1].content);
      return json({ choices: [{ message: { role: 'assistant', content: typeof answer === 'string' ? answer : JSON.stringify(answer) } }] });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  const cfg: AiClientConfig = { ...aiConfigFromEnv({}), apiKey, timeoutMs: 5000, fetchImpl: impl };
  return { cfg, calls };
}

const issue = (key: string, summary: string, components = ['Checkout']): JiraIssue => ({
  key, summary, description: '', issueType: 'Bug', resolutionDate: null, status: 'Open', statusCategory: 'To Do', severity: 'Major', priority: 'High',
  components, affectsVersions: [], fixVersions: [], linkedTestCases: [], labels: [], created: '2026-01-01', updated: '2026-01-02', url: `https://jira.test/browse/${key}`,
}) as JiraIssue;

const input = { testCaseKey: 'C56', testName: 'Shopper pays by card', component: 'Checkout', release: '1.0.0', errorMessage: 'Expected "Thanks" but got "Payment declined"', testCase: null };

describe('AI client (OpenRouter)', () => {
  it('defaults to the free NVIDIA Nemotron model on OpenRouter, key from AI_API_KEY', () => {
    expect(aiConfigFromEnv({ AI_API_KEY: 'k' })).toMatchObject({ baseUrl: 'https://openrouter.ai/api/v1', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', apiKey: 'k' });
    expect(aiConfigFromEnv({ OPENROUTER_API_KEY: 'k2', AI_MODEL: 'x/y:free' })).toMatchObject({ model: 'x/y:free', apiKey: 'k2' });
  });

  it('reports whether the key is set and accepted', async () => {
    expect(await new AiClient(fakeOpenRouter({}, '').cfg).health()).toMatchObject({ ready: false, message: expect.stringMatching(/^No API key: set AI_API_KEY/) });
    expect(await new AiClient(fakeOpenRouter({ status: 401 }).cfg).health()).toEqual({ ready: false, message: 'OpenRouter rejected the API key (401): check AI_API_KEY' });
    expect(await new AiClient(fakeOpenRouter({ down: true }).cfg).health()).toMatchObject({ ready: false });
    const ok = fakeOpenRouter({});
    expect(await new AiClient(ok.cfg).health()).toEqual({ ready: true, message: null });
    expect(ok.calls[0]).toMatchObject({ path: '/key', auth: `Bearer ${KEY}` });
  });

  it('reads JSON after a reasoning block and explains rate limits', async () => {
    const thinking = fakeOpenRouter({ chat: () => '<think>maybe {not this}</think>\n```json\n{"key": "SHOP-9", "confidence": 0.9}\n```' });
    expect(await new AiClient(thinking.cfg).chatJson('s', 'u')).toEqual({ key: 'SHOP-9', confidence: 0.9 });
    expect(thinking.calls[0].body).toMatchObject({ model: 'nvidia/nemotron-3-ultra-550b-a55b:free', temperature: 0 });
    await expect(new AiClient(fakeOpenRouter({ status: 429 }).cfg).chatJson('s', 'u')).rejects.toThrow(/OpenRouter rate limit reached/);
  });
});

describe('AI bug matching', () => {
  it('matches a bug worded differently when the model is sure', async () => {
    const { cfg, calls } = fakeOpenRouter({ chat: () => ({ key: 'SHOP-9', confidence: 0.86, reason: 'Both describe card payments being rejected at checkout' }) });
    const match = await new AiBugMatcher(new AiClient(cfg)).match(input, [issue('SHOP-8', 'Search shows no results'), issue('SHOP-9', 'Card payment refused on order confirmation')]);
    expect(match).toMatchObject({ method: 'AI_SEMANTIC', score: 0.86, issue: { key: 'SHOP-9' } });
    expect(match!.reasons).toEqual(['AI (nvidia/nemotron-3-ultra-550b-a55b:free) matched by meaning: Both describe card payments being rejected at checkout']);
    const sent = JSON.parse(calls[0].body.messages[1].content);
    expect(sent.candidateBugs.map((b: JiraIssue) => b.key)).toEqual(['SHOP-8', 'SHOP-9']);
  });

  it('finds nothing when the model is unsure, says none, or names an unknown key', async () => {
    for (const answer of [{ key: 'SHOP-9', confidence: 0.5 }, { key: null, confidence: 0.9 }, { key: 'SHOP-404', confidence: 0.99 }]) {
      const { cfg } = fakeOpenRouter({ chat: () => answer });
      expect(await new AiBugMatcher(new AiClient(cfg)).match(input, [issue('SHOP-9', 'x')])).toBeNull();
    }
  });

  it(`sends at most ${AI_MAX_CANDIDATES} bugs, preferring shared words and the component`, async () => {
    const { cfg, calls } = fakeOpenRouter({ chat: () => ({ key: null }) });
    const many = Array.from({ length: 40 }, (_, i) => issue(`OTHER-${i}`, `Unrelated report ${i}`, ['Search']));
    many.push(issue('SHOP-1', 'Card payment declined', ['Checkout']));
    await new AiBugMatcher(new AiClient(cfg)).match(input, many);
    const keys = JSON.parse(calls[0].body.messages[1].content).candidateBugs.map((b: JiraIssue) => b.key);
    expect(keys).toHaveLength(AI_MAX_CANDIDATES);
    expect(keys[0]).toBe('SHOP-1');
  });

  it('keeps the Enable AI switch in the database (off by default)', () => {
    const store = new Store(':memory:');
    expect(new AiAssist(store, fakeOpenRouter({}).cfg, false).enabled()).toBe(false);
    new AiAssist(store, fakeOpenRouter({}).cfg, false).setEnabled(true);
    expect(new AiAssist(store, fakeOpenRouter({}).cfg, false).enabled()).toBe(true);
  });
});

describe('AI in the assessment and the API', () => {
  async function newFailureAndOpenBug() {
    const plain = testContext();
    const a = await plain.service.assess('exec-2.14.0-rc.3');
    const f = a.failures.find((x) => x.category === 'NEW_NO_JIRA' && !x.closedDefect)!;
    const bug = (await plain.adapters.defects.searchIssues({ text: '', testCaseKey: null, components: [], openOnly: true }))[0];
    return { f, bug };
  }

  function aiContext(o: FakeOpenRouter, enabled = true, apiKey = KEY) {
    const aiAssist = new AiAssist(new Store(':memory:'), fakeOpenRouter(o, apiKey).cfg, enabled);
    return { ...bootstrap({ dbPath: ':memory:', policyPath: POLICY_PATH, env: {}, ai: new HeuristicProvider(), aiAssist }), aiAssist };
  }

  it('links a new failure to an open Jira bug the AI judges the same', async () => {
    const { f, bug } = await newFailureAndOpenBug();
    const ctx = aiContext({ chat: (user) => (user.includes(f.testName) && user.includes(bug.key) ? { key: bug.key, confidence: 0.9, reason: 'same problem' } : { key: null }) });
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const matched = a.failures.find((x) => x.id === f.id)!;
    expect(matched.category).toBe('KNOWN_OPEN_DEFECT');
    expect(matched.jira).toMatchObject({ method: 'AI_SEMANTIC', issue: { key: bug.key } });
  });

  it('leaves matching unchanged when the switch is off, there is no key, or the provider is down', async () => {
    const { f } = await newFailureAndOpenBug();
    const always = () => ({ key: 'SHOP-1', confidence: 1 });
    for (const ctx of [aiContext({ chat: always }, false), aiContext({ chat: always }, true, ''), aiContext({ down: true })]) {
      const a = await ctx.service.assess('exec-2.14.0-rc.3');
      expect(a.failures.find((x) => x.id === f.id)!.category).toBe('NEW_NO_JIRA');
      expect(a.failures.some((x) => x.jira?.method === 'AI_SEMANTIC')).toBe(false);
    }
  });

  it('turns the switch on and off through the API', async () => {
    const app = createApp({ ...aiContext({}, false), webDist: undefined });
    expect((await request(app).get('/api/ai').expect(200)).body).toEqual({
      enabled: false, ready: true, provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', message: null,
    });
    expect((await request(app).put('/api/ai').send({ enabled: true }).expect(200)).body.enabled).toBe(true);
    await request(app).put('/api/ai').send({ enabled: 'yes' }).expect(400);
  });

  it('"Validate using AI" saves an advisory review without changing the decision', async () => {
    const ctx = aiContext({
      chat: () => ({ verdict: 'AUTOMATION_SCRIPT', confidence: 0.8, issue: 'The locator for the Pay button changed.', nextSteps: ['Update the locator', 'Re-run the test'] }),
    });
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const unclear = (x: Assessment['failures'][number]) =>
      x.validation.status === 'DIFFERENT_FAILURE' || x.validation.status === 'INCONCLUSIVE' || x.finalAnalysis.classification === 'INCONCLUSIVE';
    const target = a.failures.find(unclear)!;
    const other = a.failures.find((x) => !unclear(x))!;
    const app = createApp({ ...ctx, webDist: undefined });
    const url = (id: string) => `/api/assessments/${a.id}/failures/${encodeURIComponent(id)}/ai-review`;

    await request(app).post(url(other.id)).expect(409);
    const res = await request(app).post(url(target.id)).expect(200);
    expect(res.body.review).toMatchObject({
      verdict: 'AUTOMATION_SCRIPT', issue: 'The locator for the Pay button changed.', nextSteps: ['Update the locator', 'Re-run the test'], model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    });
    const saved = ctx.store.getAssessment(a.id) as Assessment;
    expect(saved.failures.find((x) => x.id === target.id)!.aiReview?.verdict).toBe('AUTOMATION_SCRIPT');
    expect(saved.decision.decision).toBe(a.decision.decision);
    expect(saved.failures.find((x) => x.id === target.id)!.finalAnalysis.classification).toBe(target.finalAnalysis.classification);

    ctx.aiAssist.setEnabled(false);
    await request(app).post(url(target.id)).expect(409);
  });

  it('explains when the AI is not ready for "Validate using AI"', async () => {
    const ctx = aiContext({}, true, '');
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const target = a.failures.find((x) => x.validation.status === 'DIFFERENT_FAILURE' || x.finalAnalysis.classification === 'INCONCLUSIVE')!;
    const res = await request(createApp({ ...ctx, webDist: undefined })).post(`/api/assessments/${a.id}/failures/${encodeURIComponent(target.id)}/ai-review`).expect(503);
    expect(res.body.error).toMatch(/^No API key: set AI_API_KEY/);
  });
});
