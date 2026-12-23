/* eslint-disable no-console */
// Internal notes must not reach a public page. Reads everything in dist/.
// build_all_packs.js runs this once per site, because each pack overwrites dist/.
// The check that cannot miss a note: each note is kept in its page source's
// internal_notes list, and none of those strings may be in any built text file
// (page text, attribute, comment, script, structured data, feed or data file).
// The word patterns below are a second net for a note typed straight into a page.
const fs = require('fs');
const path = require('path');
const { Parser } = require('htmlparser2');
const { textOf } = require('../lib/html_text');
const { allNotes } = require('../lib/page_content');

const INTERNAL = [
  ['owned routes list', /\bowned (routes?|[a-z]+ routes)\b/i],
  ['sales page contract', /sales page contract|data-sales-page-contract/i],
  ['sponsor surface note', /sponsor surface/i],
  ['guide writing brief', /opening intent/i],
  ['authority surface note', /authority surface|neutral reference layer|routing layer/i],
  ['page routing note', /\b(city|provider) pages[^.]{0,40}\b(should (route|send)|need strong)/i],
  ['note about how a page should be written', /\b(this page|the page|(a|the) (serious|strong|useful|good|calm) page) (should|must|needs to)\b|\bpages should (help|explain|teach|be|still|make|sound|stay)\b/i],
  ['machine reader note', /for AI and search users/i],
  ['page layout label', /\bPrimary action\b/i],
  ['system name', /airtable|\/api\/request-assistance(?![^<]*")/i],
];

// A privacy page has to say who stores a request. That one sentence, on that one
// page, may name the company; anywhere else the name is still an internal note.
const PROCESSOR_SENTENCE = 'Companies that run our website, database and email store or carry it for us: Cloudflare, Airtable, Resend and our email provider.';

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else out.push(f);
  }
  return out;
}

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|pdf|zip|mp4|webm|mp3)$/i;
const unescapeCode = (s) => s
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\[nrt]/g, ' ')
  .replace(/\\(["'\\/])/g, '$1');
const squash = (s) => s.toLowerCase().replace(/\s+/g, '');

// Every string a browser would read out of the markup: text (joined across inline
// tags), attribute values and comments, with entities decoded.
function readOut(markup) {
  const text = [];
  const other = [];
  const parser = new Parser({
    ontext(t) { text.push(t); },
    onattribute(_, value) { other.push(value); },
    oncomment(c) { other.push(c); },
  }, { decodeEntities: true });
  parser.end(markup);
  return { text: text.join(''), other: other.join('\u0000') };
}

function noteProblems(dist, files, notes) {
  const needles = notes.map(({ note, file }) => {
    const needle = squash(readOut(note).text);
    if (!needle) throw new Error(`INTERNAL TEXT CONTRACT FAIL: a note in ${file} has no words to look for`);
    return { needle, file };
  });
  const bad = [];
  if (!needles.length) return bad;
  for (const file of files) {
    if (BINARY.test(file)) continue;
    const code = unescapeCode(fs.readFileSync(file, 'utf8'));
    const { text, other } = readOut(code);
    const haystack = [code, text, other].map(squash).join('\u0000');
    for (const n of needles) {
      if (haystack.includes(n.needle)) bad.push(`${path.relative(dist, file)}: carries an internal note from ${n.file}`);
    }
  }
  return bad;
}

// The senior site sells nothing, so its /for-providers/ must carry no price (23 Dec 2026).
// A site.json that cannot be read counts as a selling site, which demands the priced heading.
function sellsNothing(repoRoot) {
  try {
    return /senior_living_v1\.json$/.test(String(JSON.parse(fs.readFileSync(path.join(repoRoot, 'data', 'site.json'), 'utf8')).pageSetFile || ''));
  } catch (_) { return false; }
}

function offerProblems(html, free) {
  const bad = [];
  const main = html.slice(html.search(/<main\b/i));
  const first = (main.match(/<section\b[\s\S]*?<\/section>/i) || [''])[0];
  if (free) {
    if (!/<h1\b/i.test(first)) bad.push('the first block does not carry an H1');
    if (/\$\s?\d/.test(textOf(main))) bad.push('carries a price, on a site that sells nothing');
  } else if (!/<h1\b[^>]*>[^<]*\$\d[\d,]* a month/i.test(first)) bad.push('the first block does not carry an H1 with the monthly price');
  if (/data-distribution-priority-block|data-fanout-query-cluster|Not sure where to begin\?/i.test(main)) bad.push('carries a browse-these-pages block');
  return bad;
}

function run(ctx) {
  const repoRoot = (ctx && ctx.repoRoot) || path.resolve(__dirname, '..', '..');
  const dist = path.join(repoRoot, 'dist');
  const files = fs.existsSync(dist) ? walk(dist) : [];
  const pages = files.filter((f) => f.endsWith('.html'));
  if (!pages.length) throw new Error('INTERNAL TEXT CONTRACT FAIL: no built pages in dist/, nothing was checked');
  const bad = noteProblems(dist, files, allNotes(repoRoot));
  let offerSeen = false;
  for (const file of pages) {
    const rel = path.relative(dist, file);
    const html = fs.readFileSync(file, 'utf8');
    const full = textOf(html);
    const text = rel === path.join('privacy', 'index.html') ? full.replace(PROCESSOR_SENTENCE, '') : full;
    for (const [name, pattern] of INTERNAL) {
      const hit = text.match(pattern) || (name === 'sales page contract' && html.match(pattern));
      if (hit) bad.push(`${rel}: ${name} ("${hit[0]}")`);
    }
    if (rel === path.join('for-providers', 'index.html')) {
      offerSeen = true;
      for (const p of offerProblems(html, sellsNothing(repoRoot))) bad.push(`${rel}: ${p}`);
    }
  }
  if (!offerSeen) bad.push('for-providers/index.html was not built');
  if (bad.length) throw new Error(`INTERNAL TEXT CONTRACT FAIL (${bad.length})\n${bad.slice(0, 25).join('\n')}`);
  console.log(`INTERNAL TEXT CONTRACT PASS: ${pages.length} built pages and ${files.length} files read`);
}

module.exports = { run, noteProblems };
if (require.main === module) {
  try { run(); } catch (e) { console.error(e.message); process.exit(1); }
}
