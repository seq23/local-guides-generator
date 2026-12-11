#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Town page filter audit: which town pages would a search engine read as the
 * same page with the town name swapped?
 *
 * WHY: overhaul task 37 (her saved-links review, 11 Dec 2026). Google's
 * duplicate and "doorway page" filters catch location pages that are one text
 * with the town name changed. scripts/validation/cross_page_similarity_contract.js
 * compares raw text, so "Dentists in Atlanta" and "Dentists in Dallas" differ on
 * every sentence that names the town and look less alike than they are. This
 * audit masks each page's own town and state first (lib/template_text
 * maskText; numbers stay, because a town's own count or price is a local fact), then measures what is left. It is a REPORT, ranked worst first, not
 * a build gate: the fix is real local facts, which a person (or a sourced
 * research file) has to supply.
 *
 * Per indexable town page (/<slug>/ and /<slug>/next-steps/, the pages the
 * similarity contract and the Monday quality sample read), within its own site
 * and page kind:
 *   swap        highest masked 5-word-shingle Jaccard to any other page (0..1)
 *   raw         the same without masking, for comparison
 *   own_share   share of the page's masked shingles no other page has
 *   own_words   words of text found on no other page (unique shingles)
 *   town_facts  sentences (6+ words) that, with the town masked, appear on no
 *               other page: text only this town carries
 *   own_sources external links in <main> no other page links to
 *   flags       SWAP (swap >= 0.5, the quality sample's own limit), THIN,
 *               NO_TOWN_FACTS, DUP_TITLE, DUP_DESC, SWAP_DESC
 *
 * Modes:
 *   node scripts/town_page_filter_audit.js --all [--out <dir>]
 *       render each of the six packs (prepare_site, build_city_sites,
 *       recommendation retrofit, robots policy), audit it, write
 *       <out>/<date>.md and <date>.json (default reports/town-page-filter),
 *       then put back every tracked file the renders changed.
 *   node scripts/town_page_filter_audit.js --dist <dir>
 *       audit one already-built dist (data/site.json names the pack).
 *   node scripts/town_page_filter_audit.js --self-test
 *
 * Census: prints `OUTPUT <n> town pages scored`. Zero pages read from any pack
 * is NAMED STOP [TOWN_FILTER_READ_ZERO] and exit 2, never a report.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bodyText, maskText, shingles, jaccard } = require('./lib/template_text');
const { pagesOf } = require('./validation/cross_page_similarity_contract');

const ROOT = path.join(__dirname, '..');
const SWAP_LIMIT = 0.5;            // the Monday quality sample's "template filler" line
const THIN_WORDS = 300;            // veteran floor for a local landing page's main text
const THIN_OWN_WORDS = 120;        // under this, almost nothing on the page is its own
const MIN_TOWN_FACTS = 3;          // fewer own sentences and no own source = no local facts
const KINDS = ['city', 'next-steps'];
const PACKS = ['trt', 'pi', 'dentistry', 'neuro', 'uscis_medical', 'senior_living'];

const readJson = (fp, dflt) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return dflt; } };
const wordsOf = (t) => String(t).toLowerCase().match(/[a-z0-9][\w'’-]*/g) || [];

/** slug -> { city, abbr, stateName } from the pack's cities file, the master list, or the slug itself. */
function townIndex(citiesFile) {
  const states = readJson(path.join(ROOT, 'data', 'us_states.json'), {});
  const idx = {};
  const add = (c) => {
    if (!c || !c.slug || (idx[c.slug] && idx[c.slug].city)) return;
    const abbr = (c.state || c.slug.split('-').pop() || '').toUpperCase();
    idx[c.slug] = { city: c.city || '', abbr, stateName: states[abbr] || '' };
  };
  for (const c of readJson(citiesFile ? path.join(ROOT, citiesFile) : '', [])) add(c);
  for (const c of readJson(path.join(ROOT, 'data', 'cities.json'), [])) if (idx[c.slug] && !idx[c.slug].city) { idx[c.slug] = null; add(c); }
  return (slug) => {
    const t = idx[slug] || {};
    const parts = slug.split('-');
    const abbr = t.abbr || (parts.length > 1 ? parts[parts.length - 1].toUpperCase() : '');
    const city = t.city || parts.slice(0, -1).join(' ');
    return { city, abbr, stateName: t.stateName || states[abbr] || '' };
  };
}

function masked(text, town) {
  return maskText(text, { city: town.city, state: town.stateName, stateName: town.stateName, abbr: town.abbr, keepNumbers: true });
}

function sentencesOf(text) {
  return String(text).split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => wordsOf(s).length >= 6);
}

function metaOf(html) {
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  const desc = ((html.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i) || [])[1] || '').trim();
  return { title, desc };
}

function externalLinks(html, host) {
  const main = (String(html).match(/<main\b[\s\S]*?<\/main>/i) || [''])[0];
  const out = new Set();
  for (const m of main.matchAll(/href=["'](https?:\/\/[^"'#]+)["']/gi)) {
    const u = m[1].replace(/\/+$/, '');
    if (host && u.includes(host)) continue;
    out.add(u);
  }
  return out;
}

/**
 * pages: { city: [{id, html}], 'next-steps': [...] }, townOf(slug) -> town, host.
 * Returns one row per page with its measures, flags and score (0..100, higher is worse).
 */
function scorePack(pages, townOf, host = '') {
  const rows = [];
  const all = [];
  for (const kind of KINDS) {
    const list = (pages[kind] || []).map((p) => {
      const town = townOf(p.id);
      const text = bodyText(p.html);
      const m = masked(text, town);
      const meta = metaOf(p.html);
      return {
        id: p.id, kind, path: kind === 'city' ? `/${p.id}/` : `/${p.id}/next-steps/`, town,
        words: wordsOf(text).length, raw: shingles(text), sh: shingles(m),
        sents: new Set(sentencesOf(text).map((s) => masked(s, town))),
        links: externalLinks(p.html, host), title: meta.title, desc: meta.desc, mdesc: masked(meta.desc, town),
      };
    });
    const shCount = new Map(); const sentCount = new Map(); const linkCount = new Map();
    const bump = (map, set) => { for (const x of set) map.set(x, (map.get(x) || 0) + 1); };
    for (const p of list) { bump(shCount, p.sh); bump(sentCount, p.sents); bump(linkCount, p.links); }
    for (const p of list) {
      let swap = 0; let swapWith = ''; let raw = 0;
      for (const q of list) {
        if (q === p) continue;
        const s = jaccard(p.sh, q.sh); if (s > swap) { swap = s; swapWith = q.path; }
        raw = Math.max(raw, jaccard(p.raw, q.raw));
      }
      let own = 0; for (const x of p.sh) if (shCount.get(x) === 1) own++;
      const ownShare = p.sh.size ? own / p.sh.size : 0;
      let facts = 0; for (const x of p.sents) if (sentCount.get(x) === 1) facts++;
      let ownSources = 0; for (const x of p.links) if (linkCount.get(x) === 1) ownSources++;
      Object.assign(p, { swap, swapWith, rawSim: raw, ownShare, ownWords: own, facts, ownSources });
      all.push(p);
    }
  }
  const titleCount = new Map(); const descCount = new Map(); const mdescCount = new Map();
  for (const p of all) {
    if (p.title) titleCount.set(p.title, (titleCount.get(p.title) || 0) + 1);
    if (p.desc) descCount.set(p.desc, (descCount.get(p.desc) || 0) + 1);
    if (p.desc) mdescCount.set(p.kind + '|' + p.mdesc, (mdescCount.get(p.kind + '|' + p.mdesc) || 0) + 1);
  }
  for (const p of all) {
    const flags = [];
    const reasons = [];
    if (p.swap >= SWAP_LIMIT) { flags.push('SWAP'); reasons.push(`${Math.round(p.swap * 100)}% the same as ${p.swapWith} once the town name is masked (${Math.round(p.rawSim * 100)}% before masking)`); }
    if (p.words < THIN_WORDS || p.ownWords < THIN_OWN_WORDS) { flags.push('THIN'); reasons.push(`${p.words} words, ${p.ownWords} of them on no other page`); }
    if (p.facts < MIN_TOWN_FACTS && p.ownSources === 0) { flags.push('NO_TOWN_FACTS'); reasons.push(`${p.facts} sentence(s) only this town carries and no source only it cites`); }
    if (!p.title || titleCount.get(p.title) > 1) { flags.push('DUP_TITLE'); reasons.push(p.title ? `title "${p.title}" is on ${titleCount.get(p.title)} pages` : 'no title'); }
    if (!p.desc || descCount.get(p.desc) > 1) { flags.push('DUP_DESC'); reasons.push(p.desc ? `description is on ${descCount.get(p.desc)} pages` : 'no meta description'); }
    else if (mdescCount.get(p.kind + '|' + p.mdesc) > 1) { flags.push('SWAP_DESC'); reasons.push(`description is shared by ${mdescCount.get(p.kind + '|' + p.mdesc)} pages with only the town swapped`); }
    const score = 100 * (0.55 * p.swap + 0.15 * (1 - p.ownShare)
      + (flags.includes('THIN') ? 0.1 : 0) + (flags.includes('NO_TOWN_FACTS') ? 0.1 : 0)
      + (flags.includes('DUP_TITLE') ? 0.05 : 0) + (flags.includes('DUP_DESC') ? 0.05 : flags.includes('SWAP_DESC') ? 0.03 : 0));
    rows.push({
      host, path: p.path, kind: p.kind, score: Number(score.toFixed(1)), swap: Number(p.swap.toFixed(3)), swap_with: p.swapWith,
      raw: Number(p.rawSim.toFixed(3)), words: p.words, own_words: p.ownWords, own_share: Number(p.ownShare.toFixed(3)),
      town_facts: p.facts, own_sources: p.ownSources, flags, reasons,
    });
  }
  return rows.sort(byWorst);
}

/** Worst first: score, then masked sameness, then fewer own words; the path breaks ties so the order never changes between runs. */
function byWorst(a, b) { return b.score - a.score || b.swap - a.swap || a.own_words - b.own_words || (a.host + a.path).localeCompare(b.host + b.path); }

function hostOf(siteUrl) { try { return new URL(siteUrl).host; } catch (_) { return ''; } }

function auditDist(distDir) {
  const site = readJson(path.join(ROOT, 'data', 'site.json'), {});
  const set = readJson(path.join(ROOT, site.pageSetFile || ''), {});
  const pages = pagesOf(distDir);
  const host = hostOf(site.siteUrl);
  return { host, pack: (String(site.pageSetFile || '').match(/([a-z_]+)_v1\.json$/) || [])[1] || '', rows: scorePack(pages, townIndex(set.citiesFile), host) };
}

function run(cmd, args, env) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: { ...process.env, LKG_ENV: process.env.LKG_ENV || 'baseline', ...env }, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`NAMED STOP [TOWN_FILTER_RENDER_FAILED] ${cmd} ${args.join(' ')} exited ${r.status}`);
    console.error(String(r.stderr || r.stdout).split('\n').slice(-15).join('\n'));
    return false;
  }
  return true;
}

const gitDirty = () => new Set(String(spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: ROOT, encoding: 'utf8' }).stdout)
  .split('\n').filter(Boolean).map((l) => l.slice(3)));

function renderAndAuditAll() {
  const before = gitDirty();
  const results = [];
  try {
    for (const pack of PACKS) {
      const env = { PAGE_SET_FILE: `data/page_sets/examples/${pack}_v1.json`, PAGES_OUT_DIR: 'dist' };
      const ok = run('node', ['scripts/prepare_site.js'], env) && run('node', ['scripts/build_city_sites.js'], env)
        && run('node', ['scripts/retrofit_recommendation_summary.js', '--apply'], env) && run('node', ['scripts/apply_robots_policy.js'], env);
      if (!ok) return { results, failed: pack };
      results.push(auditDist(path.join(ROOT, 'dist')));
    }
  } finally {
    // Put back only what these renders changed; a file dirty before we started is left alone.
    const changed = [...gitDirty()].filter((f) => !before.has(f));
    if (changed.length) spawnSync('git', ['checkout', '--', ...changed], { cwd: ROOT });
  }
  return { results };
}

function markdown(results, date) {
  const rows = results.flatMap((r) => r.rows);
  const top = rows.slice().sort(byWorst);
  const L = [];
  L.push(`# Town page filter audit, ${date}`, '');
  L.push(`Made by \`node scripts/town_page_filter_audit.js --all\` (yearly, .github/workflows/town-page-filter-yearly.yml). Each indexable town page is compared with every other town page of the same site and kind after its own town, state and numbers are masked. Score 0-100, higher is worse. SWAP = ${SWAP_LIMIT * 100}% or more the same as another page once the town is masked.`, '');
  L.push('| Site | Town pages | SWAP | THIN | NO_TOWN_FACTS | DUP_TITLE | DUP/SWAP_DESC | Worst masked match |', '|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    const c = (f) => r.rows.filter((x) => x.flags.includes(f)).length;
    const w = r.rows.slice().sort((a, b) => b.swap - a.swap)[0];
    L.push(`| ${r.host} | ${r.rows.length} | ${c('SWAP')} | ${c('THIN')} | ${c('NO_TOWN_FACTS')} | ${c('DUP_TITLE')} | ${c('DUP_DESC') + c('SWAP_DESC')} | ${w ? `${w.path} ~ ${w.swap_with} ${w.swap}` : 'n/a'} |`);
  }
  L.push('', '## Worst first (top 50)', '', '| # | Page | Score | Masked same | Words (own) | Town facts | Own sources | Why |', '|---|---|---|---|---|---|---|---|');
  top.slice(0, 50).forEach((x, i) => L.push(`| ${i + 1} | ${x.host}${x.path} | ${x.score} | ${x.swap} | ${x.words} (${x.own_words}) | ${x.town_facts} | ${x.own_sources} | ${x.reasons.join('; ') || 'nothing flagged'} |`));
  L.push('', `Every page's row (${rows.length}) is in ${date}.json, written beside this file; the yearly run keeps both as its artifact.`);
  return L.join('\n') + '\n';
}

function selfTest() {
  const w = (i) => 'w' + i.toString(26).replace(/[0-9]/g, (d) => 'qrstuvwxyz'[d]); // digit-free, so masking keeps them distinct
  const page = (t, title, desc, links = '') => `<html><head><title>${title}</title><meta name="description" content="${desc}"></head><body><main>${t}${links}</main></body></html>`;
  const base = 'Finding a good dentist takes a little care. Ask whether the office takes your insurance plan today. Check the dentist license with the state board before you book. Bring your last x-rays and a list of medicines to the first visit. Ask what a cleaning and exam will cost before the appointment starts. ';
  const filler = Array.from({ length: 80 }, (_, i) => 'step' + w(i)).join(' ');
  const twinA = page(`Dentists in Austin, Texas. ${base} ${filler}`, 'Dentists in Austin, TX', 'How to pick a dentist in Austin, TX.');
  const twinB = page(`Dentists in Boise, Idaho. ${base} ${filler}`, 'Dentists in Boise, ID', 'How to pick a dentist in Boise, ID.');
  const local = Array.from({ length: 12 }, (_, i) => `Fact number ${i} only about Camden: the Camden County ferry pier ${i} opens early and parking costs a little on weekends near the river.`).join(' ');
  const real = page(`Dentists in Camden, New Jersey. ${local} ${Array.from({ length: 300 }, (_, i) => 'cam' + w(i + 500)).join(' ')}`, 'Dentists in Camden, NJ', 'Camden dental clinics near the ferry and the county health office.', '<a href="https://example.org/camden-health">source</a>');
  const towns = { 'austin-tx': { city: 'Austin', abbr: 'TX', stateName: 'Texas' }, 'boise-id': { city: 'Boise', abbr: 'ID', stateName: 'Idaho' }, 'camden-nj': { city: 'Camden', abbr: 'NJ', stateName: 'New Jersey' } };
  const rows = scorePack({ city: [{ id: 'austin-tx', html: twinA }, { id: 'boise-id', html: twinB }, { id: 'camden-nj', html: real }] }, (s) => towns[s]);
  const by = Object.fromEntries(rows.map((r) => [r.path, r]));
  const must = (cond, msg) => { if (!cond) throw new Error('self-test: ' + msg); };
  must(by['/austin-tx/'].flags.includes('SWAP'), 'two pages differing only by town name were not flagged SWAP');
  must(by['/austin-tx/'].swap > by['/austin-tx/'].raw, 'masking did not raise the similarity of a town-swapped pair');
  must(by['/austin-tx/'].flags.includes('NO_TOWN_FACTS'), 'a town-swapped page was credited with town facts');
  must(by['/boise-id/'].flags.includes('SWAP_DESC'), 'a description with only the town swapped was not flagged');
  must(!by['/camden-nj/'].flags.includes('SWAP') && !by['/camden-nj/'].flags.includes('NO_TOWN_FACTS') && !by['/camden-nj/'].flags.includes('THIN'), `a page of its own local facts was flagged: ${by['/camden-nj/'].flags}`);
  must(rows[rows.length - 1].path === '/camden-nj/', 'the page with real local facts did not rank best');
  const dup = scorePack({ city: [{ id: 'austin-tx', html: twinA }, { id: 'boise-id', html: twinA }] }, (s) => towns[s]);
  must(dup.every((r) => r.flags.includes('DUP_TITLE') && r.flags.includes('DUP_DESC')), 'identical titles and descriptions were not flagged');
  const counts = (n) => page(Array.from({ length: 40 }, (_, i) => `Clinic count ${n * 1000 + i} was published for this town this year.`).join(' '), 't' + n, 'd' + n);
  const nums = scorePack({ city: [{ id: 'austin-tx', html: counts(1) }, { id: 'boise-id', html: counts(2) }] }, (s) => towns[s]);
  must(nums[0].swap < SWAP_LIMIT, `pages whose own numbers differ were scored ${nums[0].swap} alike: a town's numbers are its facts, not template`);
  must(scorePack({ city: [], 'next-steps': [] }, () => ({})).length === 0, 'rows appeared from zero pages');
  must(zeroStop([{ host: 'x', rows: [] }]) !== null, 'a site with zero town pages did not stop');
  must(zeroStop([]) !== null, 'zero sites did not stop');
  must(zeroStop([{ host: 'x', rows: [{}] }]) === null, 'a site with pages stopped');
  console.log('✅ town page filter self-test pass (town-swap twins flagged SWAP + NO_TOWN_FACTS + SWAP_DESC, masking raises their score, a page of its own facts passes and ranks best, duplicate title/description flagged, zero pages is a named stop)');
}

/** A reason string when the audit read nothing worth reporting, else null. */
function zeroStop(results) {
  if (!results.length) return 'no site audited';
  const empty = results.filter((r) => !r.rows.length).map((r) => r.host || r.pack || 'unknown');
  return empty.length ? `zero indexable town pages read from ${empty.join(', ')}` : null;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) return selfTest();
  const outIdx = argv.indexOf('--out');
  const outDir = path.resolve(ROOT, outIdx >= 0 ? argv[outIdx + 1] : 'reports/town-page-filter');
  const distIdx = argv.indexOf('--dist');
  let results;
  if (argv.includes('--all')) {
    const r = renderAndAuditAll();
    if (r.failed) process.exit(3);
    results = r.results;
  } else {
    results = [auditDist(path.resolve(distIdx >= 0 ? argv[distIdx + 1] : path.join(ROOT, 'dist')))];
  }
  const stop = zeroStop(results);
  const n = results.reduce((s, r) => s + r.rows.length, 0);
  console.log(`OUTPUT ${n} town pages scored`);
  if (stop) { console.error(`NAMED STOP [TOWN_FILTER_READ_ZERO] ${stop}`); process.exit(2); }
  const date = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${date}.json`), JSON.stringify({ date, swap_limit: SWAP_LIMIT, sites: results }) + '\n');
  fs.writeFileSync(path.join(outDir, `${date}.md`), markdown(results, date));
  const all = results.flatMap((r) => r.rows).sort(byWorst);
  for (const r of results) console.log(`${r.host}: ${r.rows.length} town pages, ${r.rows.filter((x) => x.flags.includes('SWAP')).length} SWAP`);
  all.slice(0, 10).forEach((x, i) => console.log(`${i + 1}. ${x.host}${x.path} ${x.score} [${x.flags.join(',')}]`));
  console.log(`report: ${path.relative(ROOT, path.join(outDir, date + '.md'))}`);
}

module.exports = { scorePack, townIndex, zeroStop, SWAP_LIMIT };
if (require.main === module) main();
