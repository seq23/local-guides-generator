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

async function openSite(browser, pack, { javaScript = true, stripSubmitScript = false, blockBotCheck = false, width = 390, colorScheme = 'light' } = {}) {
  const dir = path.join(PACKS_DIR, pack);
  const origin = new URL(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/<link rel="canonical" href="([^"]+)"/)[1]).origin;
  const context = await browser.newContext({ javaScriptEnabled: javaScript, viewport: { width, height: 800 }, colorScheme });
  context.setDefaultTimeout(8000);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === 'challenges.cloudflare.com') return blockBotCheck ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: FAKE_TURNSTILE });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/request-assistance') {
      serverPosts += 1;
      return api(requestFn, { ...GUARD_ENV, AIRTABLE_BASE_ID: 'app', AIRTABLE_TABLE_NAME: 'Leads', AIRTABLE_API_TOKEN: 'fake', RESEND_API_KEY: 'fake', LEAD_TO: 'test@example.test' }, route);
    }
    if (url.pathname === '/api/senior-lead') return api(seniorFn, world.env, route);
    if (url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    let body = fs.readFileSync(file);
    // The bug of 8 April 2026, on purpose: the page arrives without its submit script.
    if (stripSubmitScript && file.endsWith('.html')) body = String(body).replace(/<script>((?!<\/script>)[^])*?\/api\/request-assistance((?!<\/script>)[^])*?<\/script>/g, '');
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
      const { context, page, origin } = await openSite(browser, pack, { stripSubmitScript: true, width: 320, colorScheme: 'dark' });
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
  const { context, page, origin } = await openSite(browser, 'pi_v1', { stripSubmitScript: true, blockBotCheck: true });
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
