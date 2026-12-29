#!/usr/bin/env node
'use strict';
/**
 * Compile the citation probe's query set from the queries this library is
 * actually built to answer.
 *
 * The probe needs real queries or it measures nothing worth knowing. Inventing a
 * plausible-looking list would produce a number that moves for reasons unrelated
 * to the pages. So the list is compiled from data/community/query_compiler/,
 * which is where each pack's target queries already live and what the on-page
 * fan-out clusters are built from - the same strings the pages are written
 * against. Senior living has its own source-backed fanout universe in
 * data/fanout/senior_living_query_universe.json.
 *
 * `{market}` placeholders are filled with a real covered market from that pack's
 * own city list, because "find a civil surgeon in {market}" is not a query
 * anybody types and the templated form is the one the pages target. The
 * substitution is recorded per row so a reader can tell a templated query from a
 * literal one.
 *
 * Usage: node scripts/citation_probe_queries_emit.js [--per-pack N] [--check]
 */
const fs = require('fs');
const path = require('path');
const { PACK_SITE_CONFIG } = require('./lib/pack_site_config');

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const perPackIdx = argv.indexOf('--per-pack');
const PER_PACK = perPackIdx >= 0 ? Number(argv[perPackIdx + 1]) : 6;
const CHECK = argv.includes('--check');
if (!Number.isInteger(PER_PACK) || PER_PACK < 1) throw new Error('--per-pack must be a positive integer');
const OUT = path.join(ROOT, 'data', 'signals', 'citation_probe_queries.json');

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// query_compiler files are keyed by vertical, not by pack key.
const VERTICAL_FILE = {
  pi: 'pi', dentistry: 'dentistry', trt: 'trt', neuro: 'neuro', uscis_medical: 'uscis_medical',
};

function collectQueries(obj, out = []) {
  if (Array.isArray(obj)) { for (const v of obj) collectQueries(v, out); return out; }
  if (obj && typeof obj === 'object') {
    if (typeof obj.query === 'string' && obj.query.trim()) out.push(obj.query.trim());
    for (const v of Object.values(obj)) collectQueries(v, out);
  }
  return out;
}

function firstMarket(pack) {
  const file = path.join(ROOT, 'data', 'page_sets', 'examples', `cities_${pack}_v1.json`);
  if (!fs.existsSync(file)) return '';
  const raw = readJson(file);
  const cities = Array.isArray(raw) ? raw : (raw.cities || []);
  const c = cities.find((x) => x && (x.marketLabel || x.slug));
  return c ? String(c.marketLabel || c.slug) : '';
}

// Senior living uses a different canonical query source. Sample its covered
// Memphis directory, care-type and cost searches, then distinct guide topics.
// Every query is already a member of the universe expanded by senior_fanout.js.
function seniorQueries() {
  const u = readJson(path.join(ROOT, 'data', 'fanout', 'senior_living_query_universe.json'));
  const loc = u.localities.find((l) => l.name === 'memphis' && l.route === '/memphis-tn/');
  if (!loc) throw new Error('Missing Memphis locality in senior_living query universe');
  const chosen = [];
  const templated = u.place_templates[0];
  for (const phrase of ['assisted living', 'memory care']) {
    if (!u.place_phrases.includes(phrase)) throw new Error('Missing senior-living phrase: ' + phrase);
    chosen.push({ query: templated.replace('{p}', phrase).replace('{l}', loc.name), templated_market: loc.name });
  }
  const cost = u.located_guide_phrases.find((q) => q.q === 'assisted living cost {l}');
  if (!cost) throw new Error('Missing Memphis cost query in senior-living universe');
  chosen.push({ query: cost.q.replace('{l}', loc.name), templated_market: loc.name });
  const routes = new Set([cost.route]);
  for (const q of u.questions) {
    if (routes.has(q.route)) continue;
    routes.add(q.route);
    chosen.push({ query: q.q, templated_market: null });
  }
  return chosen;
}

const groups = [];
for (const [pack, cfg] of Object.entries(PACK_SITE_CONFIG)) {
  const host = new URL(cfg.siteUrl).hostname;
  if (pack === 'senior_living') {
    groups.push(seniorQueries().slice(0, PER_PACK).map((row) => ({ query: row.query, pack, host, templated_market: row.templated_market })));
    continue;
  }
  const vertical = VERTICAL_FILE[pack];
  if (!vertical) continue; // the starter pack is a training sandbox, not a published site
  const qfile = path.join(ROOT, 'data', 'community', 'query_compiler', `${vertical}.json`);
  if (!fs.existsSync(qfile)) continue;
  const market = firstMarket(pack);
  const seen = new Set();
  const picked = [];
  for (const q of collectQueries(readJson(qfile))) {
    const templated = q.includes('{market}');
    if (templated && !market) continue;
    const text = templated ? q.split('{market}').join(market) : q;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ query: text, pack, host: new URL(cfg.siteUrl).hostname, templated_market: templated ? market : null });
    if (picked.length >= PER_PACK) break;
  }
  groups.push(picked);
}
// Round-robin across the six production packs. The dispatch-only free probe
// takes the first 25 rows, so appending new packs would silently omit them.
const rows = [];
for (let i = 0; i < PER_PACK; i++) {
  for (const group of groups) if (group[i]) rows.push(group[i]);
}

const payload = `${JSON.stringify({
  _why:
    'Query set for scripts/llm_citation_probe.mjs, compiled from the existing query compiler and senior-living fanout universe - ' +
    'the queries each pack is already written to answer, interleaved by pack. Not hand-written for the probe, so the ' +
    'measurement is against the same targets the pages were built for. Regenerate with ' +
    'node scripts/citation_probe_queries_emit.js.',
  generated_from: 'data/community/query_compiler/<vertical>.json and data/fanout/senior_living_query_universe.json',
  per_pack: PER_PACK,
  queries: rows,
}, null, 2)}\n`;
if (CHECK) {
  if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== payload) {
    throw new Error('Citation probe fixture is stale; run npm run probe:queries');
  }
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, payload);
}

const byPack = rows.reduce((acc, r) => { acc[r.pack] = (acc[r.pack] || 0) + 1; return acc; }, {});
console.log(`citation_probe_queries: ${rows.length} queries ${CHECK ? 'verified in' : 'written to'} ${path.relative(ROOT, OUT)} (${JSON.stringify(byPack)})`);
