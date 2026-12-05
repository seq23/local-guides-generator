// Pins for scripts/lib/free_llm_router.mjs, the shared-reader path, on a stub model
// plan and a stubbed fetch (no network, no key). chatFree is a thin call to
// search-loop/free-reader (the model plan's kind 4): these run the REAL reader and
// prove every outage ends in a named stop and every cost or off-plan model throws.
// (The 16 Oct 2026 per-model 403 fall-through now lives in the shared reader.)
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


// ---------------------------------------------------------------- the shared reader
const reply = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const viaReader = async (o) => { resetFreeReader(); return chatFree(cfg, { messages: msg, plan, env, read: (a) => import('search-loop/free-reader').then((m) => m.freeRead({ ...a, log: quiet })), ...o }); };

test('the routing config carries no model list, and the router refuses one', () => {
  assert.equal('models' in base, false, 'config/llm_routing.json still lists models');
  assert.deepEqual(policyErrors(base), []);
  assert.match(policyErrors({ ...base, models: [{ id: 'openai/gpt-4o-mini' }] }).join(), /model plan .* is the only model list/);
  assert.equal(PLAN_KIND, 4);
});

test('a non-$0 policy or a model list is refused before any call', async () => {
  for (const bad of [{ ...base, policy: { ...base.policy, max_cost_usd: 0.01 } }, { ...base, policy: { ...base.policy, paid_fallback: true } }, { ...base, policy: { ...base.policy, web_plugin_allowed: true } }, { ...base, models: [{ id: FREE }] }]) {
    let fetched = false;
    await assert.rejects(chatFree(bad, { messages: msg, plan, env, fetchImpl: async () => { fetched = true; return reply(200, {}); } }), PolicyError);
    assert.equal(fetched, false);
  }
});

test('every free lane down is NAMED STOP NO_FREE_MODEL, and only the plan\'s $0 lane is called', async () => {
  const calls = [];
  const r = await viaReader({ fetchImpl: async (url) => { calls.push(String(url)); return reply(503, { error: { message: 'down' } }); } });
  assert.equal(r.ok, false); assert.equal(r.stop, 'NO_FREE_MODEL', JSON.stringify(r));
  assert.ok(calls.length > 0 && calls.every((u) => u.includes('openrouter.ai')), calls.join(', '));
});

test('no key is FREE_MODEL_KEY_MISSING with no network call', async () => {
  let fetched = false;
  const r = await viaReader({ env: {}, fetchImpl: async () => { fetched = true; return reply(200, {}); } });
  assert.equal(r.stop, 'FREE_MODEL_KEY_MISSING', JSON.stringify(r)); assert.equal(fetched, false);
});

test('an unreadable model plan is MODEL_PLAN_UNREADABLE, nothing generated', async () => {
  resetFreeReader({ plan: true });
  const r = await chatFree(cfg, { messages: msg, env, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(r.ok, false); assert.equal(r.stop, 'MODEL_PLAN_UNREADABLE', JSON.stringify(r));
});

test('a reported cost throws PaidCostError', async () => {
  await assert.rejects(viaReader({ fetchImpl: async () => reply(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0.0003 } }) }), PaidCostError);
});

test('an answer from a model off the plan throws PaidCostError', async () => {
  await assert.rejects(viaReader({ fetchImpl: async () => reply(200, { model: 'openai/gpt-4o-mini', choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) }), PaidCostError);
});

test('a $0 answer from the plan comes back with its lane and model', async () => {
  const r = await viaReader({ fetchImpl: async () => reply(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) });
  assert.equal(r.ok, true); assert.equal(r.lane, 'openrouter_free'); assert.equal(r.model, FREE); assert.equal(r.content, 'hi');
});

test('a pricing check that cannot be read is FAIL, never free', async () => {
  assert.equal((await checkPlan({ check: async () => { throw new Error('offline'); } })).state, 'FAIL');
  assert.equal((await checkPlan({ check: async () => ({ ok: false, problems: ['test/free-model:free: OpenRouter lists pricing.prompt=0.1, not $0'] }) })).state, 'FAIL');
  assert.equal((await checkPlan({ check: async () => undefined })).state, 'FAIL');
});

test('--ping asks a marked TEST prompt with a realistic budget (max_tokens 5 is always empty on a reasoning model)', () => {
  assert.ok(PING.max_tokens >= 100, `--ping max_tokens is ${PING.max_tokens}`);
  assert.match(PING.messages[0].content, /^TEST /);
});

test('CLI offline: --ping is a NAMED STOP line and exit 0 (the lane keeps running), --check exits 1; no model is called', () => {
  const offline = 'data:text/javascript,globalThis.fetch=async()=>{throw new Error("offline")}';
  const run = (flag) => spawnSync(process.execPath, ['--import', offline, 'scripts/lib/free_llm_router.mjs', flag], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, OPENROUTER_API_KEY: 'k' } });
  const ping = run('--ping');
  assert.equal(ping.status, 0, ping.stderr); assert.match(ping.stdout, /^NAMED STOP FREE_MODEL_CHECK: .*no model was called$/m);
  assert.doesNotMatch(ping.stdout, /FREE MODEL ANSWERED/);
  const check = run('--check');
  assert.equal(check.status, 1); assert.match(check.stderr, /::error::NAMED STOP FREE_MODEL_CHECK/);
});


test('chatFree hands the caller\'s budgets to the reader (one request: timeoutMs; the whole read: totalBudgetMs)', async () => {
  let seen;
  await chatFree(cfg, { messages: msg, timeoutMs: 180000, totalBudgetMs: 540000, read: async (a) => { seen = a; return { ok: true, text: 'x', lane: 'openrouter_free', model: FREE, kind: '4', attempts: [] }; } });
  assert.equal(seen.kind, 4); assert.equal(seen.timeoutMs, 180000); assert.equal(seen.callMs, 540000);
});
