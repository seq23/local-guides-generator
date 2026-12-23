// The guide sites' request forms: the request limit by ZIP on two sites, and the
// privacy and consent sentences the sites publish (safety texts, pinned verbatim).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  for (const s of ['Nobody outside our team and the companies that run our website, database and email, until you confirm.', 'with up to five communities that may fit', 'We don\'t have an automatic delete date yet.', 'Effective December 23, 2026']) assert.ok(senior.includes(s), s);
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
  for (const part of ['.si-title', '.si-consent-note', '.si-consent-note strong']) {
    const rules = css.split('}').filter((r) => r.split('{')[0].includes(`#senior-intake ${part},`) || r.split('{')[0].trim().endsWith(`#senior-intake ${part}`));
    assert.ok(rules.some((r) => /\bcolor:\s*var\(--si-ink\)/.test(r)), `${part} sets no form text colour`);
  }
});
