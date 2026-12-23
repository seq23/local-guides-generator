// The guide sites' request forms: the request limit by ZIP on two sites, and the
// privacy and consent sentences the sites publish (safety texts, pinned verbatim).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadRequestAssistance, GUARD_ENV, GUARD_HEADERS, withSiteverify } from './load_endpoint.mjs';

const require = createRequire(import.meta.url);
const { requireZip } = require('../../scripts/lib/site_lead_form.js');
const read = (p) => JSON.parse(fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')).main_html;

test('the ZIP limit: edges of each range, on the two sites only', async () => {
  const { stateStop } = await loadRequestAssistance('ra-stop-');
  for (const site of ['neuro', 'trt']) {
    for (const zip of ['98000', '99499', '88900', '89899', '06000', '06389', '06391', '06999', '06001-1234']) {
      assert.equal(stateStop(site, zip)?.error, 'state_not_served', `${site} ${zip}`);
    }
    for (const zip of ['97999', '99500', '88899', '89900', '05999', '07000', '06390']) assert.equal(stateStop(site, zip), null, `${site} ${zip}`);
    assert.equal(stateStop(site, '')?.error, 'zip_required');
  }
  for (const site of ['pi', 'dentistry', 'uscis_medical', 'senior_living']) {
    assert.equal(stateStop(site, '98101'), null, site);
    assert.equal(stateStop(site, ''), null, site);
  }
});

async function post(host, extra) {
  const mod = await loadRequestAssistance('ra-stop-post-');
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = withSiteverify(async (url) => { sent.push(String(url)); return new Response(JSON.stringify({ id: 'x', records: [{ id: 'rec' }] })); });
  try {
    const request = new Request(`https://${host}/api/request-assistance`, { method: 'POST', headers: { 'content-type': 'application/json', ...GUARD_HEADERS },
      body: JSON.stringify({ provider_type: 'Personal Injury Attorney', email: 'test@example.test', consent: 'yes', ...extra }) });
    const res = await mod.onRequestPost({ request, env: { ...GUARD_ENV, AIRTABLE_BASE_ID: 'app-test', AIRTABLE_TABLE_NAME: 'Leads', AIRTABLE_API_TOKEN: 'fake', RESEND_API_KEY: 'fake', LEAD_TO_EMAIL: 'to@example.test', LEAD_FROM_EMAIL: 'from@example.test' } });
    return { status: res.status, body: await res.json(), sent };
  } finally { globalThis.fetch = original; }
}

test('a stopped request is refused by the server with nothing stored or sent', async () => {
  for (const host of ['neuroevalguides.com', 'hormonesivhair.com']) {
    const stopped = await post(host, { zip: '98101' });
    assert.equal(stopped.status, 403, host);
    assert.equal(stopped.body.message, "We can't take requests from your state yet. You can still use the guide and contact a provider directly.");
    assert.deepEqual(stopped.sent, [], host);
    const none = await post(host, {});
    assert.equal(none.status, 400, host);
    assert.equal(none.body.error, 'zip_required');
    assert.deepEqual(none.sent, [], host);
    const open = await post(host, { zip: '78701' });
    assert.equal(open.status, 200, host);
    assert.ok(open.sent.length > 0, host);
  }
  const other = await post('theaccidentguides.com', { zip: '98101' });
  assert.equal(other.status, 200);
  assert.ok(other.sent.length > 0);
});

test('the two sites ask for a ZIP on the request page; a lost anchor fails the build', () => {
  const page = read('data/global_pages/request-assistance.json');
  for (const site of ['neuro', 'trt']) {
    const out = requireZip(page, site);
    assert.match(out, /name="zip" required /);
    assert.doesNotMatch(out, /ZIP code \(optional\)/);
  }
  assert.equal(requireZip(page, 'pi'), page);
  assert.throws(() => requireZip(page.replace('name="zip" inputmode', 'name="zip" data-x inputmode'), 'neuro'), /lost/);
});

test('published privacy, contact and form sentences', () => {
  const five = read('data/global_pages/privacy.json');
  const senior = read('data/page_sets/examples/senior_living_global_pages/privacy.json');
  for (const s of ['We give your details to a provider only if you say yes to that provider first.', 'We don\'t have an automatic delete date yet.', 'Effective December 23, 2026']) assert.ok(five.includes(s), s);
  for (const s of ['We do not share it with any community, and we do not sell it.', 'No community receives your name, contact details or care needs from us.', 'We do not have an automatic delete date yet.', 'Effective December 23, 2026']) assert.ok(senior.includes(s), s);
  const form = read('data/global_pages/request-assistance.json');
  for (const s of ['Your request is saved and read by our team. We ask you before we give your details to a provider.', 'Email or call me about this request.']) assert.ok(form.includes(s), s);
});

test('no heading or button promises a match; each says a request is sent', () => {
  const bubble = fs.readFileSync(new URL('../../templates/partials/connection_bubble.html', import.meta.url), 'utf8');
  assert.ok(bubble.includes('>Send a Request</a>'));
  assert.ok(read('data/global_pages/request-assistance.json').includes('Send a request without a long intake.'));
  assert.ok(read('data/page_sets/examples/senior_living_global_pages/request-assistance.json').includes('Ask about senior living communities'));
});

// Seen on a phone preview: the site's own colours made these unreadable in dark mode.
test('the senior form heading and consent words take the form text colour', () => {
  const css = fs.readFileSync(new URL('../../assets/senior-intake.css', import.meta.url), 'utf8');
  for (const part of ['.si-title', '.si-count', '.si-cta h3', '.si-consent-note', '.si-consent-note strong']) {
    const rules = css.split('}').filter((r) => r.split('{')[0].includes(`#senior-intake ${part},`) || r.split('{')[0].trim().endsWith(`#senior-intake ${part}`));
    assert.ok(rules.some((r) => /\bcolor:\s*var\(--si-ink\)/.test(r)), `${part} sets no form text colour`);
  }
});

// The request page heading sits on a dark panel, and the site colours h1 dark.
test('the request page headings are white on their dark panel', () => {
  for (const tag of ['h1', 'h3']) {
    const rules = Array.from(read('data/global_pages/request-assistance.json').matchAll(new RegExp(`\\.ra-hero ${tag}\\{([^}]*)\\}`, 'g')));
    assert.ok(rules.some((r) => /(^|[;\n])\s*color:#fff;/.test(r[1])), tag);
  }
});

test('pages use the words the form uses, and the neuro offer says a family agrees first', () => {
  const source = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  assert.ok(source('scripts/lib/homepage_v2.js').includes('>Start your request</button>'));
  assert.doesNotMatch(source('scripts/lib/homepage_v2.js'), />Request a callback</);
  assert.doesNotMatch(source('scripts/build_city_sites.js'), /callback path/i);
  const neuro = source('scripts/lib/neuro_services.js');
  assert.ok(neuro.includes('A request reaches you only once the family says yes to you'));
  assert.doesNotMatch(neuro, /request we forward to you/);
});

test('the senior site sells nothing: its provider page needs no price and must show none', () => {
  const contract = require('../../scripts/validation/internal_text_contract.js');
  const check = (pageSetFile, main) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'free-site-'));
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist', 'for-providers'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'site.json'), JSON.stringify({ pageSetFile }));
    fs.writeFileSync(path.join(root, 'dist', 'for-providers', 'index.html'), main);
    try { contract.run({ repoRoot: root }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  };
  const senior = 'data/page_sets/examples/senior_living_v1.json';
  const free = '<main><section><h1>Correct a listing or add your community</h1></section></main>';
  check(senior, free);
  assert.throws(() => check(senior, free.replace('</section>', '<p>$249 a month</p></section>')), /carries a price/);
  assert.throws(() => check('data/page_sets/examples/pi_v1.json', free), /monthly price/);
});

test('only the privacy page, in that one sentence, may name who stores a request', () => {
  const contract = require('../../scripts/validation/internal_text_contract.js');
  const said = 'Companies that run our website, database and email store or carry it for us: Cloudflare, Airtable, Resend and our email provider.';
  const check = (pages) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'internal-text-'));
    const all = { 'for-providers/index.html': '<main><section><h1>Listing for $99 a month</h1></section></main>', ...pages };
    for (const [rel, html] of Object.entries(all)) {
      fs.mkdirSync(path.dirname(path.join(root, 'dist', rel)), { recursive: true });
      fs.writeFileSync(path.join(root, 'dist', rel), html);
    }
    try { contract.run({ repoRoot: root }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  };
  check({ 'privacy/index.html': `<main><p>${said}</p></main>` });
  assert.throws(() => check({ 'privacy/index.html': `<main><p>${said}</p><p>Saved to the Airtable base.</p></main>` }), /system name/);
  assert.throws(() => check({ 'about/index.html': `<main><p>${said}</p></main>` }), /about.index\.html: system name/);
  assert.throws(() => check({ 'guides/privacy/index.html': `<main><p>${said}</p></main>` }), /system name/);
  // The whole approved sentence, once: not the word, and not a sentence that only starts the same.
  assert.throws(() => check({ 'privacy/index.html': `<main><p>${said}</p><p>${said}</p></main>` }), /system name/);
  assert.throws(() => check({ 'privacy/index.html': `<main><p>${said.replace('Resend', 'Resend, the Airtable team')}</p></main>` }), /system name/);
  assert.throws(() => check({ 'privacy/index.html': `<main><p>${said}</p><p>Posted to /api/request-assistance by hand.</p></main>` }), /system name/);
  // Every other rule still reads that page.
  assert.throws(() => check({ 'privacy/index.html': `<main><p>${said}</p><p>Primary action</p></main>` }), /page layout label/);
});

test('the two ZIP-limited request pages say the ZIP is required and why, never optional', async () => {
  const fs = await import('node:fs');
  const { createRequire } = await import('node:module');
  const { requireZip } = createRequire(import.meta.url)('../../scripts/lib/site_lead_form.js');
  const page = JSON.parse(fs.readFileSync(new URL('../../data/global_pages/request-assistance.json', import.meta.url))).main_html;
  for (const site of ['neuro', 'trt']) {
    const html = requireZip(page, site);
    assert.doesNotMatch(html, /optional ZIP|ZIP code \(optional\)|ZIP context|phone number or ZIP code only if/i, site);
    assert.match(html, /Required: we can't serve some states yet/, site);
    assert.match(html, /name="zip" required/, site);
  }
  // The other four take any ZIP or none, and keep saying so.
  for (const site of ['pi', 'dentistry', 'uscis_medical', 'senior_living']) assert.equal(requireZip(page, site), page, site);
});
