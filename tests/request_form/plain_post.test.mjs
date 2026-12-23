// The ordinary browser post to /api/request-assistance (lib/plain_form.mjs): the way a
// request still reaches us when the page's submit script did not run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRequestAssistance, GUARD_ENV, PASS_TOKEN, makeKV, withSiteverify } from './load_endpoint.mjs';
import { LIVE_SITEKEY, TEST_SITEKEY } from '../../lib/plain_form.mjs';
import { createRequire } from 'node:module';
const { hostMatches } = createRequire(import.meta.url)('../../scripts/lib/html_text.js');

const FIELDS = { provider_type: 'Personal Injury Attorney', email: 'synthetic@example.test', phone: '', zip: '37918', consent: 'on', website: '', page_slug: '/states/tn/next-steps/', vertical_key: 'pi' };
const TOKEN = { 'cf-turnstile-response': PASS_TOKEN, confirm_step: '1' };
const STORE_ENV = { AIRTABLE_BASE_ID: 'app-test', AIRTABLE_TABLE_NAME: 'Leads', AIRTABLE_API_TOKEN: 'fake', RESEND_API_KEY: 'fake', LEAD_TO: 'test@example.test' };

async function post(fields, { env = {}, host = 'theaccidentguides.com', headers = {}, down = false, body } = {}) {
  const mod = await loadRequestAssistance('ra-plain-');
  const seen = [];
  const logs = [];
  const original = { fetch: globalThis.fetch, log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => logs.push(a.join(' '));
  globalThis.fetch = withSiteverify(async (url, init) => {
    seen.push({ url: String(url), data: JSON.parse(init.body) });
    if (down) return new Response('{"error":{"type":"SERVER_ERROR"}}', { status: 503 });
    return new Response(hostMatches(url, 'airtable.com') ? '{"records":[{"id":"rec"}]}' : '{"id":"msg"}', { status: 200 });
  });
  try {
    const request = new Request(`https://${host}/api/request-assistance`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `https://${host}`, ...headers },
      body: body ?? new URLSearchParams(fields).toString()
    });
    const res = await mod.onRequestPost({ request, env: { ...GUARD_ENV, ...STORE_ENV, ...env } });
    return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), html: await res.text(), seen, logs };
  } finally {
    Object.assign(console, { log: original.log, error: original.error, warn: original.warn });
    globalThis.fetch = original.fetch;
  }
}

const airtable = (r) => r.seen.filter((x) => hostMatches(x.url, 'airtable.com'));

test('a native post with no bot-check token stores nothing and offers the check with every field kept', async () => {
  const r = await post(FIELDS);
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/html/);
  assert.equal(r.cache, 'no-store');
  assert.equal(r.seen.length, 0, 'nothing stored or sent before the bot check');
  assert.match(r.html, /Your request is not sent yet/);
  assert.match(r.html, new RegExp(`class="cf-turnstile" data-sitekey="${LIVE_SITEKEY}"`));
  assert.match(r.html, /<form id="confirm-form" method="post" action="\/api\/request-assistance">/);
  assert.match(r.html, /name="email" type="email" autocomplete="email" value="synthetic@example\.test"/);
  assert.match(r.html, /type="hidden" name="page_slug" value="\/states\/tn\/next-steps\/"/);
  assert.match(r.html, /name="consent" value="on" required checked/);
  assert.match(r.html, /<noscript>[^]*has not been sent[^]*hello@theindustryguides\.com[^]*<\/noscript>/);
});

test('the same post with a passed check is stored and answered with a thank-you page', async () => {
  const r = await post({ ...FIELDS, ...TOKEN });
  assert.equal(r.status, 200);
  assert.match(r.html, /We have your request/);
  assert.doesNotMatch(r.html, /<form/);
  assert.equal(airtable(r).length, 1);
  assert.equal(airtable(r)[0].data.records[0].fields.page_slug, '/states/tn/next-steps/');
});

test('a rejected or expired token is refused, stores nothing and lets her send again', async () => {
  const r = await post({ ...FIELDS, ...TOKEN, 'cf-turnstile-response': 'stale' });
  assert.equal(r.status, 403);
  assert.equal(r.seen.length, 0);
  assert.match(r.html, /did not pass or it expired/);
  assert.match(r.html, /value="synthetic@example\.test"/);
});

test('a second tokenless post from the check page says it did not finish', async () => {
  const r = await post({ ...FIELDS, confirm_step: '1' });
  assert.equal(r.status, 400);
  assert.equal(r.seen.length, 0);
  assert.match(r.html, /The check did not finish/);
  assert.match(r.html, /hello@theindustryguides\.com/);
});

test('storage down is never a thank-you: the page says it was not saved and keeps the fields', async () => {
  const r = await post({ ...FIELDS, ...TOKEN }, { down: true });
  assert.equal(r.status, 503);
  assert.doesNotMatch(r.html, /We have your request/);
  assert.match(r.html, /could not save your request/);
  assert.match(r.html, /value="synthetic@example\.test"/);
  assert.match(r.html, /hello@theindustryguides\.com/);
});

test('a WA, NV or CT ZIP is refused politely at once, with no invitation to email', async () => {
  // Without a token too: the check page offers the email address, so she is never sent to it.
  for (const host of ['hormonesivhair.com', 'neuroevalguides.com']) {
    const provider_type = host === 'hormonesivhair.com' ? 'Hormone / Wellness Clinic' : 'ADHD / autism evaluation or therapy provider';
    for (const zip of ['98101', '89101', '06103']) {
      for (const token of [TOKEN, {}]) {
        const r = await post({ ...FIELDS, ...token, provider_type, service_needed: 'both', zip }, { host });
        assert.equal(r.status, 403, zip);
        assert.match(r.html, /can&#39;t take requests from your state/, zip);
        assert.doesNotMatch(r.html, /mailto:|email us|@theindustryguides|<form/i, zip);
        assert.equal(r.seen.length, 0, zip);
      }
    }
  }
});

test('only the stopped states lose the email line: other ZIPs and other sites go on to the check', async () => {
  for (const [host, zip] of [['hormonesivhair.com', '37918'], ['neuroevalguides.com', '06390'], ['theaccidentguides.com', '98101']]) {
    const provider_type = host === 'hormonesivhair.com' ? 'Hormone / Wellness Clinic' : host === 'neuroevalguides.com' ? 'ADHD / autism evaluation or therapy provider' : FIELDS.provider_type;
    const r = await post({ ...FIELDS, provider_type, service_needed: 'both', zip }, { host });
    assert.equal(r.status, 200, `${host} ${zip}`);
    assert.match(r.html, /You can also email us/, `${host} ${zip}`);
    assert.match(r.html, /<a href="\/privacy\/">Privacy<\/a>/, `${host} ${zip}`);
  }
});

test('the daily limit applies to the plain post and the page gives the email address', async () => {
  const kv = makeKV();
  let r;
  for (let i = 0; i < 40; i += 1) {
    r = await post({ ...FIELDS, ...TOKEN }, { env: { LEAD_LIMITS: kv }, headers: { 'cf-connecting-ip': '203.0.113.9' } });
    if (r.status !== 200) break;
  }
  assert.equal(r.status, 429);
  assert.equal(r.seen.length, 0);
  assert.doesNotMatch(r.html, /<form/);
  assert.match(r.html, /hello@theindustryguides\.com/);
});

test('validation errors are a plain sentence, not a code or a blank page', async () => {
  const cases = [
    [{ email: 'nope' }, /check your email address/],
    [{ email: '', phone: '' }, /add an email address or a phone number/],
    [{ consent: '' }, /tick the box/],
    [{ provider_type: 'Something else' }, /go back to the form/]
  ];
  for (const [change, message] of cases) {
    const r = await post({ ...FIELDS, ...TOKEN, ...change });
    assert.equal(r.status, 400);
    assert.match(r.html, message);
    assert.equal(r.seen.length, 0);
  }
});

test('typed text is escaped and never logged or put in a link', async () => {
  const email = '"><img src=x onerror=alert(1)>@example.test';
  const r = await post({ ...FIELDS, email });
  assert.doesNotMatch(r.html, /<img/);
  assert.match(r.html, /&quot;&gt;&lt;img/);
  const bad = await post({ ...FIELDS, ...TOKEN }, { down: true });
  assert.equal(bad.logs.join('\n').includes(FIELDS.email), false);
  assert.doesNotMatch(bad.html, /href="[^"]*synthetic/);
});

test('a post from another website and an oversized post store nothing', async () => {
  const other = await post({ ...FIELDS, ...TOKEN }, { headers: { origin: 'https://evil.example' } });
  assert.equal(other.status, 403);
  assert.equal(other.seen.length, 0);
  const huge = await post(null, { body: `email=${'a'.repeat(30000)}` });
  assert.equal(huge.status, 413);
  assert.equal(huge.seen.length, 0);
});

test('the honeypot gets the thank-you page and stores nothing', async () => {
  const r = await post({ ...FIELDS, ...TOKEN, website: 'spam' });
  assert.match(r.html, /We have your request/);
  assert.equal(r.seen.length, 0);
});

test('a preview host uses the test widget key and the keys match assets/lead-guard.js', async () => {
  const r = await post(FIELDS, { host: 'abc123.local-guides-pi.pages.dev' });
  assert.match(r.html, new RegExp(`data-sitekey="${TEST_SITEKEY}"`));
  const asset = fs.readFileSync(new URL('../../assets/lead-guard.js', import.meta.url), 'utf8');
  assert.ok(asset.includes(`'${LIVE_SITEKEY}'`) && asset.includes(`'${TEST_SITEKEY}'`));
});

test('the words shown in the page for a refusal are the ones the check page uses', () => {
  const src = fs.readFileSync(new URL('../../assets/form-states.js', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('../../lib/plain_form.mjs', import.meta.url), 'utf8');
  const pairs = (code, from) => {
    const block = code.slice(code.indexOf(from));
    return Object.fromEntries([...block.slice(0, block.indexOf('};')).matchAll(/^\s*(\w+): '([^']*)',?$/gm)].map((m) => [m[1], m[2]]));
  };
  const shown = pairs(src, 'var WORDS = {');
  const server = pairs(lib, 'const MESSAGES = {');
  assert.ok(Object.keys(shown).length >= 6, 'the page words were not found');
  for (const [code, words] of Object.entries(shown)) assert.equal(words, server[code], code);
});
