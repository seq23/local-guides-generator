// Pins for chatOnce, the dispatch-only citation probe's per-model call, on the
// plan's model names and a stubbed fetch. An empty answer is never an answer
// (16 Oct 2026, WPP-llm #42/#43: a swallowed body timeout and a reasoning trace
// eating max_tokens both looked like empty answers), and every $0 guarantee holds.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resetFreeReader } from 'search-loop/free-reader';
import {
  loadRouting, policyErrors, withPlan, freeModelIds, readPanelSync, chatFree, chatOnce, checkPlan, keyRefused, receipt, PING,
  PolicyError, PaidCallRefused, CostViolation, PaidCostError, PLAN_KIND,
} from '../../scripts/lib/free_llm_router.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FREE = 'test/free-model:free';
const FREE2 = 'test/second-model:free';
const plan = {
  version: 1, cooldownMinutes: 1, geminiKeyPool: ['ZP_TEST_GEMINI_KEY'],
  models: { gemini_free: ['gemini-test'], openrouter_free: [FREE, FREE2], workers_ai: '@cf/test' },
  lanes: { gemini_free: { pay: 'free' }, openrouter_free: { pay: 'free' }, claude_api: { pay: 'capped' } },
  kinds: { 4: { name: 'public_bulk', order: [{ lane: 'gemini_free' }, { lane: 'openrouter_free' }, { lane: 'claude_api' }] } },
};
const base = loadRouting(ROOT);
const cfg = withPlan(loadRouting(ROOT), plan);
const ids = freeModelIds(cfg);
const msg = [{ role: 'user', content: 'x' }];
const env = { OPENROUTER_API_KEY: 'k' };
const quiet = () => {};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// ---------------------------------------------------- the probes' panel (chatOnce)
test('the probe panel is the plan\'s $0 OpenRouter list, and the receipt names the plan, not a list', () => {
  assert.deepEqual(ids, [FREE, FREE2]);
  const rc = receipt(cfg);
  assert.equal('free_models' in rc, false); assert.match(rc.models, /chains\.json/);
});

test('an unreadable plan gives the probes no panel (PolicyError), never a default list', () => {
  assert.throws(() => readPanelSync({ planUrl: 'http://127.0.0.1:9/chains.json', timeoutMs: 15000 }), (e) => e instanceof PolicyError && /MODEL_PLAN_UNREADABLE/.test(e.message));
});

const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });
const answer = (content, finish_reason = 'stop', cost = 0) => res(200, { choices: [{ message: { content }, finish_reason }], usage: { cost } });
const bodyHangs = (init) => ({ ok: true, status: 200, headers: { get: () => null }, json: () => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })))) });
function stubBodies(handler) {
  const bodies = [];
  globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); bodies.push(body); return handler(body, init, bodies.length); };
  return bodies;
}
const once = (o = {}) => chatOnce(cfg, { model: ids[0], messages: msg, key: 'sk-test', ...o });

test('pure: a per-model 403/404 is not a credential refusal; 401, 402 and key-shaped messages are', () => {
  const HARNESS = 'This model is only available on agentic harnesses';
  assert.equal(keyRefused(403, HARNESS), false);
  assert.equal(keyRefused(404, 'No endpoints found for this model'), false);
  assert.equal(keyRefused(403, 'model disabled by provider'), false);
  assert.equal(keyRefused(401, 'whatever'), true);
  assert.equal(keyRefused(402, 'Insufficient credits'), true);
  for (const m of ['API key is disabled', 'Invalid API key', 'Key limit exceeded', 'Unauthorized', 'User not found.']) assert.equal(keyRefused(403, m), true, m);
});

test('chatOnce: a per-model 403 is that model\'s refusal; a 401 is the credential', async () => {
  stubBodies(() => res(403, { error: { message: 'This model is only available on agentic harnesses' } }));
  assert.equal((await once()).credential_refused, false);
  stubBodies(() => res(401, { error: { message: 'No auth credentials found' } }));
  assert.equal((await once()).credential_refused, true);
});

test('chatOnce: a name off the plan, :online or a plugin is refused before a request; no key sends nothing', async () => {
  const bodies = stubBodies(() => { throw new Error('no request may be sent'); });
  await assert.rejects(once({ model: 'thinkingmachines/inkling:free' }), PaidCallRefused);
  await assert.rejects(once({ model: 'openai/gpt-4o-mini' }), PaidCallRefused);
  await assert.rejects(once({ model: `${ids[0]}:online` }), PaidCallRefused);
  await assert.rejects(once({ plugins: [{ id: 'web' }] }), PaidCallRefused);
  const nokey = await once({ key: '' });
  assert.equal(nokey.ok, false); assert.equal(nokey.credential_refused, true);
  assert.equal(bodies.length, 0);
});

test('chatOnce: a non-zero reported cost throws CostViolation', async () => {
  stubBodies(() => answer('x', 'stop', 0.0001));
  await assert.rejects(once(), CostViolation);
});

test('chatOnce: a body read that times out after headers is an error with elapsed ms, never an empty answer', async () => {
  stubBodies((b, init) => bodyHangs(init));
  const r = await once({ timeoutMs: 50 });
  assert.equal(r.ok, false); assert.match(r.error, /^timeout after \d+ ms reading the response body/);
});

test('chatOnce: a 2xx with an unreadable body is an error, not an empty answer', async () => {
  stubBodies(() => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } }));
  const r = await once();
  assert.equal(r.ok, false); assert.match(r.error, /^unreadable response body after \d+ ms/);
});

test('chatOnce: 200 with no choices is no_choices', async () => {
  stubBodies(() => res(200, { usage: { cost: 0 } }));
  const r = await once();
  assert.equal(r.ok, false); assert.equal(r.error, 'no_choices');
});

test('chatOnce: reasoning is asked low; an empty length-cut answer is retried once with reasoning off on the same model', async () => {
  const bodies = stubBodies((b, init, k) => (k === 1 ? answer('', 'length') : answer('ok')));
  const r = await once();
  assert.equal(r.content, 'ok'); assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning?.effort, 'low'); assert.deepEqual(bodies[1].reasoning, { enabled: false }); assert.equal(bodies[1].model, ids[0]);
  const plain = stubBodies(() => answer('  ', 'stop'));
  assert.equal((await once()).content.trim(), ''); assert.equal(plain.length, 1, 'an empty answer without length is not retried');
});

test('chatOnce: the reasoning retry keeps the $0 guarantees (plan model, no plugins, a cost throws)', async () => {
  const bodies = stubBodies((b, init, k) => (k === 1 ? answer('', 'length') : answer('ok', 'stop', 0.001)));
  await assert.rejects(once(), CostViolation);
  assert.ok(bodies.every((b) => ids.includes(b.model) && !b.plugins));
});

