// The owner page is not published.
//
// /admin/ showed which places are sold, reserved or free, and to whom, to anyone who typed the
// address: the guide sites are static files and have no sign-in for a person (only the tick API
// has a token). So it is retired from the public build. data/global_pages/admin.json and its
// builders are kept for the day a real sign-in exists. This contract fails the build if the page,
// in any spelling of its address, or any part of it, is back in dist/.
const fs = require('fs');
const path = require('path');

const OWNER_PATH = /(^|\/)admin(\.[a-z0-9]+)?(\/|$)/i;
const OWNER_MARKUP = /data-admin-[a-z-]+=|href\s*=\s*["'](?:https?:\/\/[^"'\/]+)?\/admin(?:\.html)?(?=[\/"'?#])/i;
const TEXT_FILE = /\.(html?|json|jsonl|txt|xml|js|css|csv|md|svg)$|(^|\/)_(redirects|headers)$/i;
// Instructions to staff about a build belong in dist-ops/, beside dist/.
const STAFF_FILE = /^distribution-(readme|checklist|summary)\.txt$/i;
// Sponsor folders are for images; a note to whoever fills them is not for readers.
const ASSET_NOTE = /^assets\/sponsors\/.*\.(txt|md)$/i;

function walk(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) { out.push({ rel: `${rel}/`, abs: null }); walk(abs, rel, out); }
    else out.push({ rel, abs });
  }
  return out;
}

function run({ repoRoot = process.cwd() } = {}) {
  const dist = path.join(repoRoot, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('ADMIN PAGE CONTRACT FAIL: dist/index.html is missing, so the build was not read');
  const found = [];
  for (const { rel, abs } of walk(dist, '', [])) {
    if (OWNER_PATH.test(rel)) { found.push(`${rel}: an owner page is published`); continue; }
    if (STAFF_FILE.test(rel)) { found.push(`${rel}: a staff working file is published`); continue; }
    if (ASSET_NOTE.test(rel)) { found.push(`${rel}: a text file of instructions is published with the sponsor images`); continue; }
    if (abs && TEXT_FILE.test(rel) && OWNER_MARKUP.test(fs.readFileSync(abs, 'utf8'))) found.push(`${rel}: carries owner-page markup or a link to it`);
  }
  if (found.length) {
    throw new Error(`ADMIN PAGE CONTRACT FAIL (${found.length}):\n - ${found.slice(0, 20).join('\n - ')}`);
  }
  console.log('✅ ADMIN PAGE CONTRACT PASS (no owner page or staff file in dist)');
}

module.exports = { run };
if (require.main === module) run();
