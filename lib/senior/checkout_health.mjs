/**
 * Checkout health for the one guide site that sells (memphisseniorcarehomes.com): can every
 * product on sale open a Stripe Checkout session right now? Read-only: it only GETs prices.
 *
 * Why. A deploy or a key rotation can wipe a Pages secret or a Stripe price, and the first
 * person to find out is a provider tapping "Reserve" (seat) or a paid-lead link (flat). The
 * post-deploy live check (scripts/ops/live_check.mjs) reads GET /api/senior-checkout-health
 * and goes red with NAMED STOP [CHECKOUT_NOT_CONFIGURED] the same hour.
 *
 * Per product it requires: a key that is a live or test Stripe key; an ACTIVE price found by
 * the same lookup_key the checkout uses; its product active; the exact amount, currency and
 * billing shape (seat monthly, flat one-time); and price.livemode matching the key's mode.
 * Output never carries a secret, a price id or a Stripe message: only our own product ids,
 * short reason codes and the mode.
 *
 * Outcomes: OK (200) only when every product proved good; BROKEN (503) when Stripe answered
 * and something is wrong; UNKNOWN (503) when Stripe could not be asked (network, 5xx, 429).
 * Never OK on a failed read.
 */
import { stripe, FLAT_LOOKUP_KEY, SEAT_LOOKUP_KEY, FLAT_AMOUNT_CENTS, SEAT_AMOUNT_CENTS } from './stripe.mjs';

/** Hosts whose checkout the post-deploy live check reads. Add a host the day a site starts selling. */
export const CHECKOUT_HOSTS = ['memphisseniorcarehomes.com'];

/** Every product this site sells. Amounts come from stripe.mjs, the same constants stripe_setup.mjs creates prices from. */
export const CHECKOUT_PRODUCTS = [
  { id: 'senior_lead_flat', lookupKey: FLAT_LOOKUP_KEY, amount: FLAT_AMOUNT_CENTS, interval: null },
  { id: 'senior_seat', lookupKey: SEAT_LOOKUP_KEY, amount: SEAT_AMOUNT_CENTS, interval: 'month' }
];

export function keyMode(key) {
  const k = String(key || '').trim();
  if (/^(sk|rk)_live_/.test(k)) return 'live';
  if (/^(sk|rk)_test_/.test(k)) return 'test';
  return null;
}

/** 'broken' = Stripe answered and the answer is wrong; 'unknown' = Stripe could not be asked. */
function classify(err) {
  const m = /^stripe_(\d{3})/.exec(String((err && err.message) || ''));
  if (!m) return { kind: 'unknown', reason: 'stripe_unreachable' };
  const code = Number(m[1]);
  if (code >= 500 || code === 429) return { kind: 'unknown', reason: `stripe_${code}` };
  return { kind: 'broken', reason: `stripe_${code}` };
}

async function checkProduct(env, mode, p) {
  let list;
  try {
    list = await stripe(env, 'GET', 'prices', { 'lookup_keys[]': p.lookupKey, active: 'true', limit: 1, 'expand[]': 'data.product' });
  } catch (e) {
    return { id: p.id, ...classify(e) };
  }
  const price = ((list && list.data) || [])[0];
  if (!price) return { id: p.id, kind: 'broken', reason: 'price_missing' };
  if (price.active !== true) return { id: p.id, kind: 'broken', reason: 'price_inactive' };
  if (price.unit_amount !== p.amount) return { id: p.id, kind: 'broken', reason: 'amount_mismatch' };
  if (String(price.currency || '').toLowerCase() !== 'usd') return { id: p.id, kind: 'broken', reason: 'currency_mismatch' };
  const interval = price.recurring ? price.recurring.interval : null;
  if (interval !== p.interval) return { id: p.id, kind: 'broken', reason: 'billing_shape_mismatch' };
  if (price.livemode !== (mode === 'live')) return { id: p.id, kind: 'broken', reason: 'livemode_mismatch' };
  const prod = price.product;
  if (!prod || typeof prod !== 'object' || prod.active !== true) return { id: p.id, kind: 'broken', reason: 'product_inactive' };
  return { id: p.id, kind: 'ok' };
}

export async function checkoutHealth(env) {
  const mode = keyMode(env && env.STRIPE_SECRET_KEY);
  if (!mode) {
    const reason = String((env && env.STRIPE_SECRET_KEY) || '').trim() ? 'key_not_a_stripe_key' : 'missing_stripe_key';
    return { status: 'BROKEN', http: 503, body: { status: 'BROKEN', mode: null, checked: CHECKOUT_PRODUCTS.length, broken: CHECKOUT_PRODUCTS.map((p) => p.id), reasons: Object.fromEntries(CHECKOUT_PRODUCTS.map((p) => [p.id, reason])) } };
  }
  const results = await Promise.all(CHECKOUT_PRODUCTS.map((p) => checkProduct(env, mode, p)));
  const broken = results.filter((r) => r.kind === 'broken');
  const unknown = results.filter((r) => r.kind === 'unknown');
  const bad = [...broken, ...unknown];
  const status = broken.length ? 'BROKEN' : unknown.length ? 'UNKNOWN' : 'OK';
  const body = { status, mode, checked: results.length, broken: bad.map((r) => r.id) };
  if (bad.length) body.reasons = Object.fromEntries(bad.map((r) => [r.id, r.reason]));
  return { status, http: status === 'OK' ? 200 : 503, body };
}

/**
 * What the live check says about the route's answer, or null when checkout is healthy on a
 * live-mode production host. Pure, so the test and live_check.mjs share one judgement.
 */
export function judgeCheckoutHealth({ httpStatus, body, requireLive = true }) {
  let b = null;
  try { b = typeof body === 'string' ? JSON.parse(body) : body; } catch { b = null; }
  if (!b || typeof b !== 'object' || typeof b.status !== 'string') return `the health route answered ${httpStatus || 'nothing'} with no readable verdict (route missing or SENIOR_DB unbound?)`;
  if (b.status !== 'OK') {
    const why = b.reasons ? Object.entries(b.reasons).map(([id, r]) => `${id}=${r}`).join(', ') : 'no reason given';
    return `checkout is ${b.status} for ${(Array.isArray(b.broken) && b.broken.join(', ')) || 'unnamed products'} (${why})`;
  }
  if (httpStatus !== 200) return `verdict OK but HTTP ${httpStatus}; not trusted`;
  if (!(Number(b.checked) >= CHECKOUT_PRODUCTS.length)) return `only ${b.checked} of ${CHECKOUT_PRODUCTS.length} products were checked`;
  if (requireLive && b.mode !== 'live') return `Stripe key is in ${b.mode} mode on production: nobody can really pay`;
  return null;
}
