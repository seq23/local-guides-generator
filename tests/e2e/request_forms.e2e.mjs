// Fills and sends the request form in a real browser on one page of EVERY page type of
// every built pack, against the real endpoint code. Nothing leaves the machine: the
// browser is served from the built files, Airtable/Resend are captured, and the bot
// check is faked here and only here (the server still runs its own verification).
//
//   LKG_KEEP_PACK_DISTS=/tmp/packs node scripts/build_all_packs.js
//   LKG_KEEP_PACK_DISTS=/tmp/packs node --test tests/e2e/request_forms.e2e.mjs
//   (PW_CHANNEL=chrome uses the installed Chrome instead of Playwright's Chromium.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { loadRequestAssistance, GUARD_ENV, PASS_TOKEN } from '../request_form/load_endpoint.mjs';
import { makeWorld } from '../senior/harness.mjs';
import { handleLead as seniorLead } from '../../lib/senior/handlers.mjs';
import { handleEvent as seniorEvent } from '../../lib/senior/funnel.mjs';

const PACKS_DIR = process.env.LKG_KEEP_PACK_DISTS;
assert.ok(PACKS_DIR && fs.existsSync(PACKS_DIR), 'set LKG_KEEP_PACK_DISTS to the folder build_all_packs.js filled; refusing to pass on nothing');
const PACKS = ['dentistry_v1', 'neuro_v1', 'pi_v1', 'senior_living_v1', 'trt_v1', 'uscis_medical_v1'];
const EMAIL = 'e2e+test@example.com';
const ZIP = '37918';

const FAKE_TURNSTILE = `(function(){
  var token=${JSON.stringify(PASS_TOKEN)}, options=null;
  window.turnstile={render:function(el,o){options=o;return 'w'},execute:function(){setTimeout(function(){options.callback(token)},0)},reset:function(){}};
  document.querySelectorAll('.cf-turnstile').forEach(function(el){var i=document.createElement('input');i.type='hidden';i.name='cf-turnstile-response';i.value=token;el.appendChild(i)});
  var onload=new URL(document.currentScript.src).searchParams.get('onload'); if(onload) window[onload]();
})();`;

// ---- the server side: the real functions, with storage captured ----
const stored = [];
let serverPosts = 0;
const quiet = () => {};
const requestFn = await loadRequestAssistance('ra-e2e-');
const world = makeWorld(); // answers the bot check's server side and Resend
// functions/api/senior-lead.js is these two lines: the handler, with the seat and ZIP list.
const seniorFn = { onRequestPost: (context) => seniorLead(context, world.deps()) };
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.airtable.com/')) return world.fetch(url, init);
  stored.push(JSON.parse(init.body).records[0].fields);
  return new Response('{"records":[{"id":"rec"}]}');
};

async function api(fn, env, route) {
  const req = route.request();
  const headers = await req.allHeaders();
  for (const k of Object.keys(headers)) if (k.startsWith(':')) delete headers[k];
  const request = new Request(req.url(), { method: req.method(), headers, body: req.postDataBuffer() });
  const real = { log: console.log, warn: console.warn, error: console.error };
  Object.assign(console, { log: quiet, warn: quiet, error: quiet });
  try {
    const res = await fn.onRequestPost({ request, env, waitUntil: quiet });
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
  } finally {
    Object.assign(console, real);
  }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

async function openSite(browser, pack, { javaScript = true, blockFormScript = false, blockBotCheck = false, blockIntake = false, width = 390, colorScheme = 'light' } = {}) {
  const dir = path.join(PACKS_DIR, pack);
  const origin = new URL(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/<link rel="canonical" href="([^"]+)"/)[1]).origin;
  const context = await browser.newContext({ javaScriptEnabled: javaScript, viewport: { width, height: 800 }, colorScheme });
  context.setDefaultTimeout(8000);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === 'challenges.cloudflare.com') return blockBotCheck ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: FAKE_TURNSTILE });
    if (url.origin !== origin) return route.abort();
    // A blocker or a dropped connection takes the senior question file.
    if (blockIntake && url.pathname === '/assets/senior-intake.js') return route.abort();
    // The bug of 8 April 2026, on purpose: the page gets no working submit script.
    if (blockFormScript && url.pathname === '/assets/form-states.js') return route.abort();
    if (url.pathname === '/api/request-assistance') {
      serverPosts += 1;
      return api(requestFn, { ...GUARD_ENV, AIRTABLE_BASE_ID: 'app', AIRTABLE_TABLE_NAME: 'Leads', AIRTABLE_API_TOKEN: 'fake', RESEND_API_KEY: 'fake', LEAD_TO: 'test@example.test' }, route);
    }
    if (url.pathname === '/api/senior-lead') return api(seniorFn, world.env, route);
    if (url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    const body = fs.readFileSync(file);
    return route.fulfill({ contentType: TYPES[path.extname(file)] || 'application/octet-stream', body });
  });
  return { context, page: await context.newPage(), origin };
}

// ---- which pages ----
function shape(rel) {
  const parts = rel.split('/').slice(0, -1);
  if (!parts.length) return '(home)';
  if (parts[0] === 'states' && parts.length >= 2) return `states/*/${parts.slice(2).join('/')}`;
  if (parts.length === 2 && parts[1] === 'next-steps') return '*/next-steps';
  if (parts.length === 2 && parts[0] === 'guides') return 'guides/*';
  if (parts.length === 1 && /^assisted-living-/.test(parts[0])) return 'assisted-living-<city>';
  if (parts.length === 1 && /hospital|medical-center|regional-one|saint-francis/.test(parts[0])) return '<hospital>';
  if (parts.length === 1 && /-[a-z]{2}$/.test(parts[0])) return '<city>';
  return parts.join('/');
}
const KINDS = { request: /<form\b[^>]*\sid="request-assistance-form"/, home: /data-home-callback-form="true"/, senior: /<form id="senior-intake"/ };

function pageTypes(pack) {
  const dir = path.join(PACKS_DIR, pack);
  const found = new Map();
  for (const rel of fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(dir, rel), 'utf8');
    for (const [kind, re] of Object.entries(KINDS)) {
      const key = `${shape(rel)} ${kind}`;
      if (re.test(html) && !found.has(key)) found.set(key, { key, kind, url: `/${rel.replace(/index\.html$/, '')}` });
    }
  }
  return [...found.values()];
}

// ---- filling the forms ----
async function fillRequest(page, kind) {
  const form = page.locator(kind === 'home' ? '[data-home-callback-form="true"]' : '#request-assistance-form');
  await form.locator('[name="email"]').fill(EMAIL);
  const zip = form.locator('[name="zip"]');
  if (await zip.count()) await zip.fill(ZIP);
  for (const name of ['provider_type', 'service_needed']) {
    const select = form.locator(`select[name="${name}"]`);
    if (await select.count() && !(await select.inputValue())) await select.selectOption({ index: 1 });
  }
  await form.locator('[name="consent"]').check();
  return form;
}

async function walkSenior(page) {
  const form = page.locator('#senior-intake');
  let sent = false;
  const answer = page.waitForResponse((r) => r.url().endsWith('/api/senior-lead'), { timeout: 20000 });
  answer.then(() => { sent = true; }, () => {});
  for (let step = 0; step < 30 && !sent; step += 1) {
    await form.locator('.si-choice, .si-next, h2, h3').first().waitFor();
    for (const input of await form.locator('input:visible').all()) {
      const type = await input.getAttribute('type');
      if (type === 'checkbox') { await input.check(); continue; }
      if (type === 'radio' || (await input.inputValue())) continue;
      const value = type === 'email' ? EMAIL : type === 'tel' ? '901-555-0142' : (await input.getAttribute('inputmode')) === 'numeric' ? '38117' : 'TEST Person';
      await input.fill(value);
    }
    const next = form.locator('.si-next:visible:not([disabled])');
    const choice = form.locator('.si-choice:visible');
    if (await next.count()) await next.last().click();
    else if (await choice.count()) await choice.first().click();
    else break;
    await page.waitForTimeout(100);
  }
  return (await answer).json();
}

const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
test.after(() => browser.close());

const all = PACKS.map((pack) => ({ pack, types: pageTypes(pack) }));
assert.ok(all.every((p) => p.types.length), 'a pack has no page with a form; refusing to pass on nothing');

for (const { pack, types } of all) {
  for (const t of types) {
    test(`${pack} ${t.key}: filled and sent from ${t.url}`, async () => {
      const { context, page, origin } = await openSite(browser, pack);
      try {
        await page.goto(origin + t.url);
        if (t.kind === 'senior') {
          assert.equal((await walkSenior(page)).ok, true);
          return;
        }
        const before = stored.length;
        const form = await fillRequest(page, t.kind);
        await form.locator('button[type="submit"]').click();
        await page.getByText('We have your request').waitFor();
        assert.equal(stored.length, before + 1);
        assert.equal(new URL(page.url()).search, '', 'no typed detail in the address bar');
      } finally { await context.close(); }
    });

    if (t.kind === 'senior') continue;
    test(`${pack} ${t.key}: still sent when the page's submit script is missing`, async () => {
      const { context, page, origin } = await openSite(browser, pack, { blockFormScript: true, width: 320, colorScheme: 'dark' });
      try {
        await page.goto(origin + t.url);
        const before = stored.length;
        const posts = serverPosts;
        const form = await fillRequest(page, t.kind);
        await form.locator('button[type="submit"]').click();
        await page.getByRole('heading', { name: 'One last step' }).waitFor();
        assert.equal(stored.length, before, 'nothing stored before the bot check');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no sideways scroll at 320px');
        await page.getByRole('button', { name: 'Send my request' }).dblclick();
        await page.getByRole('heading', { name: 'We have your request' }).waitFor();
        assert.equal(stored.length, before + 1);
        assert.equal(serverPosts, posts + 2, 'a double tap sends once');
        assert.equal(new URL(page.url()).search, '');
      } finally { await context.close(); }
    });
  }
}

test('with JavaScript off the check page says it was not sent and gives the email address', async () => {
  const { context, page, origin } = await openSite(browser, 'pi_v1', { javaScript: false });
  try {
    await page.goto(`${origin}/request-assistance/`);
    const before = stored.length;
    const form = await fillRequest(page, 'request');
    await form.locator('button[type="submit"]').click();
    // getByText skips <noscript>, so read it as the element it is when scripts are off.
    const note = page.locator('noscript p');
    await note.waitFor();
    assert.match(await note.textContent(), /Your request has not been sent\. Please email/);
    assert.ok(await page.getByRole('link', { name: 'hello@theindustryguides.com' }).first().isVisible());
    assert.equal(stored.length, before);
  } finally { await context.close(); }
});

test('with the bot check blocked the check page says so and gives the email address', async () => {
  const { context, page, origin } = await openSite(browser, 'pi_v1', { blockFormScript: true, blockBotCheck: true });
  try {
    await page.goto(`${origin}/request-assistance/`);
    const before = stored.length;
    const form = await fillRequest(page, 'request');
    await form.locator('button[type="submit"]').click();
    await page.getByRole('button', { name: 'Send my request' }).click();
    await page.getByRole('alert').filter({ hasText: 'has not been sent. Please email hello@theindustryguides.com' }).waitFor();
    assert.equal(stored.length, before);
  } finally { await context.close(); }
});

test('every senior page type shows a contact line when the question file is blocked, and none when it loads', async () => {
  const types = pageTypes('senior_living_v1').filter((t) => t.kind === 'senior');
  assert.ok(types.length, 'no senior question page was built');
  for (const t of types) {
    for (const blockIntake of [true, false]) {
      const { context, page, origin } = await openSite(browser, 'senior_living_v1', { blockIntake, width: 320, colorScheme: 'dark' });
      try {
        await page.goto(`${origin}${t.url}`);
        const line = page.locator('#senior-intake').getByText('The questions could not load.');
        if (blockIntake) {
          await line.waitFor();
          assert.ok(await page.locator('#senior-intake a[href="mailto:hello@theindustryguides.com"]').isVisible(), t.url);
          assert.equal(await line.count(), 1, t.url);
        } else {
          await page.locator('#senior-intake .si-title').first().waitFor();
          assert.equal(await line.count(), 0, t.url);
        }
      } finally { await context.close(); }
    }
  }
});

// ---- the Memphis questions: nothing leaves the phone before Send ----
// Each path runs on its own throwaway store with the switch exactly as deployed.
const EVENT_KEYS = ['session', 'event', 'screen', 'page_kind', 'page_slug', 'src'];
const ALL_DAILY_TASKS = ['Bathing', 'Dressing', 'Getting in and out of bed or a chair', 'Taking medications', 'Walking or getting around'];
const HELLO = 'hello@theindustryguides.com';

async function intake(run) {
  const keep = globalThis.fetch;
  const my = makeWorld({ production: true }); // points globalThis.fetch at its own capture
  const url = pageTypes('senior_living_v1').find((t) => t.kind === 'senior').url;
  const { context, page, origin } = await openSite(browser, 'senior_living_v1', { width: 320 });
  const posts = [];
  page.on('request', (r) => { if (r.method() !== 'GET') posts.push({ path: new URL(r.url()).pathname, body: r.postData() || '' }); });
  await page.route('**/api/senior-lead', (route) => api({ onRequestPost: (c) => seniorLead(c, my.deps()) }, my.env, route));
  await page.route('**/api/senior-event', (route) => api({ onRequestPost: (c) => seniorEvent(c, my.deps()) }, my.env, route));
  const form = page.locator('#senior-intake');
  const tap = (name) => form.getByRole('button', { name }).first().click();
  const first = () => form.locator('.si-choice').first().click();
  const stored = () => my.env.SENIOR_DB.q('SELECT status FROM leads');
  const nothingSentYet = async (where) => {
    await page.waitForTimeout(600); // long enough for a post fired by the screen itself
    const stray = posts.filter((p) => p.path !== '/api/senior-event');
    assert.deepEqual(stray.map((p) => p.path), [], `${where}: a post before Send`);
    for (const p of posts) assert.deepEqual(Object.keys(JSON.parse(p.body)).filter((k) => !EVENT_KEYS.includes(k)), [], `${where}: a step count carried an answer`);
    assert.equal(stored().length, 0, `${where}: stored before Send`);
    assert.equal(my.sent.length, 0, `${where}: emailed before Send`);
  };
  const family = async ({ tasks = ['Bathing'], payer = 'Savings or income' } = {}) => {
    await tap(/^My parent/);
    await form.locator('input[inputmode="numeric"]').fill('38117');
    await tap('Anywhere in the Memphis area');
    for (const t of tasks) await tap(t);
    await tap('Next');
    await tap('No'); // no diagnosis
    await first(); // budget
    await tap(payer);
    await tap('Next');
    await first(); // timing
    await tap('See matching communities');
  };
  const contact = async () => {
    const name = form.getByLabel('Your name');
    await name.fill('TEST Person');
    await form.getByLabel('Phone').fill('901-555-0142');
    await form.locator('.si-check input').first().check();
  };
  try {
    await page.goto(`${origin}${url}`);
    await run({ page, form, tap, first, family, contact, nothingSentYet, stored, posts, my });
  } finally {
    await context.close();
    globalThis.fetch = keep;
  }
}

const sends = (posts) => posts.filter((p) => p.path === '/api/senior-lead').length;

test('a family that fits: nothing is posted, stored or emailed until Send', () => intake(async (w) => {
  await w.family();
  await w.form.getByRole('heading', { name: 'Communities that fit' }).waitFor();
  await w.nothingSentYet('results');
  await w.tap('Send me the ones that fit');
  await w.contact();
  await w.nothingSentYet('contact step');
  await w.tap('Send me the ones that fit');
  await w.form.getByText('TEST Person').or(w.form.getByRole('heading', { name: /Thank you|request/i })).first().waitFor();
  assert.equal(sends(w.posts), 1);
  assert.deepEqual(w.stored(), [{ status: 'received' }]);
}));

for (const [label, answers] of [['Medicaid only', { payer: 'Medicaid or TennCare' }], ['five daily tasks', { tasks: ALL_DAILY_TASKS }]]) {
  test(`${label}: the public services screen sends nothing until Ask a person to call me`, () => intake(async (w) => {
    await w.family(answers);
    await w.form.getByRole('heading', { name: 'Here is where to start' }).waitFor();
    assert.ok(await w.form.locator('.si-resources li').count() > 0, 'the public services are still listed');
    await w.nothingSentYet('public services screen');
    await w.tap('Ask a person to call me');
    await w.form.getByText('Please give a phone number or an email address.').waitFor();
    assert.deepEqual(w.stored(), [], 'an empty press stores nothing');
    assert.equal(w.my.sent.length, 0, 'an empty press emails no one');
    await w.contact();
    await w.tap('Ask a person to call me');
    await w.form.getByText('We have your request.').waitFor();
    assert.deepEqual(w.stored(), [{ status: 'unsellable' }]);
    assert.ok(w.my.sent.length > 0, 'our team is told');
  }));
}

for (const [label, payer, status] of [['a professional', 'Savings or income', 'received'], ['a professional, Medicaid', 'Medicaid or TennCare', 'unsellable']]) {
  test(`${label}: nothing is posted, stored or emailed until Send`, () => intake(async (w) => {
    await w.tap(/^Someone I care for professionally/);
    await w.first(); // care level
    await w.first(); // memory care
    await w.tap(payer);
    await w.tap('Next');
    await w.form.getByLabel('Work email').fill(EMAIL);
    for (const box of await w.form.locator('.si-check input').all()) await box.check();
    await w.nothingSentYet('work email step');
    await w.tap('Send me the ones that fit');
    await w.form.getByRole('heading', { name: /Thank you|request/i }).first().waitFor();
    assert.equal(sends(w.posts), 1);
    assert.deepEqual(w.stored(), [{ status }]);
  }));
}

test('offline, a failed server and a broken store all show our email address, and keep the answers', () => intake(async (w) => {
  await w.family({ payer: 'Medicaid or TennCare' });
  await w.contact();
  const error = w.form.locator('.si-error');
  const tries = [
    ['offline', (route) => route.abort('internetdisconnected')],
    ['server error', (route) => route.fulfill({ status: 500, body: 'error' })],
    ['broken store', (route) => api({ onRequestPost: (c) => seniorLead(c, w.my.deps()) }, { ...w.my.env, SENIOR_DB: { prepare() { throw new Error('store down'); }, batch() { throw new Error('store down'); } } }, route)]
  ];
  for (const [label, answer] of tries) {
    await w.page.route('**/api/senior-lead', answer, { times: 1 });
    await w.tap('Ask a person to call me');
    await w.form.locator('.si-next:not([disabled])').first().waitFor();
    await assert.doesNotReject(error.filter({ hasText: HELLO }).waitFor(), label);
    assert.equal(await w.form.getByLabel('Phone').inputValue(), '901-555-0142', label);
    await error.evaluate((e) => { e.textContent = ''; });
  }
  assert.deepEqual(w.stored(), []);
}));

// ---- what the person sees after Send (23 Dec 2026) ----
// Her words: "there is no state to let me know its workingo or its done and it worked".
const formSelector = (kind) => (kind === 'home' ? '[data-home-callback-form="true"]' : '#request-assistance-form');
const PI = pageTypes('pi_v1');
const STATE_PAGES = [
  PI.find((t) => t.kind === 'request' && t.url === '/request-assistance/'),
  PI.find((t) => t.kind === 'request' && t.key.startsWith('states/*/next-steps')),
  PI.find((t) => t.kind === 'home')
];
assert.ok(STATE_PAGES.every(Boolean), `request page, next-steps page and homepage forms must all be built: ${PI.map((t) => t.key)}`);

async function states(url, kind, answer, run, { width = 390, clock = false } = {}) {
  const { context, page, origin } = await openSite(browser, 'pi_v1', { width });
  try {
    if (clock) await page.clock.install();
    const posts = [];
    await page.route('**/api/request-assistance', (route) => { posts.push(route.request().postData()); return answer(route, posts.length); });
    await page.goto(origin + url);
    const sel = formSelector(kind);
    const panel = page.locator(`${sel} ~ .fs-panel`);
    assert.equal(await panel.count(), 1, 'the sent panel is on the page');
    assert.equal(await panel.isVisible(), false, 'and nobody sees it before sending');
    const button = page.locator(`${sel} button[type="submit"]`);
    const error = page.locator(`${sel} .fs-error`);
    const label = (await button.textContent()).trim();
    assert.equal(label, 'Send my request');
    await run({ page, sel, panel, button, error, label, posts });
  } finally { await context.close(); }
}

const json = (status, body) => (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// The page scrolls smoothly (styles.css), so a position is read once it has stopped moving.
async function restingY(locator) {
  let last = null;
  for (let i = 0; i < 40; i += 1) {
    const { y } = await locator.boundingBox();
    if (y === last) break;
    last = y;
    await new Promise((r) => setTimeout(r, 150));
  }
  return last;
}

for (const t of STATE_PAGES) {
  test(`${t.url}: says it is sending, sends once, says it worked, and offers the way back`, async () => {
    let release;
    const held = new Promise((r) => { release = r; });
    await states(t.url, t.kind, async (route) => { await held; return json(200, { ok: true })(route); }, async ({ page, sel, panel, button, label, posts }) => {
      await fillRequest(page, t.kind);
      await button.click();
      await page.locator(`${sel} button[aria-busy="true"]`).waitFor();
      assert.equal((await button.textContent()).trim(), 'Sending…');
      assert.equal(await button.isDisabled(), true);
      await button.click({ force: true });
      await page.locator(`${sel} [name="email"]`).press('Enter');
      await page.evaluate((s) => document.querySelector(s).requestSubmit(), sel);
      await page.waitForTimeout(500);
      assert.equal(posts.length, 1, 'one request leaves however often Send is pressed');
      assert.equal(await panel.isVisible(), false, 'nothing says it worked before the answer');
      release();
      await panel.waitFor();
      assert.equal(await page.locator(sel).isVisible(), false);
      assert.equal(await panel.getByRole('heading', { name: 'We have your request' }).isVisible(), true);
      assert.equal((await panel.locator('p').textContent()).trim(), 'A person will read it. To delete it, email hello@theindustryguides.com.');
      assert.equal(await panel.locator('svg').isVisible(), true);
      assert.equal(await panel.evaluate((p) => p === document.activeElement), true, 'focus moves to the answer');
      const box = { y: await restingY(panel) };
      assert.ok(box.y >= 0 && box.y < 800, `the answer is on screen, not at ${box.y}`);
      assert.equal(new URL(page.url()).search, '');
      await panel.getByRole('button', { name: 'Send another request' }).click();
      assert.equal(await page.locator(sel).isVisible(), true);
      assert.equal(await panel.isVisible(), false);
      assert.equal(await page.locator(`${sel} [name="email"]`).inputValue(), '');
      assert.equal((await button.textContent()).trim(), label);
      assert.equal(await button.isDisabled(), false);
      await page.reload();
      assert.equal(await panel.isVisible(), false, 'a reload never shows it as sent');
      assert.equal(posts.length, 1);
    });
  });

  test(`${t.url}: a refusal or a failure is never shown as sent, keeps what was typed, and is not sent again`, async () => {
    const answers = [
      ['a refusal with the server\'s own words', json(403, { ok: false, error: 'state_not_served', message: 'SERVER WORDS for this refusal.' }), 'SERVER WORDS for this refusal.'],
      ['a refusal with a code only', json(400, { ok: false, error: 'consent' }), 'Please tick the box so we can contact you'],
      ['a server error page', (route) => route.fulfill({ status: 500, contentType: 'text/html', body: '<h1>oops</h1>' }), 'Please try again later or email hello@theindustryguides.com.'],
      ['a 200 that is not an answer', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>hello</h1>' }), 'We could not confirm that your request was saved.'],
      ['a 200 that does not say ok', json(200, {}), 'We could not confirm that your request was saved.'],
      ['a refusal that says ok', json(500, { ok: true }), 'Please try again later or email hello@theindustryguides.com.'],
      ['a dropped connection', (route) => route.abort('internetdisconnected'), 'Please try again later or email hello@theindustryguides.com.']
    ];
    await states(t.url, t.kind, (route, n) => answers[n - 1][1](route), async ({ page, sel, panel, button, error, label, posts }) => {
      await fillRequest(page, t.kind);
      for (const [i, [what, , words]] of answers.entries()) {
        await button.click();
        await error.filter({ hasText: words }).waitFor();
        const shownAt = await restingY(error);
        assert.ok(shownAt >= 0 && shownAt < 760, `${what}: the reason is on screen, not at ${shownAt}`);
        assert.match(await error.textContent(), /Your request did not go through/, what);
        assert.equal(await error.locator('svg').isVisible(), true, what);
        assert.equal(await panel.isVisible(), false, what);
        assert.equal(await page.locator(sel).isVisible(), true, what);
        assert.equal(await page.locator(`${sel} [name="email"]`).inputValue(), EMAIL, what);
        assert.equal(await page.locator(`${sel} [name="consent"]`).isChecked(), true, what);
        assert.equal(await button.isDisabled(), false, what);
        assert.equal((await button.textContent()).trim(), label, what);
        const [e, b] = [await error.boundingBox(), await button.boundingBox()];
        assert.ok(e.y < b.y && b.y - (e.y + e.height) < 80, `${what}: the reason sits by the button`);
        assert.equal(posts.length, i + 1, `${what}: nothing is sent again by itself`);
      }
    });
  });
}

test('no answer in twenty seconds says so, lets go of the button and sends nothing more', async () => {
  const t = STATE_PAGES[0];
  await states(t.url, t.kind, () => {}, async ({ page, sel, panel, button, error, label, posts }) => {
    await fillRequest(page, t.kind);
    await button.click();
    await page.waitForTimeout(500);
    await page.clock.fastForward(17000);
    assert.equal((await button.textContent()).trim(), 'Sending…', 'still waiting before twenty seconds');
    await page.clock.fastForward(4000);
    await error.filter({ hasText: 'No answer came back, so we cannot confirm it arrived.' }).waitFor();
    assert.equal(await panel.isVisible(), false);
    assert.equal(await button.isDisabled(), false);
    assert.equal((await button.textContent()).trim(), label);
    assert.equal(await page.locator(`${sel} [name="email"]`).inputValue(), EMAIL);
    await page.clock.fastForward(120000);
    assert.equal(posts.length, 1);
  }, { clock: true });
});

test('a page brought back by the Back button mid-send is not left stuck on Sending', async () => {
  const t = STATE_PAGES[0];
  await states(t.url, t.kind, () => {}, async ({ page, button, error, label }) => {
    await fillRequest(page, t.kind);
    await button.click();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await error.filter({ hasText: 'No answer came back' }).waitFor();
    assert.equal(await button.isDisabled(), false);
    assert.equal((await button.textContent()).trim(), label);
  });
});

// The consent box sits beside its words, nothing typed is under 16px (phones zoom), and the
// next-steps form is styled like the request page it copies.
test('every request form on every site: box beside its words, 44px to tap, 16px fields, no sideways scroll', async () => {
  let checked = 0;
  for (const { pack, types } of all) {
    for (const t of types.filter((x) => x.kind !== 'senior')) {
      for (const width of [320, 390, 1280]) {
        const { context, page, origin } = await openSite(browser, pack, { width });
        try {
          await page.goto(origin + t.url);
          const where = `${pack} ${t.url} at ${width}`;
          const m = await page.evaluate((sel) => {
            const form = document.querySelector(sel);
            const box = form.querySelector('[name="consent"]');
            const label = box.closest('label');
            const range = document.createRange();
            range.setStartAfter(box);
            range.setEnd(label, label.childNodes.length);
            const words = [...range.getClientRects()].find((r) => r.width > 20);
            const b = box.getBoundingClientRect();
            const small = [...form.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]), select, textarea')]
              .filter((el) => el.offsetParent && parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.name);
            const zip = form.querySelector('[name="zip"]');
            const note = form.querySelector('[data-request-note]');
            return {
              box: { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width },
              words: words && { left: words.left, top: words.top, bottom: words.bottom },
              tap: label.getBoundingClientRect().height,
              small,
              gap: zip && note ? note.getBoundingClientRect().top - zip.getBoundingClientRect().bottom : null,
              zipStar: zip && zip.required && form.id === 'request-assistance-form' ? zip.closest('label').textContent.includes('*') : null,
              sideways: document.documentElement.scrollWidth > window.innerWidth
            };
          }, formSelector(t.kind));
          assert.ok(m.words, `${where}: the consent words`);
          assert.ok(m.box.width >= 18 && m.box.width <= 28, `${where}: the box is a box, ${m.box.width}px wide`);
          assert.ok(m.words.left >= m.box.right && m.words.left - m.box.right < 32, `${where}: words beside the box, gap ${m.words.left - m.box.right}`);
          assert.ok(m.words.top < m.box.bottom && m.words.bottom > m.box.top, `${where}: words on the same line as the box`);
          assert.ok(m.tap >= 44, `${where}: ${m.tap}px to tap`);
          assert.deepEqual(m.small, [], `${where}: fields under 16px`);
          if (m.gap !== null) assert.ok(m.gap >= 8, `${where}: ${m.gap}px under the ZIP field`);
          assert.equal(m.sideways, false, `${where}: sideways scroll`);
          assert.notEqual(m.zipStar, false, `${where}: a required ZIP with no asterisk on its title`);
          checked += 1;
        } finally { await context.close(); }
      }
    }
  }
  assert.ok(checked >= 36, `only ${checked} form views checked`);
});

test('the next-steps form looks like the request page form', async () => {
  const looks = [];
  for (const t of STATE_PAGES.slice(0, 2)) {
    const { context, page, origin } = await openSite(browser, 'pi_v1', { width: 390 });
    try {
      await page.goto(origin + t.url);
      looks.push(await page.evaluate(() => Object.fromEntries(['select', 'input[name="email"]', 'button[type="submit"]'].map((s) => {
        const c = getComputedStyle(document.querySelector(`#request-assistance-form ${s}`));
        return [s, [c.fontSize, c.borderRadius, c.borderTopWidth, c.paddingTop, c.paddingLeft, c.backgroundColor, c.display].join(' ')];
      }))));
    } finally { await context.close(); }
  }
  assert.deepEqual(looks[1], looks[0]);
});

// ---- the Memphis questions after Send ----
test('the Memphis questions say they are sending, send once, and end on a marked done screen', () => intake(async (w) => {
  let release;
  const held = new Promise((r) => { release = r; });
  let count = 0;
  await w.page.route('**/api/senior-lead', async (route) => {
    count += 1;
    await held;
    return api({ onRequestPost: (c) => seniorLead(c, w.my.deps()) }, w.my.env, route);
  });
  await w.family({ payer: 'Medicaid or TennCare' });
  await w.contact();
  await w.tap('Ask a person to call me');
  const button = w.form.locator('.si-next[aria-busy="true"]');
  await button.waitFor();
  assert.equal((await button.textContent()).trim(), 'Sending…');
  assert.equal(await button.isDisabled(), true);
  assert.equal(await w.form.locator('.si-back').isDisabled(), true, 'Back waits with it');
  await button.click({ force: true });
  await w.page.waitForTimeout(300);
  assert.equal(count, 1);
  assert.equal(await w.form.locator('.si-done-icon').count(), 0);
  release();
  await w.form.getByText('We have your request.').waitFor();
  assert.equal(await w.form.locator('.si-done-icon').isVisible(), true);
  const icon = { y: await restingY(w.form.locator('.si-done-icon')) };
  assert.ok(icon.y >= 0 && icon.y < 800, `the done screen is in view, not at ${icon.y}`);
}));

test('the Memphis questions give up after twenty seconds and keep the answers', () => intake(async (w) => {
  let count = 0;
  await w.page.route('**/api/senior-lead', () => { count += 1; });
  await w.family({ payer: 'Medicaid or TennCare' });
  await w.contact();
  await w.page.clock.install();
  await w.tap('Ask a person to call me');
  await w.page.waitForTimeout(300);
  await w.page.clock.fastForward(21000);
  await w.form.locator('.si-error').filter({ hasText: 'No answer came back' }).waitFor();
  assert.equal(await w.form.getByLabel('Phone').inputValue(), '901-555-0142');
  assert.equal(await w.form.locator('.si-next:not([disabled])').count(), 1);
  assert.equal(await w.form.locator('.si-done-icon').count(), 0);
  assert.equal(count, 1);
}));
