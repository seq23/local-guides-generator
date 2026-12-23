/* eslint-disable no-console */
//
// Title and meta-description length + uniqueness for the pack standing in dist/.
//
// What it guards
// --------------
// 1. Every rendered, served HTML page has a <title> and a
//    <meta name="description">; a missing or empty one fails. Their lengths
//    against the 30-70 / 105-160 targets are our own copy, so they only warn
//    (lib/soft_limit.js, owner rule no-petty-tests): one SOFT LIMIT line per
//    kind. The generator trims over-long copy
//    (scripts/lib/search_readiness_policy.js fitLength).
// 2. Scoped sites name their brand in the title.
// 3. No two self-canonical pages share a title, and no two share a description.
//
// Why it exists
// -------------
// Bing Webmaster (25 Sep 2026) reported rule 114 (title too short) and rule 118
// (meta description too short) across hormonesivhair.com, theaccidentguides.com
// and uscisexam.com, and a crawl of dentistryguides.com and neuroevalguides.com
// found the same templates short there too - titles like "FAQ", "Car Accidents",
// "Next steps" (the title of 57 neuroevalguides city pages at once) and
// descriptions like "Frameworks for Dallas, TX. No rankings. No endorsements."
// All five sites come from this generator, so the rule lives here and runs per
// pack from build_all_packs.js through the hard_fail tier.
//
// It hard-fails on zero pages examined so it can never pass on an empty dist.

const fs = require('fs');
const path = require('path');
const { scoped } = require('../lib/search_readiness_policy');
const { judge, describe } = require('./lib/soft_limit');
const { decodeEntities: decodeOnce } = require('../lib/html_text');

const TITLE_MIN = 30;
const TITLE_MAX = 70;
const DESC_MIN = 105; // soft: 10% under the shortest description built on 11 Dec 2026 (121)
const DESC_MAX = 160;

const repoRoot = path.resolve(__dirname, '..', '..');
const distRoot = path.join(repoRoot, process.env.PAGES_OUT_DIR || 'dist');

// Files the host never serves as an indexable 200 page.
const SKIP_FILES = new Set(['404.html']);

function decodeEntities(s) {
  return decodeOnce(s, { named: { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }, hex: true });
}

function collectHtmlFiles(root) {
  const out = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile() && ent.name.toLowerCase().endsWith('.html')) out.push(p);
    }
  })(root);
  return out.sort();
}

function routeFor(file) {
  const rel = path.relative(distRoot, file).split(path.sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel.replace(/\.html$/, '');
}

// The shared global pages (data/global_pages) fill %%TOPIC%% from the page set's seoTopic, and
// build_city_sites.js refuses to render one without it. Every page set any Pages project builds
// must therefore declare it - including data/page_sets/starter_v1.json, which only the base
// local-guides-generator project builds and build_all_packs.js never does. Missing it there
// turned main red on 25 Sep 2026 (cecdbb9) while all five packs passed.
function checkSeoTopicCoverage() {
  const globalDir = path.join(repoRoot, 'data', 'global_pages');
  const usesTopic = fs.readdirSync(globalDir).filter((f) => f.endsWith('.json'))
    .some((f) => fs.readFileSync(path.join(globalDir, f), 'utf8').includes('%%TOPIC%%'));
  if (!usesTopic) return [];
  const problems = [];
  let scanned = 0;
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (!ent.name.endsWith('_global_pages')) walk(p); continue; }
      if (!ent.name.endsWith('.json') || ent.name.startsWith('cities_')) continue;
      const ps = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!Array.isArray(ps.pages)) continue;
      scanned += 1;
      if (!String(ps.seoTopic || '').trim()) problems.push(`${path.relative(repoRoot, p)}: no seoTopic, but shared global pages use %%TOPIC%%`);
    }
  })(path.join(repoRoot, 'data', 'page_sets'));
  if (scanned === 0) problems.push('scanned 0 page sets under data/page_sets');
  return problems;
}

// The pages every guide site shares carry hand-written descriptions, so one short
// line shows on all of them. Search Readiness b2 reads 120-160. A warning only.
function globalPageDescriptionNotes(dir = path.join(repoRoot, 'data/global_pages')) {
  const notes = [];
  for (const name of fs.readdirSync(dir)) {
    // home.json's description is on-page copy; the homepage writes its own meta.
    if (!name.endsWith('.json') || name === 'home.json') continue;
    const page = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const desc = String(page.meta_description || page.description || '');
    // A template is measured once filled in, by the dist pass above.
    if (!desc || desc.includes('%%')) continue;
    if (desc.length < 120 || desc.length > 160) notes.push(`${name} (${desc.length} chars)`);
  }
  return notes;
}

function main() {
  const topicProblems = checkSeoTopicCoverage();
  if (topicProblems.length) {
    console.error('FAIL: meta length/uniqueness contract - page set seoTopic coverage');
    for (const t of topicProblems) console.error('  ' + t);
    process.exit(1);
  }
  if (!fs.existsSync(distRoot)) {
    console.error(`FAIL: ${distRoot} does not exist; build a pack first.`);
    process.exit(1);
  }
  const files = collectHtmlFiles(distRoot);
  const failures = [];
  const site = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/site.json'), 'utf8'));
  const normalizeBrand = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const titles = new Map();
  const descs = new Map();
  let examined = 0;
  const notes = {};

  for (const file of files) {
    if (SKIP_FILES.has(path.basename(file)) && path.dirname(file) === distRoot) continue;
    const html = fs.readFileSync(file, 'utf8');
    // A meta-refresh redirect stub is not a page a crawler indexes.
    if (/<meta[^>]+http-equiv=["']refresh["']/i.test(html)) continue;
    const route = routeFor(file);
    examined += 1;

    const tm = html.match(/<title>([\s\S]*?)<\/title>/i);
    const title = tm ? decodeEntities(tm[1]).replace(/\s+/g, ' ').trim() : '';
    if (scoped(site.siteUrl) && !normalizeBrand(title).includes(normalizeBrand(site.brandName))) {
      failures.push(`${route}: title does not name ${site.brandName}: "${title}"`);
    }
    const dm = html.match(/<meta\s+name=["']description["']\s+content=(["'])([\s\S]*?)\1/i);
    const desc = dm ? decodeEntities(dm[2]).replace(/\s+/g, ' ').trim() : '';

    for (const [kind, value, min, max] of [['title', title, TITLE_MIN, TITLE_MAX], ['description', desc, DESC_MIN, DESC_MAX]]) {
      // The ceiling is the generator's own trim (fitLength / brandedTitle), so
      // nearing it is by design: only a value past it warns.
      const verdict = judge(value.length, { min });
      if (verdict === 'missing') failures.push(`${route}: ${kind} is missing or empty`);
      else if (verdict === 'warn' || value.length > max) (notes[kind] || (notes[kind] = [])).push(`${route}: ${describe(value.length, { min, max })}: "${value}"`);
    }

    const cm = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"'\s>]*)["']/i);
    let selfCanonical = true;
    if (cm) {
      try {
        const cpath = new URL(decodeEntities(cm[1])).pathname;
        selfCanonical = cpath === route || cpath === route.replace(/\/$/, '') || cpath + '/' === route;
      } catch (_) { selfCanonical = true; }
    }
    if (!selfCanonical) continue;
    if (title) (titles.get(title) || titles.set(title, []).get(title)).push(route);
    if (desc) (descs.get(desc) || descs.set(desc, []).get(desc)).push(route);
  }

  if (examined === 0) {
    console.error(`FAIL: examined 0 pages under ${distRoot}; refusing to pass on an empty dist.`);
    process.exit(1);
  }
  for (const [t, routes] of titles) if (routes.length > 1) failures.push(`duplicate title x${routes.length} "${t}": ${routes.slice(0, 5).join(', ')}`);
  for (const [d, routes] of descs) if (routes.length > 1) failures.push(`duplicate description x${routes.length} "${d}": ${routes.slice(0, 5).join(', ')}`);

  const shared = globalPageDescriptionNotes();
  if (shared.length) console.warn(`SOFT LIMIT shared page description: ${shared.join(', ')} outside 120-160`);
  for (const [kind, lines] of Object.entries(notes)) {
    console.warn(`SOFT LIMIT ${kind} length: ${lines.length} page(s) within 10% of or past the target; first: ${lines.slice(0, 3).join(' | ')}`);
  }
  if (failures.length) {
    console.error(`FAIL: meta length/uniqueness contract - ${failures.length} problem(s) across ${examined} pages`);
    for (const f of failures.slice(0, 400)) console.error('  ' + f);
    process.exit(1);
  }
  const warned = Object.values(notes).reduce((n, l) => n + l.length, 0);
  console.log(`OK: meta length/uniqueness contract (${examined} pages; every title and description present, all unique; ${warned} soft length warning(s)).`);
}

main();
