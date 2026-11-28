// Preview test keys (28 Nov 2026). A Pages preview renders Cloudflare's always-pass TEST
// site key and binds the TEST secret so a form change can be proven with a marked TEST
// submission; every live host keeps the real key, and a TEST secret on a live host fails
// closed. Pins both halves: assets/lead-guard.js (browser) and lib/lead_guard.mjs (server).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadRequestAssistance, makeKV } from './load_endpoint.mjs';
import { guardLead, PREVIEW_HOST } from '../../lib/lead_guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ASSET = fs.readFileSync(path.join(ROOT, 'assets/lead-guard.js'), 'utf8');
const LIVE_KEY = '0x4AAAAAAFx6PYhiV4u_BR22';
const TEST_KEY = '1x00000000000000000000AA';
const TEST_SECRET = '1x0000000000000000000000000000000AA';
const REAL_SECRET = 'real-secret-fixture';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'; // what Cloudflare's test site keys hand the browser

const PREVIEW = '8e6d8432.local-guides-generator-dentistry.pages.dev';
const HOSTS = [
  ['dentistryguides.com', LIVE_KEY],
  ['www.dentistryguides.com', LIVE_KEY],
  ['theaccidentguides.com', LIVE_KEY],
  ['local-guides-generator-dentistry.pages.dev', LIVE_KEY], // bare project alias = production
  [PREVIEW, TEST_KEY],
  ['fix-preview-turnstile-test-keys.local-guides-generator-dentistry.pages.dev', TEST_KEY],
  ['a.b.local-guides-generator-dentistry.pages.dev', LIVE_KEY],
  ['x.pages.dev.dentistryguides.com', LIVE_KEY]
];

/** Run the real browser asset on `host`, make one guarded POST, return the site key it rendered. */
async function renderedKey(host) {
  const rendered = [];
  const doc = {
    readyState: 'complete',
    body: { contains: () => true, appendChild() {} },
    head: { appendChild() {} },
    querySelector: () => null,
    createElement: () => ({ style: {}, setAttribute() {} }),
    addEventListener() {}
  };
  const window = {
    location: { hostname: host, href: `https://${host}/request-assistance/`, origin: `https://${host}` },
    fetch: async () => new Response('{}'),
    turnstile: {
      render(_box, opts) { rendered.push(opts.sitekey); this.cb = opts.callback; return 'w1'; },
      reset() {},
      execute() { this.cb(DUMMY_TOKEN); }
    }
  };
  const ctx = { window, document: doc, URL, Headers, Promise, setTimeout, clearTimeout, Object, String };
  vm.runInNewContext(ASSET, ctx);
  await window.fetch('/api/request-assistance', { method: 'POST', body: '{}' });
  assert.equal(rendered.length, 1, `one widget rendered on ${host}`);
  return rendered[0];
}

test('browser: live hosts render the real site key, only a preview deployment gets the test key', async () => {
  for (const [host, want] of HOSTS) assert.equal(await renderedKey(host), want, host);
});

test('browser and server agree on what a preview host is', () => {
  const m = ASSET.match(/var PREVIEW_HOST = (\/.+\/i);/);
  assert.ok(m, 'assets/lead-guard.js declares PREVIEW_HOST');
  const browser = vm.runInNewContext(m[1]);
  for (const [host] of HOSTS) assert.equal(browser.test(host), PREVIEW_HOST.test(host), host);
});

// Cloudflare's siteverify as documented: the 1x test secret passes any token; a real secret
// rejects the dummy token the test site key hands out; `down` makes it unreachable.
function cloudflare({ down = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    const u = String(url);
    const host = new URL(u).hostname;
    if (host === 'challenges.cloudflare.com') {
      if (down) throw new Error('siteverify unreachable');
      const f = new URLSearchParams(String(init.body || ''));
      const ok = f.get('secret') === TEST_SECRET || (f.get('secret') === REAL_SECRET && f.get('response') === 'real-pass');
      return new Response(JSON.stringify(ok ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] }));
    }
    if (host === 'api.airtable.com') { calls.airtable = JSON.parse(init.body).records[0].fields; return new Response(JSON.stringify({ records: [{ id: 'recTEST' }] })); }
    if (host === 'api.resend.com') return new Response(JSON.stringify({ id: 'em1' }));
    throw new Error(`unexpected fetch ${u}`);
  };
  return { calls, fetchImpl };
}

async function post({ host, secret, email = 'test-token-cuts+TEST@example.com', token = DUMMY_TOKEN, down = false }) {
  const mod = await loadRequestAssistance('ra-preview-');
  const cf = cloudflare({ down });
  const real = globalThis.fetch;
  globalThis.fetch = cf.fetchImpl;
  try {
    const req = new Request(`https://${host}/api/request-assistance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'x-turnstile-token': token },
      body: JSON.stringify({ provider_type: 'Dentist (Cosmetic, Implant, or General Care)', email, consent: 'yes' })
    });
    const env = { AIRTABLE_BASE_ID: 'app', AIRTABLE_TABLE_NAME: 'Lead Requests', AIRTABLE_API_TOKEN: 't', LOCAL_GUIDES_TURNSTILE_SECRET_KEY: secret, LEAD_LIMITS: makeKV() };
    const res = await mod.onRequestPost({ request: req, env });
    return { status: res.status, body: await res.json(), calls: cf.calls, row: cf.calls.airtable };
  } finally {
    globalThis.fetch = real;
  }
}
const hostOf = (u) => new URL(u).hostname;
const verified = (calls) => calls.some((u) => hostOf(u) === 'challenges.cloudflare.com');
const stored = (calls) => calls.some((u) => ['api.airtable.com', 'api.resend.com'].includes(hostOf(u)));

test('server: a test secret on a live host is refused 503 before siteverify, nothing stored', async () => {
  for (const host of ['dentistryguides.com', 'www.dentistryguides.com', 'local-guides-generator-dentistry.pages.dev']) {
    const r = await post({ host, secret: TEST_SECRET });
    assert.equal(r.status, 503, host);
    assert.equal(r.body.error, 'bot_check_unavailable', host);
    assert.ok(!verified(r.calls) && !stored(r.calls), `${host}: no siteverify, no storage`);
  }
});

test('server: production with the real secret rejects the test-key dummy token 403', async () => {
  const r = await post({ host: 'dentistryguides.com', secret: REAL_SECRET });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'bot_check');
  assert.ok(verified(r.calls) && !stored(r.calls));
});

test('server: on a preview the test secret takes only TEST-marked leads and marks the row NOT A LEAD', async () => {
  const unmarked = await post({ host: PREVIEW, secret: TEST_SECRET, email: 'someone@example.com' });
  assert.equal(unmarked.status, 403);
  assert.equal(unmarked.body.error, 'preview_test_only');
  assert.ok(!stored(unmarked.calls), 'an unmarked lead is never stored');
  const tagElsewhere = await post({ host: PREVIEW, secret: TEST_SECRET, email: 'someone@test.example.com' });
  assert.equal(tagElsewhere.status, 403, '+test must be in the local part, not the domain');

  const ok = await post({ host: PREVIEW, secret: TEST_SECRET });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ok: true, storage: 'airtable' });
  assert.match(ok.row.Notes, /^NOT A LEAD: TEST submission on a Pages preview/);
  assert.equal(ok.row.source_domain, PREVIEW);
});

test('server: a live lead carries no TEST note', async () => {
  const r = await post({ host: 'dentistryguides.com', secret: REAL_SECRET, token: 'real-pass', email: 'family@example.com' });
  assert.equal(r.status, 200);
  assert.equal(r.row.Notes, undefined);
});

test('server: the test secret never opens the senior pipeline, even on a preview', async () => {
  const req = new Request(`https://${PREVIEW}/api/senior-lead`, { method: 'POST', headers: { 'x-turnstile-token': DUMMY_TOKEN } });
  const cf = cloudflare();
  const g = await guardLead({ request: req, env: { LOCAL_GUIDES_TURNSTILE_SECRET_KEY: TEST_SECRET }, body: { email: 'x+TEST@example.com' }, scope: 'senior-lead', fetchImpl: cf.fetchImpl });
  assert.equal(g.ok, false);
  assert.equal(g.status, 503);
  assert.ok(!verified(cf.calls));
});

test('server: siteverify unreachable is 503 "please try again", never stored or sent', async () => {
  for (const [host, secret] of [['dentistryguides.com', REAL_SECRET], [PREVIEW, TEST_SECRET]]) {
    const r = await post({ host, secret, down: true });
    assert.equal(r.status, 503, host);
    assert.equal(r.body.ok, false);
    assert.equal(r.body.error, 'bot_check_unavailable');
    assert.ok(!stored(r.calls), `${host}: nothing stored`);
  }
});
