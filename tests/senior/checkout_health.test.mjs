// Checkout health of memphisseniorcarehomes.com (18 Dec 2026): the route says OK only when
// every product on sale can open a Stripe Checkout session, and the post-deploy live check
// turns that verdict into an exit code with NAMED STOP [CHECKOUT_NOT_CONFIGURED].
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWorld } from './harness.mjs';
import { handleCheckoutHealth } from '../../lib/senior/handlers.mjs';
import { CHECKOUT_PRODUCTS, judgeCheckoutHealth } from '../../lib/senior/checkout_health.mjs';
import { FLAT_LOOKUP_KEY, SEAT_LOOKUP_KEY, FLAT_AMOUNT_CENTS, SEAT_AMOUNT_CENTS } from '../../lib/senior/stripe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SEAT = { id: 'price_seat', active: true, unit_amount: SEAT_AMOUNT_CENTS, currency: 'usd', recurring: { interval: 'month' }, livemode: true, product: { id: 'prod_s', active: true } };
const FLAT = { id: 'price_flat', active: true, unit_amount: FLAT_AMOUNT_CENTS, currency: 'usd', recurring: null, livemode: true, product: { id: 'prod_f', active: true } };

/** A world whose Stripe answers prices from `prices` (lookup_key -> price | undefined | Response | Error). */
function world({ key = 'sk_live_fixture', prices = {} } = {}) {
  const w = makeWorld();
  w.env.STRIPE_SECRET_KEY = key;
  const base = w.fetch;
  const table = { [FLAT_LOOKUP_KEY]: FLAT, [SEAT_LOOKUP_KEY]: SEAT, ...prices };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.stripe.com/v1/prices')) {
      w.stripeCalls.push({ method: init.method, path: u.slice('https://api.stripe.com/v1/'.length), body: '', headers: init.headers });
      const lk = new URL(u).searchParams.get('lookup_keys[]');
      const v = table[lk];
      if (v instanceof Error) throw v;
      if (v instanceof Response) return v;
      return new Response(JSON.stringify({ data: v ? [v] : [] }));
    }
    return base(url, init);
  };
  return w;
}
const health = async (w, deps = { cache: {} }) => {
  const res = await handleCheckoutHealth({ request: new Request('https://memphisseniorcarehomes.com/api/senior-checkout-health'), env: w.env }, deps);
  return { status: res.status, body: await res.json() };
};
const stripeErr = (code) => new Response(JSON.stringify({ error: { message: 'secret detail sk_live_leak' } }), { status: code });

test('every product good in live mode: OK, 200, both checked, nothing broken', async () => {
  const r = await health(world());
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: 'OK', mode: 'live', checked: 2, broken: [] });
});

test('the checked products are exactly the two Stripe prices the checkout code opens sessions with', () => {
  assert.deepEqual(CHECKOUT_PRODUCTS.map((p) => p.lookupKey).sort(), [FLAT_LOOKUP_KEY, SEAT_LOOKUP_KEY].sort());
  const used = fs.readFileSync(path.join(ROOT, 'lib/senior/handlers.mjs'), 'utf8') + fs.readFileSync(path.join(ROOT, 'lib/senior/flows.mjs'), 'utf8');
  assert.match(used, /priceId\([^)]*SEAT_LOOKUP_KEY\)/);
  assert.match(used, /priceId\([^)]*FLAT_LOOKUP_KEY\)/);
});

test('a missing price is BROKEN, 503, and names that product only', async () => {
  const r = await health(world({ prices: { [SEAT_LOOKUP_KEY]: undefined } }));
  assert.equal(r.status, 503);
  assert.equal(r.body.status, 'BROKEN');
  assert.deepEqual(r.body.broken, ['senior_seat']);
  assert.equal(r.body.reasons.senior_seat, 'price_missing');
});

const BAD = {
  'wrong amount': [{ ...SEAT, unit_amount: 2490 }, 'amount_mismatch'],
  'inactive price': [{ ...SEAT, active: false }, 'price_inactive'],
  'seat that is not monthly': [{ ...SEAT, recurring: null }, 'billing_shape_mismatch'],
  'flat that recurs': [{ ...FLAT, recurring: { interval: 'month' } }, 'billing_shape_mismatch'],
  'wrong currency': [{ ...SEAT, currency: 'eur' }, 'currency_mismatch'],
  'test-mode price under a live key': [{ ...SEAT, livemode: false }, 'livemode_mismatch'],
  'inactive product': [{ ...SEAT, product: { id: 'prod_s', active: false } }, 'product_inactive'],
  'product not expanded': [{ ...SEAT, product: 'prod_s' }, 'product_inactive']
};
for (const [name, [price, reason]] of Object.entries(BAD)) {
  test(`BROKEN: ${name}`, async () => {
    const key = price === BAD['flat that recurs'][0] ? FLAT_LOOKUP_KEY : SEAT_LOOKUP_KEY;
    const r = await health(world({ prices: { [key]: price } }));
    assert.equal(r.status, 503);
    assert.equal(r.body.status, 'BROKEN');
    assert.ok(Object.values(r.body.reasons).includes(reason), JSON.stringify(r.body));
  });
}

test('a live price under a test key is BROKEN (mode mismatch the other way)', async () => {
  const r = await health(world({ key: 'sk_test_fixture' }));
  assert.equal(r.body.status, 'BROKEN');
  assert.equal(r.body.mode, 'test');
  assert.deepEqual(r.body.broken.sort(), ['senior_lead_flat', 'senior_seat']);
});

test('no key, or a key that is not a Stripe key: BROKEN for both products, no Stripe call', async () => {
  for (const key of ['', '   ', 'not-a-key']) {
    const w = world({ key });
    const r = await health(w);
    assert.equal(r.status, 503);
    assert.equal(r.body.status, 'BROKEN');
    assert.equal(r.body.mode, null);
    assert.equal(r.body.broken.length, 2);
    assert.equal(w.stripeCalls.length, 0);
  }
});

test('Stripe outage (network down, 500, 429) is UNKNOWN 503, never OK', async () => {
  for (const down of [new Error('network down'), stripeErr(500), stripeErr(429)]) {
    const r = await health(world({ prices: { [SEAT_LOOKUP_KEY]: down } }));
    assert.equal(r.status, 503);
    assert.equal(r.body.status, 'UNKNOWN');
    assert.deepEqual(r.body.broken, ['senior_seat']);
  }
});

test('Stripe refusing the key (401/403) is BROKEN, not UNKNOWN', async () => {
  const r = await health(world({ prices: { [SEAT_LOOKUP_KEY]: stripeErr(401), [FLAT_LOOKUP_KEY]: stripeErr(403) } }));
  assert.equal(r.body.status, 'BROKEN');
  assert.deepEqual(r.body.broken.sort(), ['senior_lead_flat', 'senior_seat']);
});

test('the answer carries no secret, price id or Stripe message', async () => {
  const text = JSON.stringify((await health(world({ prices: { [SEAT_LOOKUP_KEY]: stripeErr(401) } }))).body);
  assert.doesNotMatch(text, /sk_live|sk_test|price_|prod_|leak|secret/i);
});

test('without the SENIOR_DB binding the route is 404 (other guide sites), and makes no Stripe call', async () => {
  const w = world();
  delete w.env.SENIOR_DB;
  const r = await health(w);
  assert.equal(r.status, 404);
  assert.equal(w.stripeCalls.length, 0);
});

test('a crowd hitting the route reads Stripe once per 30 seconds, then again', async () => {
  const w = world();
  const deps = { cache: {}, nowMs: () => 1000 };
  for (let i = 0; i < 5; i += 1) await health(w, deps);
  assert.equal(w.stripeCalls.length, 2, 'one read per product, once');
  deps.nowMs = () => 1000 + 29999;
  await health(w, deps);
  assert.equal(w.stripeCalls.length, 2);
  deps.nowMs = () => 1000 + 30000;
  await health(w, deps);
  assert.equal(w.stripeCalls.length, 4);
});

test('judgeCheckoutHealth: only a live OK with every product is accepted', () => {
  const ok = { status: 'OK', mode: 'live', checked: 2, broken: [] };
  assert.equal(judgeCheckoutHealth({ httpStatus: 200, body: ok }), null);
  assert.match(judgeCheckoutHealth({ httpStatus: 503, body: { status: 'BROKEN', broken: ['senior_seat'], reasons: { senior_seat: 'price_missing' } } }), /senior_seat=price_missing/);
  assert.match(judgeCheckoutHealth({ httpStatus: 404, body: '{"ok":false}' }), /no readable verdict/);
  assert.match(judgeCheckoutHealth({ httpStatus: 200, body: 'not json' }), /no readable verdict/);
  assert.match(judgeCheckoutHealth({ httpStatus: 500, body: ok }), /not trusted/);
  assert.match(judgeCheckoutHealth({ httpStatus: 200, body: { ...ok, checked: 1 } }), /1 of 2/);
  assert.match(judgeCheckoutHealth({ httpStatus: 200, body: { ...ok, mode: 'test' } }), /test mode/);
  assert.match(judgeCheckoutHealth({ httpStatus: 200, body: { status: 'UNKNOWN', broken: ['senior_seat'] } }), /UNKNOWN/);
});

// The real path: scripts/ops/live_check.mjs against a local server that answers the route.
async function liveCheck(status, body, { firstMissing = 0, onHit = () => {} } = {}) {
  let n = 0;
  const server = http.createServer((req, res) => {
    onHit();
    const missing = n < firstMissing;
    n += 1;
    res.writeHead(missing ? 404 : status, { 'content-type': 'application/json' });
    res.end(missing ? '{"ok":false}' : typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    return await new Promise((resolve) => {
      const p = spawn(process.execPath, ['scripts/ops/live_check.mjs', '--checkout-only', '--checkout-origin', origin, '--timeout-ms', '3000', '--checkout-retry-ms', '20'], { cwd: ROOT });
      let out = ''; let err = '';
      p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => resolve({ code, out, err }));
    });
  } finally { server.close(); }
}

test('live check: a healthy live checkout passes (exit 0)', async () => {
  const r = await liveCheck(200, { status: 'OK', mode: 'live', checked: 2, broken: [] });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /LIVE CHECK PASS/);
});

test('live check: a broken checkout fails (exit 1) with NAMED STOP [CHECKOUT_NOT_CONFIGURED] naming the product', async () => {
  const r = await liveCheck(503, { status: 'BROKEN', mode: 'live', checked: 2, broken: ['senior_seat'], reasons: { senior_seat: 'price_missing' } });
  assert.equal(r.code, 1);
  assert.match(r.err, /NAMED STOP \[CHECKOUT_NOT_CONFIGURED\]/);
  assert.match(r.err, /senior_seat/);
});

test('live check: route missing (404), unreadable body, or test-mode key each fail', async () => {
  for (const [s, b] of [[404, { ok: false, error: 'not_found' }], [200, 'oops'], [200, { status: 'OK', mode: 'test', checked: 2, broken: [] }]]) {
    const r = await liveCheck(s, b);
    assert.equal(r.code, 1, `${s} ${JSON.stringify(b)}`);
    assert.match(r.err, /CHECKOUT_NOT_CONFIGURED/);
  }
});

test('live check: a route still landing (404 twice, then OK) passes; one that stays 404 fails after six tries', async () => {
  const ok = { status: 'OK', mode: 'live', checked: 2, broken: [] };
  assert.equal((await liveCheck(200, ok, { firstMissing: 2 })).code, 0);
  assert.equal((await liveCheck(200, ok, { firstMissing: 6 })).code, 1);
});

test('live check: a readable BROKEN verdict is not retried away', async () => {
  let hits = 0;
  const r = await liveCheck(503, { status: 'BROKEN', mode: 'live', checked: 2, broken: ['senior_seat'], reasons: { senior_seat: 'price_missing' } }, { onHit: () => { hits += 1; } });
  assert.equal(r.code, 1);
  assert.equal(hits, 1);
});

test('live check: an unreachable route fails, not passes', async () => {
  const r = spawnSync(process.execPath, ['scripts/ops/live_check.mjs', '--checkout-only', '--checkout-origin', 'http://127.0.0.1:9', '--timeout-ms', '500', '--checkout-retry-ms', '20'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unreachable/);
});

test('the full live check runs the checkout check for every host in CHECKOUT_HOSTS', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/ops/live_check.mjs'), 'utf8');
  assert.match(src, /CHECKOUT_HOSTS\.includes\(host\)\) await checkCheckout\(host/);
});

test('no other file under functions/, lib/ or scripts/ops talks to Stripe: a new seller must join CHECKOUT_PRODUCTS', () => {
  const hits = [];
  for (const dir of ['functions', 'lib', 'scripts']) {
    const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) walk(rel); else if (/\.(m?js)$/.test(e.name) && /api\.stripe\.com/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel);
    } };
    walk(dir);
  }
  assert.deepEqual(hits, ['lib/senior/stripe.mjs']);
});
