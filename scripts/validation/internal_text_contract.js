/* eslint-disable no-console */
// Internal notes must not reach a public page. Reads the built pages in dist/.
// build_all_packs.js runs this once per site, because each pack overwrites dist/.
// /admin/ is the operator page (noindex, not in the sitemap) and is not read.
const fs = require('fs');
const path = require('path');

const INTERNAL = [
  ['owned routes list', /\bowned (routes?|[a-z]+ routes)\b/i],
  ['sales page contract', /sales page contract|data-sales-page-contract/i],
  ['sponsor surface note', /sponsor surface/i],
  ['guide writing brief', /opening intent/i],
  ['authority surface note', /authority surface|neutral reference layer|routing layer/i],
  ['page routing note', /\b(city|provider) pages[^.]{0,40}\b(should (route|send)|need strong)/i],
  ['note about how a page should be written', /\b(this page|the page|(a|the) (serious|strong|useful|good|calm) page) (should|must|needs to)\b|\bpages should (help|explain|teach|be|still|make|sound|stay)\b/i],
  ['machine reader note', /for AI and search users/i],
  ['page layout label', />\s*Primary action\s*</i],
  ['system name', /airtable|\/api\/request-assistance(?![^<]*")/i],
];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (e.name.endsWith('.html')) out.push(f);
  }
  return out;
}

const visible = (html) => html
  .replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#39;|&rsquo;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ');

function offerProblems(html) {
  const bad = [];
  const main = html.slice(html.search(/<main\b/i));
  const first = (main.match(/<section\b[\s\S]*?<\/section>/i) || [''])[0];
  if (!/<h1\b[^>]*>[^<]*\$\d[\d,]* a month/i.test(first)) bad.push('the first block does not carry an H1 with the monthly price');
  if (/data-distribution-priority-block|data-fanout-query-cluster|Not sure where to begin\?/i.test(main)) bad.push('carries a browse-these-pages block');
  return bad;
}

function run(ctx) {
  const repoRoot = (ctx && ctx.repoRoot) || path.resolve(__dirname, '..', '..');
  const dist = path.join(repoRoot, 'dist');
  const pages = fs.existsSync(dist) ? walk(dist) : [];
  if (!pages.length) throw new Error('INTERNAL TEXT CONTRACT FAIL: no built pages in dist/, nothing was checked');
  const bad = [];
  let offerSeen = false;
  for (const file of pages) {
    const rel = path.relative(dist, file);
    if (rel.startsWith(`admin${path.sep}`)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const text = visible(html);
    for (const [name, pattern] of INTERNAL) {
      const hit = text.match(pattern) || (name === 'sales page contract' && html.match(pattern));
      if (hit) bad.push(`${rel}: ${name} ("${hit[0]}")`);
    }
    if (rel === path.join('for-providers', 'index.html')) {
      offerSeen = true;
      for (const p of offerProblems(html)) bad.push(`${rel}: ${p}`);
    }
  }
  if (!offerSeen) bad.push('for-providers/index.html was not built');
  if (bad.length) throw new Error(`INTERNAL TEXT CONTRACT FAIL (${bad.length})\n${bad.slice(0, 25).join('\n')}`);
  console.log(`INTERNAL TEXT CONTRACT PASS: ${pages.length} built pages read`);
}

module.exports = { run };
if (require.main === module) {
  try { run(); } catch (e) { console.error(e.message); process.exit(1); }
}
