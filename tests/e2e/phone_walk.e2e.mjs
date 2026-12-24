// The phone walk of all six guide sites, in a real browser, on the built files (job 4 of the
// Christmas blitz, 23 Dec 2026). For each site, at 320 and 390 px, light and dark: the home page, a
// state page, a town page (it lists the providers), an article, the page for providers, the privacy
// page and the request form, filled up to Send and NEVER sent.
//
// Per page: no sideways scroll, no console or page error, no failed request, no broken picture, every
// internal link and #anchor lands, nothing is fetched from a host the privacy page does not name, the
// words are readable (contrast) in both colour schemes, fields do not make a phone zoom, and the
// page is quick and small. On the form: the Send button is visible, enabled, inside the screen and not
// covered, and not one POST left the browser.
//
//   LKG_KEEP_PACK_DISTS=/tmp/packs node scripts/build_all_packs.js
//   LKG_KEEP_PACK_DISTS=/tmp/packs node --test tests/e2e/phone_walk.e2e.mjs
//   (PW_CHANNEL=chrome uses the installed Chrome instead of Playwright's Chromium.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PACKS_DIR = process.env.LKG_KEEP_PACK_DISTS;
assert.ok(PACKS_DIR && fs.existsSync(PACKS_DIR), 'set LKG_KEEP_PACK_DISTS to the folder build_all_packs.js filled; refusing to pass on nothing');
const SHOTS = process.env.SHOTS_DIR;
const ORIGIN = 'https://walk.test';
const EMAIL = 'TEST-walk@example.com';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

// The only other hosts a page may ask, each with the word the privacy page must say about it.
const THIRD_PARTY = {
  'fonts.googleapis.com': 'google',
  'fonts.gstatic.com': 'google',
  'challenges.cloudflare.com': 'cloudflare',
};
// Speed, measured on the built file served from this machine, so the margin is wide: a page that
// is slower or heavier than this is broken, not near the line.
const BUDGET = { domContentLoadedMs: 3000, ownBytes: 1.5 * 1024 * 1024, requests: 60 };

const GENERIC = (state, city, guide) => ({
  form: '/request-assistance/',
  pages: ['/', state, city, guide, '/for-providers/', '/privacy/', '/request-assistance/'],
});
const SITES = {
  dentistry_v1: GENERIC('/states/ca/', '/atlanta-ga/', '/guides/medicare-dental-coverage/'),
  pi_v1: GENERIC('/states/al/', '/denver-co/', '/guides/spinal-cord-injury/'),
  trt_v1: GENERIC('/states/al/', '/honolulu-hi/', '/guides/peptide-clinic-near-me/'),
  neuro_v1: GENERIC('/states/al/', '/honolulu-hi/', '/guides/neuropsych-testing-cost-by-state/'),
  uscis_medical_v1: GENERIC('/states/al/', '/hartford-ct/', '/guides/uscis-vaccination-requirements/'),
  senior_living_v1: {
    senior: '/regional-one-health/',
    pages: ['/', '/states/ms/', '/bartlett-tn/', '/guides/when-the-money-runs-out-tenncare-choices/', '/assisted-living-bartlett-tn/', '/regional-one-health/', '/memphis-va-medical-center/', '/privacy/'],
  },
};

// ---- what is checked on a loaded page; runs inside the browser ----
function look(width) {
  const out = [];
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const doc = document.documentElement;
  if (doc.scrollWidth > width) out.push('the page scrolls sideways: ' + doc.scrollWidth + ' px wide on a ' + width + ' px screen');
  if (document.body && document.body.scrollWidth > width) out.push('the body scrolls sideways: ' + document.body.scrollWidth + ' px');
  if (!document.title.trim()) out.push('no page title');
  if (!document.querySelector('meta[name="viewport"]')) out.push('no viewport tag');
  if (document.querySelectorAll('h1').length !== 1) out.push(document.querySelectorAll('h1').length + ' h1 headings, not 1');
  if (!(document.body.innerText || '').trim()) out.push('the page is empty');

  // Pictures, after the page was scrolled to the end so lazy ones have loaded.
  for (const img of document.querySelectorAll('img')) {
    if (img.complete && img.naturalWidth === 0 && shown(img)) out.push('a broken picture: ' + (img.getAttribute('src') || '').slice(0, 80));
    if (shown(img) && !img.hasAttribute('alt')) out.push('a picture with no alt: ' + (img.getAttribute('src') || '').slice(0, 60));
  }
  // Links that go nowhere, and anchors with no target.
  for (const a of document.querySelectorAll('a')) {
    const href = a.getAttribute('href');
    if (href === null || href.trim() === '' || /^javascript:/i.test(href)) { out.push('a link that goes nowhere: "' + (a.textContent || '').trim().slice(0, 40) + '"'); continue; }
    if (href.startsWith('#') && href.length > 1 && !document.getElementById(decodeURIComponent(href.slice(1)))) out.push('an anchor with no target: ' + href);
    if (a.target === '_blank' && !/noopener|noreferrer/.test(a.rel)) out.push('an outside link opens a tab without noopener: ' + href.slice(0, 60));
    if (/^mailto:\s*$/i.test(href) || /^tel:\s*$/i.test(href)) out.push('an empty ' + href.slice(0, 4) + ' link');
  }
  // Fields: a phone zooms into any field under 16 px, and a thumb needs 40 px.
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')) {
    if (!shown(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.fontSize) < 16) out.push('a field under 16 px makes a phone zoom: ' + (el.name || el.id || el.type) + ' at ' + cs.fontSize);
    if (el.getBoundingClientRect().height < 40) out.push('a field under 40 px tall: ' + (el.name || el.id || el.type) + ' at ' + Math.round(el.getBoundingClientRect().height) + ' px');
  }
  for (const el of document.querySelectorAll('button, input[type=submit]')) {
    if (shown(el) && el.getBoundingClientRect().height < 40) out.push('a button under 40 px tall: "' + (el.textContent || el.value || '').trim().slice(0, 30) + '" at ' + Math.round(el.getBoundingClientRect().height) + ' px');
  }
  // A finger needs 44 px: every link in the footer is a tap target (seq-bin scroll check: under 33 px fails).
  for (const el of document.querySelectorAll('footer a[href]')) {
    if (shown(el) && el.getBoundingClientRect().height < 44) out.push('a footer link under 44 px tall: "' + (el.textContent || '').trim().slice(0, 30) + '" at ' + Math.round(el.getBoundingClientRect().height) + ' px');
  }
  // Words a person can read, in this colour scheme.
  const rgba = (c) => {
    let m = /^rgba?\(([^)]+)\)$/.exec(c);
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = /^color\(srgb ([^)]+)\)$/.exec(c);
    if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    return null;
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const background = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null; // a picture or gradient: cannot be judged here
      const c = rgba(cs.backgroundColor);
      if (!c) return null;
      if (c.a > 0) layers.push(c);
      if (c.a === 1) break;
    }
    if (!layers.length || layers[layers.length - 1].a < 1) return null;
    return layers.reduceRight((under, top) => over(top, under));
  };
  const weak = [];
  let looked = 0;
  for (const el of document.querySelectorAll('h1,h2,h3,p,li,a,label,button,td,th,span,summary,dt,dd,small,strong,em')) {
    if (looked >= 500 || weak.length >= 3) break;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    if (!own || !shown(el) || el.closest('[disabled],[aria-hidden="true"],[hidden]')) continue;
    const cs = getComputedStyle(el);
    if (cs.opacity === '0' || parseFloat(cs.fontSize) === 0) continue;
    const fg = rgba(cs.color), bg = background(el);
    if (!fg || !bg) continue;
    looked += 1;
    const text = over(fg, bg);
    const [hi, lo] = [lum(text), lum(bg)].sort((x, y) => y - x);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight, 10) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio < need) weak.push('"' + own.slice(0, 30) + '" is ' + ratio.toFixed(2) + ':1 (needs ' + need + ')');
  }
  for (const w of weak) out.push('hard to read: ' + w);
  return out;
}

// ---- the form: everything a person does up to Send ----
async function sendButtonProblems(page, button, width) {
  const out = [];
  await button.scrollIntoViewIfNeeded();
  if (!(await button.isVisible())) return ['the Send button is not visible'];
  if (!(await button.isEnabled())) out.push('the Send button is disabled');
  const box = await button.boundingBox();
  if (!box || box.x < 0 || box.x + box.width > width + 1) out.push('the Send button is cut off at the side');
  const covered = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(hit === el || el.contains(hit));
  });
  if (covered) out.push('something covers the Send button');
  return out;
}

async function fillGeneric(page, width) {
  const form = page.locator('#request-assistance-form');
  const problems = [];
  if (!(await form.isVisible())) return ['the request form is not visible'];
  const select = form.locator('select[name="provider_type"]');
  if (await select.count()) {
    if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    if (!(await select.inputValue())) problems.push('the provider type cannot be chosen');
  }
  await form.locator('[name="email"]').fill(EMAIL);
  await form.locator('[name="phone"]').fill('901-555-0142');
  await form.locator('[name="zip"]').fill('38117');
  await form.locator('[name="consent"]').check();
  if (await form.locator('[name="website"]').isVisible()) problems.push('the hidden trap field is visible');
  // What the form says it does with the answer is what privacy says (checked against /privacy/ by the caller).
  const noted = await page.evaluate(() => [...document.querySelectorAll('p, small, div')].some((el) => /ask you before we give your details/i.test(el.textContent) && el.querySelector('a[href="/privacy/"]') && el.textContent.length < 600));
  if (!noted) problems.push('the form does not say it asks before giving details to a provider, with a link to /privacy/');
  const action = await form.getAttribute('action');
  if (!/^\/api\//.test(action || '')) problems.push('the form posts to ' + action + ', not to this site');
  return [...problems, ...(await sendButtonProblems(page, form.locator('#submit-btn'), width))];
}

// The Memphis intake: the same steps a family takes, to the contact screen, and not one more.
async function fillSenior(page, width) {
  const form = page.locator('#senior-intake');
  const problems = [];
  if (!(await form.isVisible())) return ['the Memphis intake form is not visible'];
  const tap = (name) => form.getByRole('button', { name }).first().click();
  await tap(/^My parent/);
  await form.locator('input[inputmode="numeric"]').fill('38117');
  await tap('Anywhere in the Memphis area');
  await tap('Bathing');
  await tap('Next');
  await tap('No');
  await form.locator('.si-choice').first().click();
  await tap('Savings or income');
  await tap('Next');
  await form.locator('.si-choice').first().click();
  await tap('See matching communities');
  await form.getByRole('heading', { name: 'Communities that fit' }).waitFor({ timeout: 10000 });
  // This button only opens the contact screen; nothing is sent until the next Send.
  await tap('Send me the ones that fit');
  await form.getByLabel('Your name').waitFor({ timeout: 10000 });
  await form.getByLabel('Your name').fill('TEST Person');
  await form.getByLabel('Phone').fill('901-555-0142');
  await form.locator('.si-check input').first().check();
  const send = form.getByRole('button', { name: 'Send me the ones that fit' }).last();
  problems.push(...(await sendButtonProblems(page, send, width)));
  return problems;
}

// ---- serving a built pack, and watching what the browser does ----
function makeServer(packDir) {
  const hosts = new Set();
  const own = { bytes: 0, requests: 0 };
  const posts = [];
  const beacons = [];
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST' && url.origin === ORIGIN && url.pathname === '/api/senior-event') {
      beacons.push(url.pathname); // the anonymous screen-number beacon; never a form, answered here and stored nowhere
      return route.fulfill({ status: 204 });
    }
    if (req.method() !== 'GET' && req.method() !== 'HEAD') {
      posts.push(`${req.method()} ${url.host}${url.pathname}`);
      return route.abort();
    }
    if (url.origin !== ORIGIN) {
      hosts.add(url.host);
      if (!(url.host in THIRD_PARTY)) return route.abort();
      if (url.host === 'challenges.cloudflare.com') {
        // The bot check cannot run for a test host. A stand-in, so the page's own script has nothing to trip on.
        const stub = `(function(){window.turnstile={render:function(){return 'w'},execute:function(){},reset:function(){},remove:function(){}};var o=new URL(document.currentScript.src).searchParams.get('onload'); if(o&&window[o]) window[o]();})();`;
        return route.fulfill({ contentType: 'text/javascript', body: stub });
      }
      return route.fulfill({ contentType: url.host === 'fonts.googleapis.com' ? 'text/css' : 'font/woff2', body: '' });
    }
    own.requests += 1;
    if (url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    let file = path.join(packDir, decodeURIComponent(url.pathname));
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
    const body = fs.readFileSync(file);
    own.bytes += body.length;
    return route.fulfill({ contentType: TYPES[path.extname(file)] || 'application/octet-stream', body });
  };
  return { handler, hosts, own, posts, beacons };
}

// a link on the page lands on a file the build made
function landing(packDir, href) {
  const url = new URL(href, ORIGIN);
  if (url.origin !== ORIGIN || url.pathname.startsWith('/api/')) return true;
  let file = path.join(packDir, decodeURIComponent(url.pathname));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  return fs.existsSync(file);
}

async function scrollToEnd(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += Math.max(300, innerHeight * 0.7)) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 120));
    window.scrollTo(0, 0);
  });
}

const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
test.after(() => browser.close());

async function walkSite(pack, width, colorScheme) {
  const site = SITES[pack];
  const packDir = path.join(PACKS_DIR, pack);
  const problems = [];
  const server = makeServer(packDir);
  const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme, isMobile: true, hasTouch: true });
  await context.route('**/*', server.handler);
  const page = await context.newPage();
  let at = '';
  const say = (what) => problems.push(`${at}: ${what}`);
  page.on('console', (m) => { if (m.type() === 'error') say('console error: ' + m.text().slice(0, 160)); });
  page.on('pageerror', (e) => say('page error: ' + String(e.message).slice(0, 160)));
  page.on('requestfailed', (r) => { if (!/aborted/i.test(r.failure()?.errorText || '')) say('request failed: ' + r.url().slice(0, 100)); });
  page.on('response', (r) => { if (new URL(r.url()).origin === ORIGIN && r.status() >= 400) say(`${r.status()} for ${new URL(r.url()).pathname}`); });
  const linkCache = new Map();

  for (const url of site.pages) {
    at = `${pack} ${url} ${width}px ${colorScheme}`;
    assert.ok(fs.existsSync(path.join(packDir, url, 'index.html')) || url === '/', `${at}: the walk names a page the build did not make`);
    server.own.bytes = 0; server.own.requests = 0;
    const res = await page.goto(ORIGIN + url, { waitUntil: 'load' });
    if (res.status() !== 200) { say('status ' + res.status()); continue; }
    await scrollToEnd(page);
    for (const p of await page.evaluate(look, width)) say(p);
    // Every link on the page lands on a page or file the build made.
    for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.href))) {
      if (!linkCache.has(href)) linkCache.set(href, landing(packDir, href));
      if (!linkCache.get(href)) say('a link goes to a page that does not exist: ' + href.replace(ORIGIN, ''));
    }
    // Speed and weight.
    const dcl = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? n.domContentLoadedEventEnd : -1; });
    if (dcl < 0) say('no timing for the page');
    else if (dcl > BUDGET.domContentLoadedMs) say(`slow: ${Math.round(dcl)} ms to a readable page (budget ${BUDGET.domContentLoadedMs})`);
    if (server.own.bytes > BUDGET.ownBytes) say(`heavy: ${Math.round(server.own.bytes / 1024)} KB of this site's files (budget ${Math.round(BUDGET.ownBytes / 1024)})`);
    if (server.own.requests > BUDGET.requests) say(`${server.own.requests} requests (budget ${BUDGET.requests})`);
    // The form, filled and stopped before Send.
    if (url === site.form) for (const p of await fillGeneric(page, width)) say(p);
    if (url === site.senior) for (const p of await fillSenior(page, width)) say(p);
    if (SHOTS && (url === site.form || url === site.senior || url === '/')) await page.screenshot({ path: path.join(SHOTS, `${pack}-${url.replace(/\W+/g, '_')}-${width}-${colorScheme}.png`), fullPage: true });
  }

  // What was fetched from outside, and what the privacy page says about it.
  at = `${pack} ${width}px ${colorScheme}`;
  for (const host of server.hosts) if (!(host in THIRD_PARTY)) say(`the browser asked ${host}, which the privacy page does not name`);
  const privacy = fs.readFileSync(path.join(packDir, 'privacy', 'index.html'), 'utf8').replace(/<[^>]+>/g, ' ').toLowerCase();
  for (const host of server.hosts) if (host in THIRD_PARTY && !privacy.includes(THIRD_PARTY[host])) say(`pages ask ${host} but the privacy page never says "${THIRD_PARTY[host]}"`);
  if (/record(s|ing)? your visit|session replay/.test(privacy) && !/don'?t record your visit|do not record your visit/.test(privacy)) say('the privacy page says visits are recorded');
  // A walk never sends.
  for (const p of server.posts) say('a form was SENT: ' + p);
  await context.close();
  return problems;
}

for (const pack of Object.keys(SITES)) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark']) {
      test(`${pack} on a ${width} px phone, ${colorScheme}: every page of the walk, the form filled and never sent`, async () => {
        assert.deepEqual(await walkSite(pack, width, colorScheme), []);
      });
    }
  }
}

// The walk is worth nothing unless it can fail, so each check is run on a page that has the fault.
test('the walk reports each fault it looks for, and nothing on a sound page', async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 800 }, isMobile: true });
  const page = await context.newPage();
  const sound = '<!doctype html><title>t</title><meta name="viewport" content="width=device-width"><body style="background:#fff;color:#111"><h1>Heading</h1><p>Plain readable text.</p><a href="#h">top</a><h2 id="h">x</h2><input style="font-size:16px;height:44px"></body>';
  await page.setContent(sound);
  assert.deepEqual(await page.evaluate(look, 320), []);
  const faults = {
    'sideways': ['<div style="width:900px;height:10px;background:red"></div>', /scrolls sideways/],
    'broken picture': ['<img src="data:image/png;base64,AAAA" alt="">', /broken picture/],
    'no alt': ['<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">', /no alt/],
    'dead anchor': ['<a href="#nowhere">x</a>', /anchor with no target/],
    'empty link': ['<a href="">x</a>', /goes nowhere/],
    'tab without noopener': ['<a href="https://example.org/" target="_blank">x</a>', /noopener/],
    'small field text': ['<input style="font-size:12px;height:44px">', /under 16 px makes a phone zoom/],
    'short field': ['<input style="font-size:16px;height:20px">', /under 40 px tall/],
    'short button': ['<button style="height:20px;font-size:16px">Go</button>', /button under 40 px/],
    'short footer link': ['<footer><a href="/x/" style="display:inline-block;line-height:17px">About</a></footer>', /footer link under 44 px/],
    'pale words': ['<p style="color:#ccc">faint words nobody can read</p>', /hard to read/],
    'second heading one': ['<h1>another</h1>', /2 h1 headings/],
  };
  for (const [name, [html, want]] of Object.entries(faults)) {
    await page.setContent(sound.replace('</body>', html + '</body>'));
    const found = (await page.evaluate(look, 320)).join(' | ');
    assert.match(found, want, `the walk did not notice: ${name}`);
  }
  // Dark text on a dark page, the usual dark-mode half-style.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setContent(sound.replace('background:#fff;color:#111', 'background:#111;color:#222'));
  assert.match((await page.evaluate(look, 320)).join(' | '), /hard to read/);
  await context.close();
});

test('the walk refuses a site that sends a form, and a link that lands nowhere', async () => {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || '/tmp', 'walk-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title><meta name="viewport" content="width=device-width"><h1>x</h1><a href="/missing/">gone</a><form method="post" action="/api/x"><button>Go</button></form>');
  assert.equal(landing(dir, '/missing/'), false);
  assert.equal(landing(dir, '/'), true);
  const server = makeServer(dir);
  const context = await browser.newContext();
  await context.route('**/*', server.handler);
  const page = await context.newPage();
  await page.goto(ORIGIN + '/');
  await page.evaluate(() => fetch('/api/x', { method: 'POST', body: 'x' }).catch(() => {}));
  assert.equal(server.posts.length, 1, 'a POST must be seen and refused');
  await page.evaluate(() => fetch('/api/senior-event', { method: 'POST', body: '{}' }).catch(() => {}));
  assert.equal(server.posts.length, 1, 'the anonymous page-view beacon is not a form');
  assert.equal(server.beacons.length, 1, 'the beacon is seen and counted apart');
  await page.evaluate(() => fetch('/api/senior-lead', { method: 'POST', body: '{}' }).catch(() => {}));
  assert.equal(server.posts.length, 2, 'a lead form to a path beside the beacon is still a form sent');
  await context.close();
  fs.rmSync(dir, { recursive: true });
});
