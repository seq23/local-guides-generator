const fs = require('fs');
const path = require('path');
const { textOf } = require('../lib/html_text');

const REQUIRED_DISCLAIMER = 'Educational only. Not legal advice. No endorsements or rankings.';
// Legal-risk wording: a promise of an outcome or a dollar figure on a PI page.
// These block (risk brain; owner ruling 2 Nov 2026 keeps them).
const BANNED_PHRASES = [
  'guaranteed win',
  'guaranteed outcome',
  'guarantee you',
  'million-dollar',
  'we win big'
];
// Tone only: pushy, but not a legal risk. Reported as a note, never blocking
// (owner ruling 2 Nov 2026: wording/style checks never block).
const TONE_PHRASES = [
  'call now',
  'act now',
  'limited time'
];
const SENSITIVE_GUIDES = [
  'brain-injury.json',
  'spinal-cord-injury.json',
  'medical-malpractice.json',
  'nursing-home-abuse.json',
  'wrongful-death.json',
  'catastrophic-injury.json',
  'burn-injury.json',
  'bystander-injuries-near-law-enforcement.json',
  'injuries-during-immigration-enforcement.json',
  'vehicle-collisions-near-law-enforcement-activity.json'
];

// Spry brain, "Accident guides / PI law firms" (1 Nov 2026): on theaccidentguides.com
// no "best/top/expert" wording about lawyers, and an explicit "we do not endorse or
// recommend any lawyer" line on every page. Checked on the built PI pages (the footer
// carries the line, scripts/build_city_sites.js PI_NO_ENDORSE_LINE) and on the sources.
const NO_ENDORSE_RE = /we do not endorse or recommend any lawyer/i;
// Risk brain R-LEAD-06 with her call of 27 Nov 2026 ("Free for now"): this sentence, word for word,
// on every built PI page. Written out here on purpose, not imported from scripts/lib/pi_offer.js, so
// a changed or dropped sentence in the renderer fails this check instead of passing with it.
const PI_LISTING_SENTENCE = 'We do not endorse or recommend any lawyer. Listings are free for now; firms may pay to be listed later.';
// R-LEAD-05 / R-LEAD-06: no sentence may say a firm or provider pays a referral, per-case or
// share-of-fee charge. A hard legal stop, so code checks the sentence shape; protective sentences
// ("not a referral service", "we do not collect referral fees") carry a negation and never pay.
const PAY_RE = /\bpa(?:y|ys|id|ying)\b/i;
const PAYER_RE = /\b(?:firms?|lawyers?|attorneys?|providers?|practices?)\b/i;
// A referral or per-case fee always counts. A percentage or share counts only when it is paid to us
// ("firms pay us 10% of their fee"): the guides themselves explain contingency fees a client pays.
const PER_CASE_FEE_RE = /\b(?:referral|per[- ](?:case|lead|client|signed case))\b|\bfor each (?:case|lead|client)\b|(?:\bpercentage\b|\bshare of\b|%\s*of)(?=[\s\S]*\b(?:us|this site|the guides?|the industry guides)\b)|\b(?:us|this site|the guides?|the industry guides)\b(?=[\s\S]*(?:\bpercentage\b|\bshare of\b|%\s*of))/i;
const NEGATION_RE = /\b(?:not|never|no)\b|n['’]t\b/i;

// Each clause (split at . ! ? ; and block boundaries) that names a payer, a pay verb and a per-case
// kind of fee, with no negation before the pay verb ("firms never pay…" is protective).
function feeSentences(text) {
  return String(text)
    .split(/(?<=[.!?;])\s+|\s\|\s/)
    .map((x) => x.trim())
    .filter((x) => {
      const pay = x.match(PAY_RE);
      return pay && PAYER_RE.test(x) && PER_CASE_FEE_RE.test(x) && !NEGATION_RE.test(x.slice(0, pay.index));
    });
}
const LAWYER_SUPERLATIVE_RE = /\b(best|top|top-rated|expert|leading|premier)[”"]?\s+(?:[a-z-]+\s+){0,2}(lawyers?|attorneys?|law firms?|firms?|counsel)\b|\bwho (is|are) the best\b/i;

function visibleText(html) {
  // A cell, item, heading or paragraph end is a boundary: "Expert witnesses" in one table
  // cell and "Attorney time" in the next are not one phrase.
  const ends = Object.fromEntries(['td', 'th', 'li', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'tr', 'dt', 'dd', 'summary', 'section', 'a', 'button', 'label', 'option'].map((t) => [t, ' | ']));
  return textOf(html, { ends, decode: false, collapse: false })
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");
}

function listHtml(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".html")) out.push(p);
    }
  };
  walk(dir);
  return out;
}

function checkBuiltPiPages(distDir) {
  const issues = [];
  const pages = listHtml(distDir).filter((p) => !/[\\/](admin)[\\/]/.test(p));
  if (!pages.length) return [`dist has no HTML pages to check (${distDir})`];
  for (const p of pages) {
    const text = visibleText(fs.readFileSync(p, "utf8"));
    const rel = path.relative(distDir, p);
    if (!NO_ENDORSE_RE.test(text)) issues.push(`${rel}: missing the "we do not endorse or recommend any lawyer" line`);
    if (!text.includes(PI_LISTING_SENTENCE)) issues.push(`${rel}: missing the R-LEAD-06 sentence, word for word: "${PI_LISTING_SENTENCE}"`);
    for (const f of feeSentences(text)) issues.push(`${rel}: says a firm pays a referral or per-case fee: "${f.slice(0, 160)}"`);
    const m = text.match(LAWYER_SUPERLATIVE_RE);
    if (m) issues.push(`${rel}: superlative wording about lawyers: "${m[0]}"`);
  }
  return issues;
}

function run({ site, distDir } = {}) {
  const isPiBuild = /pi_v1\.json$/.test(String((site && site.pageSetFile) || ""));
  const dist = distDir || path.join(__dirname, "..", "..", "dist");
  const distIssues = isPiBuild && fs.existsSync(dist) ? checkBuiltPiPages(dist) : [];
  const tone = [];
  const sourceIssues = runSources(tone);
  const all = [...distIssues, ...sourceIssues];
  for (const t of tone.slice(0, 20)) console.log(`NOTE (tone, not blocking): ${t}`);
  if (all.length) {
    console.error("PI TRUST / TONE FAIL");
    all.slice(0, 40).forEach((issue) => console.error(` - ${issue}`));
    if (all.length > 40) console.error(` ... and ${all.length - 40} more`);
    process.exit(1);
  }
  console.log(`✅ PI TRUST / TONE PASS${isPiBuild ? " (built PI pages checked)" : ""}`);
}

function runSources(tone = []) {
  const repoRoot = path.join(__dirname, '..', '..');
  const dir = path.join(repoRoot, 'data', 'page_sets', 'examples', 'pi_global_pages');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !['guides.json', 'home.json'].includes(f));
  const issues = [];

  for (const file of files) {
    const fp = path.join(dir, file);
    const json = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const html = String(json.main_html || '');
    const lower = html.toLowerCase();

    if (!html.includes(REQUIRED_DISCLAIMER)) {
      issues.push(`${file}: missing PI disclaimer`);
    }

    for (const phrase of BANNED_PHRASES) {
      if (lower.includes(phrase)) issues.push(`${file}: legal-risk phrase "${phrase}"`);
    }
    for (const phrase of TONE_PHRASES) {
      if (lower.includes(phrase)) tone.push(`${file}: pushy phrase "${phrase}"`);
    }

    if (SENSITIVE_GUIDES.includes(file)) {
      if (!/(safety|stability|needs)[^<]{0,80}?comes first/i.test(html)) {
        issues.push(`${file}: sensitive PI page missing safety-first language`);
      }
      if (!/record|timeline|document/i.test(html)) {
        issues.push(`${file}: sensitive PI page missing records/timeline language`);
      }
      if (!/cost|fee/i.test(html)) {
        issues.push(`${file}: sensitive PI page missing cost clarity language`);
      }
    }
  }

  // Every PI source, the hub and the homepage included.
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const json = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const srcText = visibleText(json.main_html || '');
    const m = srcText.match(LAWYER_SUPERLATIVE_RE);
    if (m) issues.push(`${file}: superlative wording about lawyers: "${m[0]}"`);
    for (const f of feeSentences(srcText)) issues.push(`${file}: says a firm pays a referral or per-case fee: "${f.slice(0, 160)}"`);
  }
  return issues;
}

module.exports = { run, checkBuiltPiPages, feeSentences, PI_LISTING_SENTENCE, LAWYER_SUPERLATIVE_RE, NO_ENDORSE_RE, REQUIRED_DISCLAIMER, BANNED_PHRASES, TONE_PHRASES, runSources };
