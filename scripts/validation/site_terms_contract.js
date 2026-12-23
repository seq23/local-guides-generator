#!/usr/bin/env node
'use strict';
/**
 * Hard-fail: the built site has its terms of use and links them everywhere (counsel gap pass,
 * 12 Dec 2026; scripts/lib/site_terms.js is the source).
 *
 *  1. /terms/ is built, indexable (no noindex) and listed in a sitemap file.
 *  2. Its clauses are all there by meaning: not professional advice, AI-drafted content can be
 *     wrong, no guarantee, listings are not endorsements, and a liability cap of $100. The markers
 *     (data-terms-clause) are structural; each clause must also say what it is for, never be empty.
 *  3. Every rendered page footer links /terms/. Zero footers checked is a failure.
 *  4. On crisis sites (neuroevalguides.com) every footer and the /terms/ page carry the 988 line
 *     word for word (a safety text).
 *
 * Self-proof: tests/site_terms/site_terms_contract.test.mjs breaks each rule on a fixture.
 */
const fs = require('fs');
const path = require('path');
const { getPackKeyFromPageSet } = require('../lib/pack_site_config');
const siteTerms = require('../lib/site_terms');
const { textOf, BASIC_ENTITIES } = require('../lib/html_text');

const ROOT = path.resolve(__dirname, '..', '..');

// What each clause must mean. The marker is ours; the test is that its text carries the idea.
const CLAUSES = {
  'not-advice': { means: 'it is not professional advice', test: (t) => /\bnot\b[^.]*\badvice\b/i.test(t) },
  ai: { means: 'AI-drafted content can be wrong', test: (t) => /\bAI\b/.test(t) && /\b(wrong|mistakes?|errors?|inaccurate)\b/i.test(t) },
  'no-guarantee': { means: 'no guarantee of outcomes', test: (t) => /\b(no|not|never)\b[^.]*\bguarantee/i.test(t) },
  listings: { means: 'a listing is not an endorsement', test: (t) => /\bnot\b[^.]*\bendorse/i.test(t) },
  'liability-cap': { means: 'liability is capped at $100', test: (t) => /\$\s?100\b/.test(t) && /\bliab/i.test(t) },
};

// Visible text through the repo's one HTML parser (lib/html_text.js), entities decoded.
const text = (html) => textOf(html, { decode: { named: { ...BASIC_ENTITIES, rsquo: "'" } } });

function clauseHtml(html, id) {
  const m = String(html).match(new RegExp('<section\\b[^>]*data-terms-clause="' + id + '"[^>]*>([\\s\\S]*?)<\\/section>', 'i'));
  return m ? m[1] : null;
}

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.html')) out.push(p);
  }
  return out;
}

/** Pure check over a built site. Returns { problems, footers }. */
function check({ distDir, packKey }) {
  const problems = [];
  if (!fs.existsSync(distDir)) return { problems: [`${distDir} missing; build first`], footers: 0 };
  const crisis = siteTerms.hasCrisisLine(packKey);

  // 1. The page, indexable, in a sitemap.
  const termsPath = path.join(distDir, 'terms', 'index.html');
  const termsHtml = fs.existsSync(termsPath) ? fs.readFileSync(termsPath, 'utf8') : null;
  if (!termsHtml) problems.push('/terms/ is not built (no terms/index.html)');
  else {
    if (/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(termsHtml)) problems.push('/terms/ is noindex; it must be indexable');
    const main = (termsHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1] || '';
    if (!main) problems.push('/terms/ has no <main>');
    // 2. Every clause, by meaning.
    for (const [id, rule] of Object.entries(CLAUSES)) {
      const body = clauseHtml(main, id);
      if (body === null) problems.push(`/terms/ has no "${id}" clause (${rule.means})`);
      else if (!rule.test(text(body))) problems.push(`/terms/ "${id}" clause does not say ${rule.means}`);
    }
    if (crisis && !text(main).includes(siteTerms.CRISIS_LINE)) problems.push(`/terms/ lacks the crisis line "${siteTerms.CRISIS_LINE}"`);
  }
  const sitemaps = fs.readdirSync(distDir).filter((f) => /^sitemap.*\.xml$/i.test(f));
  if (!sitemaps.length) problems.push('no sitemap*.xml in the build');
  else if (!sitemaps.some((f) => /<loc>[^<]*\/terms\/<\/loc>/i.test(fs.readFileSync(path.join(distDir, f), 'utf8')))) problems.push('/terms/ is in no sitemap file');

  // 3 + 4. Every footer.
  let footers = 0;
  const noLink = [];
  const noCrisis = [];
  const doubled = [];
  for (const fp of walk(distDir)) {
    const html = fs.readFileSync(fp, 'utf8');
    const foot = (html.match(/<footer\b[^>]*class="[^"]*\bsite-footer\b[^"]*"[\s\S]*?<\/footer>/gi) || []).join('\n');
    if (!foot) continue;
    footers += 1;
    const rel = path.relative(distDir, fp);
    if ((html.match(/<footer\b[^>]*data-global-footer="true"/gi) || []).length > 1) doubled.push(rel);
    if (!/href=["']\/terms\/["']/i.test(foot)) noLink.push(rel);
    if (crisis && !text(foot).includes(siteTerms.CRISIS_LINE)) noCrisis.push(rel);
  }
  if (!footers) problems.push('checked zero page footers');
  if (doubled.length) problems.push(`${doubled.length}/${footers} pages print the site footer twice, e.g. ${doubled.slice(0, 3).join(', ')}`);
  if (noLink.length) problems.push(`${noLink.length}/${footers} page footers do not link /terms/, e.g. ${noLink.slice(0, 3).join(', ')}`);
  if (noCrisis.length) problems.push(`${noCrisis.length}/${footers} page footers lack the crisis line, e.g. ${noCrisis.slice(0, 3).join(', ')}`);
  return { problems, footers };
}

function run() {
  const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'site.json'), 'utf8'));
  const packKey = getPackKeyFromPageSet(site.pageSetFile || '');
  const distDir = path.resolve(ROOT, process.env.PAGES_OUT_DIR || 'dist');
  const { problems, footers } = check({ distDir, packKey });
  if (problems.length) {
    console.error(`SITE TERMS FAIL (${site.siteUrl || packKey}):\n - ` + problems.join('\n - '));
    process.exit(1);
  }
  console.log(`SITE TERMS CONTRACT PASS (${site.siteUrl || packKey}: /terms/ indexable and in the sitemap, all clauses, ${footers} footers link it${siteTerms.hasCrisisLine(packKey) ? ', 988 line on every footer and /terms/' : ''})`);
}

module.exports = { check, CLAUSES };

if (require.main === module) run();
