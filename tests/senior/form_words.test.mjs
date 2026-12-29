/**
 * The form as a family uses it: assets/senior-intake.js runs against a small stand-in DOM,
 * and its POST goes to the real /api/senior-lead handler (sharing off, as deployed). What
 * the screens say and what the server stores are read from the same run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import M from '../../assets/senior-match.js';
import { makeWorld, FACILITIES, ZIPS, PII } from './harness.mjs';

const SRC = fs.readFileSync(new URL('../../assets/senior-intake.js', import.meta.url), 'utf8');

class Node {
  constructor(tag, text = '') { this.tag = tag; this.text = text; this.attrs = {}; this.children = []; this.on = {}; this.value = ''; this.checked = false; this.className = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); if (k === 'checked') this.checked = true; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(ev, fn) { this.on[ev] = fn; }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { this.children = []; }
  set textContent(v) { this.children = [new Node('#text', String(v))]; }
  get textContent() { return this.tag === '#text' ? this.text : this.children.map((c) => c.textContent).join(' '); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelector(sel) { return this.all().find((n) => (sel[0] === '#' ? n.attrs.id === sel.slice(1) : n.className.split(' ').includes(sel.slice(1)))) || null; }
  focus() {}
}

const settle = () => new Promise((r) => setTimeout(r, 25));

/** Loads the form; `answer` replaces the server's reply to the lead POST. */
async function openForm({ answer } = {}) {
  const world = makeWorld({ production: true });
  const root = new Node('form');
  const posted = [];
  const screens = [];
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, init) => {
    if (url === '/api/senior-event') return reply({ ok: true });
    if (url.endsWith('senior-zips.json')) return reply({ zips: ZIPS });
    if (url === '/data/facilities.json') return reply(FACILITIES);
    assert.equal(url, '/api/senior-lead');
    const body = JSON.parse(init.body);
    posted.push(body);
    if (answer) return reply(answer);
    const server = globalThis.fetch;
    globalThis.fetch = world.fetch;
    try {
      const r = await world.call('handleLead', 'POST', '/api/senior-lead', { json: body });
      return reply(r.body, r.status);
    } finally { globalThis.fetch = server; }
  };
  const document = {
    readyState: 'complete', currentScript: null, head: new Node('head'),
    querySelector: () => null, getElementById: (id) => (id === 'senior-intake' ? root : null),
    createElement: (t) => new Node(t), createTextNode: (t) => new Node('#text', t)
  };
  const window = { SeniorMatch: M, location: { search: '', pathname: '/request-assistance/' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, crypto: globalThis.crypto };
  vm.runInNewContext(SRC, { document, window, fetch, URLSearchParams, Uint8Array, setTimeout, clearTimeout });
  await settle();

  const text = () => root.textContent.replace(/\s+/g, ' ').trim();
  const find = (match, what) => { const n = root.all().find(match); assert.ok(n, `${what} is not on the screen: ${text()}`); return n; };
  const press = async (label) => {
    find((n) => n.tag === 'button' && n.textContent.replace(/\s+/g, ' ').trim().startsWith(label), `button "${label}"`).on.click();
    await settle();
    screens.push(text());
  };
  const field = (label) => find((n) => n.tag === 'label' && n.children[0] && n.children[0].textContent === label, `field "${label}"`).children[1];
  const fill = (label, value) => { const i = field(label); i.value = value; if (i.on.change) i.on.change({ target: i }); };
  const boxes = () => root.all().filter((n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  const tickAll = () => boxes().forEach((b) => { b.checked = true; b.on.change({ target: b }); });
  return { world, root, posted, screens, text, press, fill, boxes, tickAll };
}

async function toResults(f, { move } = {}) {
  await f.press('My parent');
  f.fill('ZIP code', '38117');
  await f.press('Within 30 miles');
  await f.press('Bathing');
  await f.press('Next');
  await f.press('No');
  await f.press(M.BUDGET_BANDS['3000_4500'].label);
  await f.press(M.PAYERS.savings);
  await f.press('Next');
  if (move) f.fill('Move date (optional)', move);
  await f.press(M.TIMELINES.within_30);
  await f.press('See matching communities');
}

async function send(f) {
  await f.press('Send me the ones that fit');
  f.fill('Your name', PII.name);
  f.fill('Email', PII.email);
  f.tickAll();
  await f.press('Send me the ones that fit');
}

// A screen may say nothing is shared; it may never say anyone else will get or use the request.
const UNTRUE = /communit(y|ies) (that may fit )?(can|may|will) (now )?(receive|contact|reply|call|reach)|have them contact|pay us a|introduc|after you confirm|sent you an email|check your email|(reply|write|call|answer|get back)[^.]{0,30}within|business day|same day/i;

test('a family asks for the ones that fit: one box, a move date, saved as received', async () => {
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const move = tomorrow.toISOString().slice(0, 10);
  const f = await openForm();
  await toResults(f, { move });
  assert.match(f.text(), /Send me the ones that fit/);
  await f.press('Send me the ones that fit');
  assert.equal(f.boxes().length, 1, 'only the consent to be read and contacted is asked for');
  assert.match(f.text(), /A person on our team at The Industry Guides reads what you send\. Nothing you tell us is shared with any community\./);
  f.fill('Your name', PII.name);
  f.fill('Email', PII.email);
  f.tickAll();
  await f.press('Send me the ones that fit');
  assert.match(f.text(), /We have your request/);
  assert.match(f.text(), /Nothing you told us is shared with any community/);
  assert.equal(f.posted[0].consent_health, undefined);
  const lead = f.world.db.q('SELECT * FROM leads')[0];
  assert.deepEqual([lead.status, lead.discharge_date, lead.budget_band, lead.consent_contact, lead.consent_health], ['received', move, '3000_4500', 1, 0]);
  for (const screen of f.screens) assert.doesNotMatch(screen, UNTRUE);
});

test('a reply that does not say "received" is never shown as a saved request', async () => {
  for (const answer of [{ ok: true }, { ok: true, status: 'pending_confirm', confirm: 'email' }]) {
    const f = await openForm({ answer });
    await toResults(f);
    await send(f);
    assert.doesNotMatch(f.text(), /We have your request|Check your email/);
    assert.match(f.text(), /could not confirm that your request was saved/);
  }
});

test('a discharge planner sends for a family: permission, not community contact', async () => {
  const f = await openForm();
  await f.press('Someone I care for professionally');
  await f.press('Tier 2');
  await f.press('No');
  await f.press(M.PAYERS.savings);
  await f.press('Next');
  f.fill('Work email', 'planner@example.org');
  assert.match(f.text(), /I have permission to share these care details with your team/);
  f.tickAll();
  await f.press('Send me the ones that fit');
  assert.match(f.text(), /We have your request/);
  assert.equal(f.world.db.q('SELECT status FROM leads')[0].status, 'received');
  for (const screen of f.screens) assert.doesNotMatch(screen, UNTRUE);
});

test('the server asks only for what the form asks for, and records no sharing consent', async () => {
  const w = makeWorld({ production: true });
  const forged = await w.submit({ consent_health: true });
  assert.equal(forged.body.status, 'received');
  assert.equal(w.db.q('SELECT consent_health FROM leads')[0].consent_health, 0, 'a sharing consent nobody was asked for is not stored');
  const unticked = await w.submit({ consent_contact: false, email: 'b.fixture@example.com' });
  assert.equal(unticked.body.error, 'consent');
  const planner = await w.submit({ kind: 'professional', care_tier: 2, consent_health: false, email: 'planner@example.org' });
  assert.equal(planner.body.error, 'consent_health');
  const sharing = makeWorld();
  assert.equal((await sharing.submit({ consent_health: false })).body.error, 'consent_health', 'with the switch on the sharing consent is required again');
});
