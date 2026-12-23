/**
 * Sharing is off (lib/senior/sharing.mjs): no request reaches a community and nothing is
 * sold, by any path. "Old links" are built with the switch on, then used with it off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PII, WEBHOOK_SECRET, TICK, FACILITIES } from './harness.mjs';
import * as F from '../../lib/senior/flows.mjs';
import * as HL from '../../lib/senior/handlers.mjs';
import { SHARING, sharingOn, shareFrom } from '../../lib/senior/sharing.mjs';
import { signForTest } from '../../lib/senior/stripe.mjs';

const ACTIVE_SEAT = { active: true, facility_id: 'mc-east', start: '2026-10-01', end: '2027-03-31' };
const COMMUNITY = FACILITIES.map((f) => f.email).filter(Boolean);
const toCommunities = (w) => w.sent.filter((s) => s.to.some((a) => COMMUNITY.includes(a)));
const ctxOf = (w) => HL.makeCtx({ env: w.env, request: new Request('https://memphisseniorcarehomes.com/') }, w.deps());
const snapshot = (w) => JSON.stringify(['leads', 'teasers', 'accepts', 'followups', 'seat_events', 'recipients'].map((t) => w.db.q(`SELECT * FROM ${t}`)));

/** A lead that was routed while sharing was on: live links of every kind, then the switch goes off. */
async function oldLinks({ seat } = {}) {
  const w = makeWorld({ seat });
  const r = await w.lead();
  const lead = w.db.q('SELECT * FROM leads WHERE id = ?', r.body.lead_id)[0];
  const pending = await w.submit({ email: 'second.fixture@example.com' });
  const pendingToken = w.db.q('SELECT confirm_token FROM leads WHERE id = ?', pending.body.lead_id)[0].confirm_token;
  w.share = false;
  w.now = '2026-11-20T12:00:00.000Z'; // past the 72-hour seat timer and the day-30 follow-up
  w.sent.length = 0;
  w.stripeCalls.length = 0;
  return { w, lead, pendingToken };
}

test('the switch is off in the deployed code and only an exact true turns it on', () => {
  assert.equal(SHARING, false);
  for (const share of [false, undefined, null, 1, 'yes', 'true']) assert.equal(sharingOn({ share }), false, String(share));
  assert.equal(sharingOn(undefined), false);
  assert.equal(shareFrom({}), false);
  assert.equal(shareFrom(undefined), false);
  assert.equal(sharingOn({ share: true }), true);
});

for (const [name, seat] of [['no seat', undefined], ['a paid seat on file', ACTIVE_SEAT]]) {
  test(`a request is kept, the family and the owner are told, and no community hears of it (${name})`, async () => {
    const w = makeWorld({ production: true, seat });
    const r = await w.submit();
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'received');
    assert.equal(r.body.confirm, undefined, 'there is no link to confirm');
    const lead = w.db.q('SELECT * FROM leads')[0];
    assert.equal(lead.status, 'received');
    assert.equal(lead.confirm_token, null);
    assert.equal(lead.name, PII.name);
    assert.deepEqual(toCommunities(w), []);
    assert.equal(w.sent.length, 2);
    const family = w.to(PII.email)[0];
    assert.match(family.subject, /We have your request/);
    assert.match(family.text, /Nothing you told us is shared with any community/);
    assert.doesNotMatch(family.text, /senior-confirm|hours|business day|within \d/i, 'no confirmation link and no reply time');
    const owner = w.to('owner@example.net')[0];
    assert.match(owner.text, /WRITE BACK TO THIS FAMILY/);
    assert.match(owner.text, new RegExp(PII.name));
    for (const t of ['teasers', 'accepts', 'followups', 'seat_events']) assert.equal(w.db.q(`SELECT COUNT(*) n FROM ${t}`)[0].n, 0, t);
    w.now = '2026-12-20T12:00:00.000Z';
    const tick = await w.call('handleTick', 'POST', '/api/senior-tick', { headers: { 'x-senior-tick-token': TICK } });
    assert.deepEqual([tick.body.timed_passes, tick.body.teasers_sent, tick.body.followups_sent, tick.body.sharing], [0, 0, 0, 'off']);
    assert.equal(w.sent.length, 2);
  });
}

test('a discharge planner request is kept and no community hears of it', async () => {
  const w = makeWorld({ production: true });
  const r = await w.submit({ kind: 'professional', who_for: 'patient', care_tier: 2, memory_care: 'yes', discharge_date: '2026-10-20', work_email: 'planner@example.org', email: 'planner@example.org' });
  assert.equal(r.body.status, 'received');
  assert.deepEqual(toCommunities(w), []);
  assert.equal(w.sent.length, 2);
});

test('a request still reaches the owner when the confirmation email cannot be sent', async () => {
  const w = makeWorld({ production: true });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (new URL(String(url)).hostname === 'api.resend.com' && JSON.parse(init.body).to.includes(PII.email)) return new Response('{}', { status: 500 });
    return real(url, init);
  };
  const r = await w.submit();
  assert.equal(r.status, 200);
  assert.equal(w.db.q('SELECT status FROM leads')[0].status, 'received');
  assert.match(w.to('owner@example.net')[0].text, /could NOT be sent/);
});

test('a request is still saved and shown as received when Airtable is down', async () => {
  const w = makeWorld({ production: true });
  Object.assign(w.env, { AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_TABLE_NAME: 'Leads', AIRTABLE_API_TOKEN: 'pat_test' });
  const real = globalThis.fetch;
  let tried = 0;
  globalThis.fetch = async (url, init) => {
    if (new URL(String(url)).hostname === 'api.airtable.com') { tried += 1; throw new Error('airtable down'); }
    return real(url, init);
  };
  const r = await w.submit();
  assert.equal(tried, 1);
  assert.equal(r.status, 200);
  assert.equal(w.db.q('SELECT status FROM leads')[0].status, 'received');
});

test('a request that cannot be stored is never answered as received', async () => {
  const w = makeWorld({ production: true });
  w.env.SENIOR_DB = { prepare() { throw new Error('database down'); }, batch() { throw new Error('database down'); } };
  const r = await w.submit();
  assert.ok(r.status >= 500, `status ${r.status}`);
});

test('the family move date is kept when it is a real day format, and dropped when not', async () => {
  const w = makeWorld({ production: true });
  await w.submit({ move_date: '2026-10-16' });
  await w.submit({ move_date: 'friday', email: 'second.fixture@example.com' });
  assert.deepEqual(w.db.q('SELECT discharge_date FROM leads ORDER BY rowid').map((l) => l.discharge_date || ''), ['2026-10-16', '']);
  assert.match(w.to('owner@example.net')[0].text, /Move date: 2026-10-16/);
});

test('old links show that they are closed and pass nothing on', async () => {
  for (const seat of [undefined, ACTIVE_SEAT]) {
    const { w, lead, pendingToken } = await oldLinks({ seat });
    const teaser = w.db.q('SELECT token FROM teasers WHERE lead_id = ?', lead.id)[0];
    const offered = w.db.q("SELECT token FROM seat_events WHERE event = 'offered'")[0];
    const follow = w.db.q('SELECT token FROM followups')[0];
    assert.ok(seat ? offered : teaser, 'the fixture must have a live link to close');
    const links = [['handleConfirm', `/api/senior-confirm?t=${pendingToken}`]];
    if (teaser) for (const q of ['o=rent', 'o=flat', 'o=flat&paid=cs_test_1']) links.push(['handleAccept', `/api/senior-accept?t=${teaser.token}&${q}`]);
    if (offered) for (const a of ['working', 'pass']) links.push(['handleSeat', `/api/senior-seat?t=${offered.token}&a=${a}`]);
    if (follow) links.push(['handleFollowup', `/api/senior-followup?t=${follow.token}&a=not_yet`]);
    const before = snapshot(w);
    for (const [handler, path] of links) {
      for (const method of ['GET', 'POST']) {
        const r = await w.call(handler, method, path);
        assert.equal(r.status, 410, `${method} ${path}`);
        assert.match(r.body, /no longer available/);
        assert.match(r.body, /Nothing was sent to any community/);
      }
    }
    assert.equal(snapshot(w), before);
    assert.deepEqual(w.sent, []);
    assert.deepEqual(w.stripeCalls, []);
  }
});

test('each routing function, called directly, sends nothing and writes nothing', async () => {
  for (const seat of [undefined, ACTIVE_SEAT]) {
    const { w, lead, pendingToken } = await oldLinks({ seat });
    await w.db.prepare('UPDATE teasers SET sent_at = NULL, attempts = 0').run();
    const ctx = await ctxOf(w);
    const teaser = w.db.q('SELECT * FROM teasers')[0];
    const offered = w.db.q("SELECT token FROM seat_events WHERE event = 'offered'")[0];
    const follow = w.db.q('SELECT * FROM followups')[0];
    const holder = FACILITIES.find((f) => f.id === 'mc-east');
    const before = snapshot(w);
    await F.confirmLead({ ...ctx, now: '2026-10-13T13:00:00.000Z' }, pendingToken); // inside the link's life
    await F.routeLead(ctx, w.db.q("SELECT * FROM leads WHERE status = 'pending_confirm'")[0]); // never routed
    await F.offerSeat(ctx, lead, holder);
    await F.openRound(ctx, { ...lead, id: 'unrouted-fixture' });
    await F.sendQueuedTeasers(ctx);
    await F.passToOpenRound(ctx, lead, 'pass', 'test');
    if (offered) await F.seatAction(ctx, offered.token, 'working');
    if (offered) await F.seatAction(ctx, offered.token, 'pass');
    if (teaser) {
      await F.acceptRent(ctx, teaser.token);
      await F.startFlatCheckout(ctx, teaser.token);
      await F.releaseEmail(ctx, teaser, 'rent', 'terms');
    }
    if (follow) {
      await F.sendFollowup(ctx, follow);
      await F.answerFollowup(ctx, follow.token, 'not_yet', '');
    }
    await F.tick(ctx);
    assert.equal(snapshot(w), before);
    assert.deepEqual(w.sent, []);
    assert.deepEqual(w.stripeCalls, []);
  }
});

test('the listing checkout is refused before Stripe is called', async () => {
  const w = makeWorld({ production: true });
  const r = await w.call('handleSeatCheckout', 'POST', '/api/senior-seat-checkout', { json: { facility_id: 'mc-east' } });
  assert.equal(r.status, 410);
  assert.equal(r.body.ok, false);
  assert.equal(r.body.error, 'closed');
  assert.deepEqual(w.stripeCalls, []);
});

async function paidEvent(w, object) {
  const raw = JSON.stringify({ type: 'checkout.session.completed', data: { object } });
  return w.call('handleWebhook', 'POST', '/api/senior-stripe-webhook', { raw, headers: { 'stripe-signature': await signForTest(WEBHOOK_SECRET, raw) } });
}

test('a payment that arrives while off releases nothing, moves no money and tells the owner', async () => {
  const { w, lead } = await oldLinks();
  const teaser = w.db.q('SELECT * FROM teasers WHERE lead_id = ?', lead.id)[0];
  const r = await paidEvent(w, { id: 'cs_paid', payment_status: 'paid', payment_intent: 'pi_1', metadata: { kind: 'senior_lead_flat', lead_id: lead.id, facility_id: teaser.facility_id, teaser_token: teaser.token } });
  assert.equal(r.body.state, 'off');
  assert.deepEqual(toCommunities(w), []);
  assert.deepEqual(w.stripeCalls, []);
  assert.equal(w.db.q('SELECT COUNT(*) n FROM accepts')[0].n, 0);
  assert.match(w.to('owner@example.net')[0].text, /Refund it by hand/);
});

test('a listing subscription that arrives while off tells the owner not to switch routing on', async () => {
  const w = makeWorld({ production: true });
  await paidEvent(w, { id: 'cs_seat', subscription: 'sub_1', metadata: { kind: 'senior_seat', facility_id: 'mc-east' } });
  assert.match(w.to('owner@example.net')[0].text, /SHARING IS OFF/);
});
