import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment, JiraIssue } from '../../contracts/domain';
import { AiAssist } from '../src/ai/aiAssist';
import { AiBugMatcher } from '../src/ai/aiBugMatcher';
import { HeuristicProvider } from '../src/ai/heuristicProvider';
import { LocalAi, type LocalAiConfig } from '../src/ai/localAi';
import { createApp } from '../src/app';
import { bootstrap } from '../src/bootstrap';
import { Store } from '../src/store/store';
import { POLICY_PATH, testContext } from './helpers';

interface FakeOllama {
  models?: string[];
  down?: boolean;
  /** Vector for a text sent to /api/embed. */
  embed?: (text: string) => number[];
  /** JSON object the chat model answers with. */
  chat?: (user: string) => unknown;
}

function fakeOllama(o: FakeOllama) {
  const calls: Array<{ path: string; body: any }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    if (o.down) throw new Error('connect ECONNREFUSED');
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/api/tags') return json({ models: (o.models ?? ['qwen2.5:7b', 'nomic-embed-text:latest']).map((name) => ({ name })) });
    if (path === '/api/embed') return json({ embeddings: (body.input as string[]).map((t) => (o.embed ?? (() => [0, 1]))(t)) });
    if (path === '/api/chat') return json({ message: { role: 'assistant', content: JSON.stringify((o.chat ?? (() => ({})))(body.messages[1].content)) } });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  const cfg: LocalAiConfig = { baseUrl: 'http://ollama.test', chatModel: 'qwen2.5:7b', embedModel: 'nomic-embed-text', timeoutMs: 5000, fetchImpl: impl };
  return { cfg, calls };
}

const issue = (key: string, summary: string, statusCategory: JiraIssue['statusCategory'] = 'To Do'): JiraIssue => ({
  key, summary, description: '', issueType: 'Bug', resolutionDate: null, status: statusCategory === 'Done' ? 'Done' : 'Open', statusCategory, severity: 'Major', priority: 'High',
  components: ['Checkout'], affectsVersions: [], fixVersions: [], linkedTestCases: [], labels: [], created: '2026-01-01', updated: '2026-01-02', url: `https://jira.test/browse/${key}`,
}) as JiraIssue;

const input = { testCaseKey: 'C56', testName: 'Shopper pays by card', component: 'Checkout', release: '1.0.0', errorMessage: 'Expected "Thanks" but got "Payment declined"', testCase: null };

describe('local AI (Ollama)', () => {
  it('reports whether Ollama runs and the models are pulled', async () => {
    expect(await new LocalAi(fakeOllama({ down: true }).cfg).health()).toMatchObject({ ready: false, message: expect.stringMatching(/Ollama is not running/) });
    expect(await new LocalAi(fakeOllama({ models: ['qwen2.5:7b'] }).cfg).health()).toEqual({ ready: false, message: 'Model(s) not installed: ollama pull nomic-embed-text' });
    expect(await new LocalAi(fakeOllama({}).cfg).health()).toEqual({ ready: true, message: null });
  });

  it('matches a bug worded differently when the chat model confirms it', async () => {
    const { cfg, calls } = fakeOllama({
      embed: (t) => (/pays by card|card payment/i.test(t) ? [1, 0.1] : [0, 1]),
      chat: () => ({ key: 'SHOP-9', confidence: 0.86, reason: 'Both describe card payments being rejected at checkout' }),
    });
    const match = await new AiBugMatcher(new LocalAi(cfg)).match(input, [issue('SHOP-8', 'Search shows no results'), issue('SHOP-9', 'Card payment refused on order confirmation')]);
    expect(match).toMatchObject({ method: 'AI_SEMANTIC', score: 0.86, issue: { key: 'SHOP-9' } });
    expect(match!.reasons[0]).toBe('Local AI (qwen2.5:7b) matched by meaning: Both describe card payments being rejected at checkout');
    // Only the short-listed bug is sent to the chat model.
    const chat = JSON.parse(calls.find((c) => c.path === '/api/chat')!.body.messages[1].content);
    expect(chat.candidateBugs.map((b: JiraIssue) => b.key)).toEqual(['SHOP-9']);
  });

  it('finds nothing when no bug is close in meaning, or the model is unsure', async () => {
    const query = fakeOllama({ embed: (t) => (t.startsWith('search_query') ? [1, 0] : [0, 1]) });
    expect(await new AiBugMatcher(new LocalAi(query.cfg)).match(input, [issue('SHOP-9', 'x')])).toBeNull();
    expect(query.calls.some((c) => c.path === '/api/chat')).toBe(false);

    const unsure = fakeOllama({ embed: () => [1, 0], chat: () => ({ key: 'SHOP-9', confidence: 0.5 }) });
    expect(await new AiBugMatcher(new LocalAi(unsure.cfg)).match(input, [issue('SHOP-9', 'x')])).toBeNull();
    const invented = fakeOllama({ embed: () => [1, 0], chat: () => ({ key: 'SHOP-404', confidence: 0.99 }) });
    expect(await new AiBugMatcher(new LocalAi(invented.cfg)).match(input, [issue('SHOP-9', 'x')])).toBeNull();
  });

  it('keeps the Enable AI switch in the database (off by default)', () => {
    const store = new Store(':memory:');
    const assist = new AiAssist(store, fakeOllama({}).cfg, false);
    expect(assist.enabled()).toBe(false);
    assist.setEnabled(true);
    expect(new AiAssist(store, fakeOllama({}).cfg, false).enabled()).toBe(true);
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

  function aiContext(o: FakeOllama, enabled = true) {
    const store = new Store(':memory:');
    const aiAssist = new AiAssist(store, fakeOllama(o).cfg, enabled);
    const ctx = bootstrap({ dbPath: ':memory:', policyPath: POLICY_PATH, env: {}, ai: new HeuristicProvider(), aiAssist });
    // The switch reads its own store; use the context's store for everything else.
    return { ...ctx, aiAssist };
  }

  it('links a new failure to an open Jira bug the AI judges the same', async () => {
    const { f, bug } = await newFailureAndOpenBug();
    const ctx = aiContext({
      embed: (t) => (t.includes(f.testName) || t.includes(bug.summary) ? [1, 0] : [0, 1]),
      chat: (user) => (user.includes(f.testName) ? { key: bug.key, confidence: 0.9, reason: 'same problem' } : { key: null, confidence: 0 }),
    });
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const matched = a.failures.find((x) => x.id === f.id)!;
    expect(matched.category).toBe('KNOWN_OPEN_DEFECT');
    expect(matched.jira).toMatchObject({ method: 'AI_SEMANTIC', issue: { key: bug.key } });
  });

  it('leaves matching unchanged when the switch is off or Ollama is down', async () => {
    const { f } = await newFailureAndOpenBug();
    for (const ctx of [aiContext({ embed: () => [1, 0], chat: () => ({ key: 'x', confidence: 1 }) }, false), aiContext({ down: true })]) {
      const a = await ctx.service.assess('exec-2.14.0-rc.3');
      expect(a.failures.find((x) => x.id === f.id)!.category).toBe('NEW_NO_JIRA');
      expect(a.failures.some((x) => x.jira?.method === 'AI_SEMANTIC')).toBe(false);
    }
  });

  it('turns the switch on and off through the API', async () => {
    const ctx = aiContext({}, false);
    const app = createApp({ ...ctx, webDist: undefined });
    expect((await request(app).get('/api/ai').expect(200)).body).toMatchObject({ enabled: false, ready: true, chatModel: 'qwen2.5:7b', embedModel: 'nomic-embed-text' });
    expect((await request(app).put('/api/ai').send({ enabled: true }).expect(200)).body.enabled).toBe(true);
    await request(app).put('/api/ai').send({ enabled: 'yes' }).expect(400);
  });

  it('"Validate using AI" saves an advisory review without changing the decision', async () => {
    const ctx = aiContext({
      chat: () => ({ verdict: 'AUTOMATION_SCRIPT', confidence: 0.8, issue: 'The locator for the Pay button changed.', nextSteps: ['Update the locator', 'Re-run the test'] }),
    });
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const target = a.failures.find((x) => x.validation.status === 'DIFFERENT_FAILURE' || x.validation.status === 'INCONCLUSIVE' || x.finalAnalysis.classification === 'INCONCLUSIVE')!;
    const other = a.failures.find((x) => !(x.validation.status === 'DIFFERENT_FAILURE' || x.validation.status === 'INCONCLUSIVE' || x.finalAnalysis.classification === 'INCONCLUSIVE'))!;
    expect(target).toBeDefined();
    const app = createApp({ ...ctx, webDist: undefined });
    const url = (id: string) => `/api/assessments/${a.id}/failures/${encodeURIComponent(id)}/ai-review`;

    await request(app).post(url(other.id)).expect(409);
    const res = await request(app).post(url(target.id)).expect(200);
    expect(res.body.review).toMatchObject({ verdict: 'AUTOMATION_SCRIPT', issue: 'The locator for the Pay button changed.', nextSteps: ['Update the locator', 'Re-run the test'], model: 'qwen2.5:7b' });
    const saved = ctx.store.getAssessment(a.id) as Assessment;
    expect(saved.failures.find((x) => x.id === target.id)!.aiReview?.verdict).toBe('AUTOMATION_SCRIPT');
    expect(saved.decision.decision).toBe(a.decision.decision);
    expect(saved.failures.find((x) => x.id === target.id)!.finalAnalysis.classification).toBe(target.finalAnalysis.classification);

    ctx.aiAssist.setEnabled(false);
    await request(app).post(url(target.id)).expect(409);
  });

  it('explains when Ollama is not ready for "Validate using AI"', async () => {
    const ctx = aiContext({ down: true });
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const target = a.failures.find((x) => x.validation.status === 'DIFFERENT_FAILURE' || x.finalAnalysis.classification === 'INCONCLUSIVE')!;
    const res = await request(createApp({ ...ctx, webDist: undefined })).post(`/api/assessments/${a.id}/failures/${encodeURIComponent(target.id)}/ai-review`).expect(503);
    expect(res.body.error).toMatch(/Ollama is not running/);
  });
});
