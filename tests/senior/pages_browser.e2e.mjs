// Every Memphis town, memory care, assisted living and hospital page, opened in a
// real browser at 320 and 390 px, light and dark (23 Dec 2026).
//   LKG_KEEP_PACK_DISTS=/tmp/packs node scripts/build_all_packs.js
//   LKG_KEEP_PACK_DISTS=/tmp/packs node --test tests/senior/pages_browser.e2e.mjs
// SHOTS_DIR, when set, receives full-page pictures of four page types.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PACKS_DIR = process.env.LKG_KEEP_PACK_DISTS;
const DIR = PACKS_DIR && path.join(PACKS_DIR, 'senior_living_v1');
assert.ok(DIR && fs.existsSync(path.join(DIR, 'index.html')), 'set LKG_KEEP_PACK_DISTS to the folder build_all_packs.js filled; refusing to pass on nothing');
const SHOTS = process.env.SHOTS_DIR;
const CITIES = JSON.parse(fs.readFileSync('data/page_sets/examples/cities_senior_living_v1.json', 'utf8'));
const PICTURED = ['bartlett-tn', 'atoka-tn', 'memory-care-bartlett-tn', 'regional-one-health'];
const ORIGIN = 'https://pages.test';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

async function serve(route) {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) return route.abort();
  if (url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
  let file = path.join(DIR, decodeURIComponent(url.pathname));
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({ contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
}

function look(width) {
  const out = [];
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const doc = document.documentElement;
  if (doc.scrollWidth > width) out.push('the page scrolls sideways: ' + doc.scrollWidth + ' px wide');
  const facts = document.querySelector('[data-senior-facts]');
  if (!shown(facts)) out.push('no visible local facts');
  else {
    if (!/read \d{1,2} [A-Z][a-z]+ \d{4}/i.test(facts.innerText)) out.push('local facts show no read date');
    if (!facts.querySelector('a[href^="https://"]')) out.push('local facts link no source');
  }
  for (const warning of document.querySelectorAll('[data-cms-warning]')) {
    const boxes = [...warning.getClientRects()];
    if (!shown(warning) || boxes.some((r) => r.left < -1 || r.right > width + 1)) { out.push('a federal warning is hidden or cut off'); break; }
  }
  const form = document.querySelector('form#senior-intake');
  if (!shown(form)) out.push('no visible request form');
  else if (form.closest('[hidden],[inert],[aria-hidden="true"]')) out.push('the request form is hidden or inert');
  if (document.querySelector('[data-llm-bait], .fanout-query-cluster')) out.push('a search-phrase list is still on the page');
  return out;
}

const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
test.after(() => browser.close());

for (const width of [320, 390]) {
  for (const colorScheme of ['light', 'dark']) {
    test(`all ${CITIES.length} Memphis local pages at ${width} px, ${colorScheme}`, async () => {
      assert.equal(CITIES.length, 84, 'the page set changed size; check this walk still covers it');
      const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme });
      await context.route('**/*', serve);
      const page = await context.newPage();
      const problems = [];
      for (const c of CITIES) {
        const res = await page.goto(`${ORIGIN}/${c.slug}/`);
        if (res.status() !== 200) { problems.push(`${c.slug}: status ${res.status()}`); continue; }
        for (const p of await page.evaluate(look, width)) problems.push(`${c.slug}: ${p}`);
        if (c.kind === 'hospital' && !(await page.locator('[data-senior-discharge]').isVisible())) problems.push(`${c.slug}: no list of what to ask before discharge`);
        if (SHOTS && PICTURED.includes(c.slug)) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-${width}-${colorScheme}.png`), fullPage: true });
      }
      await context.close();
      assert.deepEqual(problems, []);
    });
  }
}

// The walk above is worth nothing unless it can fail, so it is run on broken pages.
test('the walk reports each fault it looks for, and nothing on a sound page', async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const page = await context.newPage();
  const see = async (body) => {
    await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body>${body}</body>`);
    return page.evaluate(look, 320);
  };
  const facts = '<section data-senior-facts>Local facts, read 23 December 2026 <a href="https://example.gov/">source</a></section>';
  const form = '<form id="senior-intake"><button>Send</button></form>';
  assert.deepEqual(await see(facts + form), []);
  assert.deepEqual(await see(form), ['no visible local facts']);
  assert.deepEqual(await see('<section data-senior-facts>Local facts</section>' + form), ['local facts show no read date', 'local facts link no source']);
  assert.deepEqual(await see(facts), ['no visible request form']);
  assert.deepEqual(await see(facts + `<div hidden>${form}</div>`), ['no visible request form']);
  assert.deepEqual(await see(facts + `<div inert>${form}</div>`), ['the request form is hidden or inert']);
  assert.deepEqual(await see(facts + form + '<details class="fanout-query-cluster"></details>'), ['a search-phrase list is still on the page']);
  assert.match((await see(facts + form + '<div style="width:400px">wide</div>'))[0], /^the page scrolls sideways/);
  const long = '<strong data-cms-warning="flag">Federal warning: a line long enough that it cannot fit across a phone when it may not wrap</strong>';
  assert.deepEqual(await see(facts + form + `<div>${long}</div>`), []);
  assert.deepEqual(await see(facts + form + `<div style="overflow:hidden;white-space:nowrap">${long}</div>`), ['a federal warning is hidden or cut off']);
  await context.close();
});

test('every page named for a picture is one of the pages walked', () => {
  for (const slug of PICTURED) assert.ok(CITIES.some((c) => c.slug === slug), slug);
});
