const fs = require('fs');
const path = require('path');
const { textOf } = require('../lib/html_text');
const { softLimit } = require('./lib/soft_limit');

// Exact retained routes come from the reviewed kept ledger. Zero routes fail;
// disappearing and unexpected guides both fail, regardless of the count.
const RULES = {
  dentistry: { dir: 'data/page_sets/examples/dentistry_global_pages', pack: 'data/page_sets/examples/dentistry_v1.json', minWords: 260 },
  neuro: { dir: 'data/page_sets/examples/neuro_global_pages', pack: 'data/page_sets/examples/neuro_v1.json', minWords: 220 },
  trt: { dir: 'data/page_sets/examples/trt_global_pages', pack: 'data/page_sets/examples/trt_v1.json', minWords: 220 },
  pi: { dir: 'data/page_sets/examples/pi_global_pages', pack: 'data/page_sets/examples/pi_v1.json', minWords: 260 },
  uscis_medical: { dir: 'data/page_sets/examples/uscis_medical_global_pages', pack: 'data/page_sets/examples/uscis_medical_v1.json', minWords: 220 }
};

// The section ids every guide of a vertical carries: the canonical guide shape. One list, read
// here and by the search loop's missing-guide builder (scripts/search_loop/canonical_loop.mjs).
const SECTION_IDS = {
  dentistry: ['definition', 'cost', 'recovery', 'candidacy', 'questions', 'red-flags', 'next-steps'],
  neuro: ['definition', 'pricing', 'trust', 'process', 'questions', 'next-steps'],
  uscis_medical: ['quick-answer', 'cost', 'documents', 'process', 'questions', 'next-steps'],
  trt: ['definition', 'cost', 'safety', 'candidacy', 'questions', 'red-flags', 'next-steps'],
  pi: ['definition', 'when-to-call', 'cost', 'evidence', 'questions', 'red-flags', 'next-steps'],
};

// Every /guides/ redirect source of a pack must have no source file left, and
// its target must be the guides hub or a guide that still has one.
function checkRetired(repoRoot, vertical, rule, routes, issues) {
  const pack = JSON.parse(fs.readFileSync(path.join(repoRoot, rule.pack), 'utf8'));
  for (const row of pack.legacyRedirects || []) {
    const from = String(row.from || '').replace(/\/+$/, '') + '/';
    const to = String(row.to || '');
    if (!from.startsWith('/guides/')) continue;
    if (routes.has(from)) issues.push(`${vertical}: ${from} is a redirect source but still has a guide file`);
    if (to.startsWith('/guides/') && to !== '/guides/' && !routes.has(to)) issues.push(`${vertical}: ${from} redirects to ${to}, which has no guide file`);
  }
}

function wordsFromHtml(html) {
  return textOf(html, { decode: false })
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

const WORD_WARN_BAND = 20;

// One guide file against its vertical's shape. Used by run() below and by the search loop's
// missing-guide gate, so a new guide meets the same bar before it is written.
// The word count is split by who wrote the text:
//  - committed guides (run()): minWords is our own copy's target, so it only warns
//    (owner rule no-petty-tests, lib/soft_limit.js); a guide with no body text fails.
//  - a model draft (the search loop's gate): draftShort, under minWords - WORD_WARN_BAND, is
//    refused before it is written. That is a generator contract and stays strict.
function checkGuide(vertical, json, file = json.route) {
  const rule = RULES[vertical];
  const issues = [];
  if (!String(json.route || '').startsWith('/')) issues.push(`${vertical}: ${file} missing route`);
  if (!String(json.title || '').trim()) issues.push(`${vertical}: ${file} missing title`);
  const html = String(json.main_html || '');
  const words = wordsFromHtml(html);
  if (!words) issues.push(`${vertical}: ${file} has no body text`);
  const failBelow = rule ? rule.minWords - WORD_WARN_BAND : 0;
  const draftShort = words && words < failBelow ? `${vertical}: ${file} is below the draft floor (${words} < ${failBelow} words)` : null;
  (SECTION_IDS[vertical] || []).forEach((sectionId) => {
    if (!html.includes(`id="${sectionId}"`)) issues.push(`${vertical}: ${file} missing #${sectionId}`);
  });
  if (vertical === 'pi') {
    if (!/(timing|24 to 72 hours|24-72|urgent|early)/i.test(html)) issues.push(`${vertical}: ${file} missing timing or urgency language`);
    if (!/(photo|record|timeline|witness|medical|document)/i.test(html)) issues.push(`${vertical}: ${file} missing evidence-specific language`);
    if (!/(do not|don't|avoid|be careful|slow down|cautious|pressure)/i.test(html)) issues.push(`${vertical}: ${file} missing what-not-to-do / caution language`);
  }
  return { issues, words, draftShort };
}

function run() {
  const repoRoot = path.join(__dirname, '..', '..');
  const issues = [];
  Object.entries(RULES).forEach(([vertical, rule]) => {
    const dir = path.join(repoRoot, rule.dir);
    if (!fs.existsSync(dir)) {
      issues.push(`${vertical}: missing guide directory ${rule.dir}`);
      return;
    }
    // Kindle book companions (route /amazon/...) share the folder but are not guides: their URL is
    // printed inside a book and they carry the next step, not a guide's sections (8 Nov 2026).
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !['guides.json', 'home.json'].includes(f))
      .filter((f) => !String(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).route || '').startsWith('/amazon/'));
    const kept = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/page_quality/kept_guides.json'), 'utf8'))[vertical];
    if (!Array.isArray(kept) || !kept.length) issues.push(`${vertical}: retained guide ledger is empty`);
    const routes = new Set(files.map((file) => String(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).route || '')));
    for (const route of kept || []) if (!routes.has(route)) issues.push(`${vertical}: retained guide missing: ${route}`);
    for (const route of routes) if (!(kept || []).includes(route)) issues.push(`${vertical}: guide is not in the reviewed kept ledger: ${route}`);
    checkRetired(repoRoot, vertical, rule, routes, issues);
    files.forEach((file) => {
      const fp = path.join(dir, file);
      const json = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const r = checkGuide(vertical, json, file);
      issues.push(...r.issues);
      if (r.words) softLimit(r.words, { min: rule.minWords, label: `${vertical} ${file} words` });
    });
  });

  if (issues.length) {
    console.error('VERTICAL GUIDE DEPTH FAIL');
    issues.forEach((msg) => console.error(` - ${msg}`));
    process.exit(1);
  }
  console.log('✅ VERTICAL GUIDE DEPTH PASS');
}

module.exports = { run, checkGuide, SECTION_IDS, RULES };
