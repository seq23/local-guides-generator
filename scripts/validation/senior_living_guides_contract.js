#!/usr/bin/env node
'use strict';
/**
 * Hard-fail: memphisseniorcarehomes.com carries its own thick family guides.
 *
 * Source (always): the 12 guide routes the owner fixed (velocity links to them)
 * each exist in data/page_sets/examples/senior_living_global_pages with body
 * text and visible FAQ questions, the intake slot once, and no dollar figure
 * that data/research/costs/sources.json does not name (the home page's figures
 * answer to the same register). The /guides/ hub and
 * /faq/ exist, and /faq/ answers questions. The MIN_WORDS body, 6-10 FAQ and
 * FAQ_PAGE_ANSWERS /faq/ targets are our own copy, so they only warn (owner rule
 * no-petty-tests, lib/soft_limit.js); none of them at all still fails.
 * Build (when dist/ holds the senior-living pack): every pinned path is built,
 * each guide renders its FAQ visibly, and every question in its FAQPage schema
 * is visible on the page.
 */
const fs = require('fs');
const path = require('path');
const { removeElements } = require('../lib/html_text');
const { softLimit } = require('./lib/soft_limit');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'data', 'page_sets', 'examples', 'senior_living_global_pages');
const DIST = path.join(ROOT, 'dist');
const MIN_GUIDES = 12;
const MIN_WORDS = 1800;
// /faq/ answers 25 today; the soft floor sits 10% under it so today is silent.
const FAQ_PAGE_ANSWERS = 22;
const ROUTES = [
  '/guides/how-to-choose-a-senior-care-home-memphis/', '/guides/levels-of-care-tennessee/',
  '/guides/assisted-living-cost-memphis/', '/guides/how-families-pay-for-assisted-living/',
  '/guides/memory-care-when-is-it-time/', '/guides/activities-of-daily-living-care-levels/',
  '/guides/questions-to-ask-on-a-tour/', '/guides/tennessee-assisted-living-inspection-records/',
  '/guides/residency-agreement-fees-and-rules/', '/guides/hospital-discharge-to-assisted-living-memphis/',
  '/guides/when-a-parent-refuses-to-move/', '/guides/when-the-money-runs-out-tenncare-choices/',
];
const PINNED = ['/guides/', '/faq/', '/resources/binders/', '/resources/binders/parent/', '/resources/binders/move-in/', ...ROUTES];
const MONEY = /\$\d{1,3}(?:,\d{3})*(?:\.\d{2})?/g;
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/%%[A-Z_]+%%/g, ' ');
const words = (h) => text(h).split(/\s+/).filter(Boolean).length;

function checkGuides(pages, allowedMoney) {
  const out = [];
  const byRoute = new Map(pages.map((p) => [p.route, p]));
  const guides = pages.filter((p) => /^\/guides\/.+\/$/.test(p.route));
  if (guides.length < MIN_GUIDES) out.push(`${guides.length} senior-living guides; the floor is ${MIN_GUIDES}`);
  for (const r of ROUTES) if (!byRoute.has(r)) out.push(`pinned guide ${r} has no source page`);
  for (const g of guides) {
    const faq = (g.search_strengthening && g.search_strengthening.faq) || [];
    const faqText = faq.map((x) => `${x.q} ${x.a}`).join(' ');
    const n = words(g.main_html) + words(faqText);
    if (softLimit(n, { min: MIN_WORDS, label: `${g.route} body words` }) === 'missing') out.push(`${g.route}: no body text`);
    if (softLimit(faq.length, { min: 6, max: 10, label: `${g.route} visible FAQ questions` }) === 'missing') out.push(`${g.route}: no visible FAQ questions`);
    if (faq.some((x) => !String(x.q).trim().endsWith('?') || !String(x.a).trim())) out.push(`${g.route}: every FAQ needs a question ending in ? and an answer`);
    if ((String(g.main_html).match(/%%SENIOR_INTAKE%%/g) || []).length !== 1) out.push(`${g.route}: the intake slot must appear exactly once`);
    if (!/id="quick-answer"/.test(g.main_html) || !/id="next-steps"/.test(g.main_html)) out.push(`${g.route}: missing the quick-answer or next-steps section`);
    for (const m of `${g.main_html} ${faqText}`.matchAll(MONEY)) if (!allowedMoney.has(m[0])) out.push(`${g.route}: ${m[0]} is not named in data/research/costs/sources.json`);
  }
  const faqPage = byRoute.get('/faq/');
  if (!faqPage) out.push('/faq/ has no source page');
  else {
    const n = (String(faqPage.main_html).match(/data-senior-faq="true"/g) || []).length;
    if (softLimit(n, { min: FAQ_PAGE_ANSWERS, label: '/faq/ answered questions' }) === 'missing') out.push('/faq/ answers no questions');
    for (const m of String(faqPage.main_html).matchAll(MONEY)) if (!allowedMoney.has(m[0])) out.push(`/faq/: ${m[0]} is not named in sources.json`);
  }
  if (!byRoute.has('/guides/')) out.push('/guides/ hub has no source page');
  return out;
}

const problems = [];
const pages = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
const allowedMoney = new Set([...fs.readFileSync(path.join(ROOT, 'data', 'research', 'costs', 'sources.json'), 'utf8').matchAll(MONEY)].map((m) => m[0]));
problems.push(...checkGuides(pages, allowedMoney));
// The home page repeats the TennCare answer, so it answers to the same register: a
// figure left behind when a year rolls over is no longer named there and fails.
const home = fs.readFileSync(path.join(ROOT, 'data', 'page_sets', 'examples', 'senior_living_v1.json'), 'utf8');
for (const m of home.matchAll(MONEY)) if (!allowedMoney.has(m[0])) problems.push(`home page: ${m[0]} is not named in data/research/costs/sources.json`);
// /faq/ cards have no padding of their own; without this rule the answers touch the card edge.
const css = fs.readFileSync(path.join(ROOT, 'assets', 'styles.css'), 'utf8');
if (!/\.senior-faq-item\s*\{[^}]*padding:\s*[1-9]/.test(css)) problems.push('/faq/ answers have no inner space: assets/styles.css lost the .senior-faq-item padding');

// Built output, when the active pack is senior-living.
let built = 0;
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'site.json'), 'utf8'));
if (/senior_living_v1\.json$/.test(String(site.pageSetFile || '')) && fs.existsSync(path.join(DIST, 'index.html'))) {
  for (const r of PINNED) {
    const f = path.join(DIST, r.replace(/^\/|\/$/g, ''), 'index.html');
    if (!fs.existsSync(f)) { problems.push(`${r} is not in the build`); continue; }
    built += 1;
    if (r.startsWith('/resources/binders/')) {
      const html = fs.readFileSync(f, 'utf8');
      if (!html.includes('data-binder-page="true"') || /<form\b|data-clarity-loader/.test(html)) problems.push(`${r}: must render the free binder without a form or session recording`);
      const links = [...html.matchAll(/<a\b[^>]*data-binder-download="([^"]+)"[^>]*href="([^"]+)"[^>]*>/g)];
      if (!links.length) problems.push(`${r}: no working PDF button`);
      for (const [, id, href] of links) {
        const url = new URL(href.replace(/&amp;/g, '&'), 'https://memphisseniorcarehomes.com');
        if (url.pathname !== '/api/senior-binder-download' || url.searchParams.get('binder') !== id) problems.push(`${r}: PDF button must work without JavaScript`);
        if (!fs.existsSync(path.join(DIST, 'assets/binders', id + '-binder.pdf'))) problems.push(`${r}: PDF asset missing`);
      }
      const binder = require('../lib/senior_binders').load().binders.find((b) => r === '/resources/binders/' + b.id + '/');
      if (binder && (html.match(/data-binder-sheet=/g) || []).length !== binder.sheets.length) problems.push(`${r}: printable worksheet coverage differs from canonical source`);
      const noindex = /<meta\b[^>]*name="robots"[^>]*content="[^"]*noindex/.test(html);
      if (Boolean(binder) !== noindex) problems.push(`${r}: index the landing page and keep blank print views out of search`);
    }
    if (!r.startsWith('/guides/') || r === '/guides/') continue;
    const html = fs.readFileSync(f, 'utf8');
    if (!html.includes('data-search-faq="true"')) problems.push(`${r}: built page has no visible FAQ section`);
    if (/<form\b|id="senior-intake"/.test(html)) problems.push(`${r}: guide must lead to the free binder without an intake form`);
    if (!html.includes('data-senior-binder-cta="true"') || !html.includes(`href="/resources/binders/" data-attr-qs="from=${encodeURIComponent(r)}"`)) problems.push(`${r}: guide must carry its exact source path through the shared attribution handoff`);
    const visible = text(removeElements(html, 'script', ' ')).replace(/\s+/g, ' ');
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let data; try { data = JSON.parse(m[1]); } catch { continue; }
      for (const node of [].concat(data)) {
        if (!node || node['@type'] !== 'FAQPage') continue;
        for (const q of [].concat(node.mainEntity || [])) {
          const name = String(q.name || '').replace(/\s+/g, ' ').trim();
          if (name && !visible.includes(name)) problems.push(`${r}: FAQPage question "${name.slice(0, 60)}" is not visible on the page`);
        }
      }
    }
  }
}

// Negative proof every run: a guide with an unsourced figure and no FAQ must fail
// (its thin body only warns, so the proof's own soft-limit line is muted).
const warn = console.warn;
console.warn = () => {};
const hostile = checkGuides([{ route: '/guides/x/', main_html: '<h2 id="quick-answer">Q</h2><p>It costs $9,999.</p>', search_strengthening: { faq: [] } }], allowedMoney);
console.warn = warn;
if (!hostile.some((p) => p.includes('$9,999')) || !hostile.some((p) => p.includes('no visible FAQ questions'))) problems.push('negative proof no longer caught: guide with an unsourced figure and no FAQ');

if (problems.length) {
  console.error('SENIOR LIVING GUIDES CONTRACT FAIL');
  problems.slice(0, 40).forEach((p) => console.error('  - ' + p));
  process.exit(1);
}
const guides = pages.filter((p) => /^\/guides\/.+\/$/.test(p.route));
const avg = Math.round(guides.reduce((a, g) => a + words(g.main_html) + words(((g.search_strengthening || {}).faq || []).map((x) => `${x.q} ${x.a}`).join(' ')), 0) / guides.length);
console.log(`✅ SENIOR LIVING GUIDES CONTRACT PASS (${guides.length} guides, average ${avg} words, ${built ? built + ' pinned paths built' : 'source only; senior pack not in dist'})`);
