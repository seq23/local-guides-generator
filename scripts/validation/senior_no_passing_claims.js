// Fails if a senior page says a family is introduced or passed to a community. It always reads the
// senior page sources, and reads the built pages and llms files when dist/ holds the senior pack.
// --built: the senior build must be there (the pull request gate), so a source-only pass cannot count.
const fs = require('fs');
const path = require('path');
const { claimsPassing, sentences, pageText } = require('../lib/senior_passing_claims');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');
const SOURCES = path.join(ROOT, 'data', 'page_sets', 'examples', 'senior_living_global_pages');
const MIN_PAGES = 40;
// The gated, noindex operator page is one template shared by all six sites and is not for families.
const SKIP = new Set(['admin/index.html']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return /\.(html|json)$/.test(e.name) || /^llms.*\.txt$/.test(e.name) ? [full] : [];
  });
}

const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const found = [];
const judge = (where, text) => {
  for (const s of sentences(text)) if (claimsPassing(s)) found.push(`${where} :: ${s.slice(0, 200)}`);
};
const fail = (why) => { console.error(`SENIOR NO-PASSING CLAIMS FAIL: ${why}`); process.exit(1); };

const sources = walk(SOURCES);
if (!sources.length) fail(`no senior page sources in ${SOURCES}`);
for (const file of sources) {
  for (const s of strings(JSON.parse(fs.readFileSync(file, 'utf8')))) judge(path.relative(ROOT, file), pageText(s));
}

const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'site.json'), 'utf8'));
const built = /senior_living_v1\.json$/.test(String(site.pageSetFile || '')) && fs.existsSync(path.join(DIST, 'index.html'));
if (!built && process.argv.includes('--built')) fail('the senior pack is not built in dist/. Build it first.');
let read = 0;
if (built) {
  const files = walk(DIST).filter((f) => !f.endsWith('.json'));
  const pages = files.filter((f) => f.endsWith('.html')).length;
  if (pages < MIN_PAGES) fail(`read ${pages} built pages; expected at least ${MIN_PAGES}.`);
  for (const file of files) {
    const rel = path.relative(DIST, file);
    if (SKIP.has(rel)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    judge(`dist/${rel}`, file.endsWith('.html') ? pageText(raw) : raw);
    read += 1;
  }
}

if (found.length) {
  console.error(`SENIOR NO-PASSING CLAIMS FAIL: ${found.length} sentence(s) say a family is passed to a community:`);
  for (const line of found.slice(0, 30)) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`SENIOR NO-PASSING CLAIMS PASS: ${sources.length} page sources; ${built ? `${read} built files` : 'source only, senior pack not in dist'}`);
