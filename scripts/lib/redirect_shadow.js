// Which _redirects lines would hide something this build publishes.
//
// Cloudflare Pages follows a redirect whether or not a file answers the address
// (developers.cloudflare.com/pages/configuration/redirects/), so a rule over a
// live page takes that page off the site. A 301 must not sit on a page. A 302
// here means "this address was taken down", so it must not sit on any file.

const fs = require('fs');
const path = require('path');
const { existsExactCase } = require('./state_routes');

const isFile = (distDir, rel) => existsExactCase(distDir, rel) && fs.statSync(path.join(distDir, rel)).isFile();

function hasFile(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .some((e) => (e.isDirectory() ? hasFile(path.join(dir, e.name)) : true));
}

function shadowed(distDir, lines) {
  const problems = [];
  for (const line of lines) {
    const text = String(line).trim();
    if (!text || text.startsWith('#')) continue;
    const [from, , code = '302'] = text.split(/\s+/);
    if (!/^3\d\d$/.test(code)) continue;
    if (from.includes(':')) { problems.push(`${from}: a placeholder source cannot be checked`); continue; }
    const rel = from.replace(/^\/+/, '');
    if (from.includes('*')) {
      const dir = rel.slice(0, rel.indexOf('*')).replace(/\/+$/, '');
      const abs = path.join(distDir, dir);
      if (!from.endsWith('/*')) problems.push(`${from}: a splat must follow a slash`);
      else if ((dir === '' || existsExactCase(distDir, dir)) && hasFile(abs)) problems.push(`${from}: hides files this build publishes`);
      continue;
    }
    const bare = rel.replace(/\/+$/, '');
    const page = bare === '' || isFile(distDir, path.join(bare, 'index.html')) || isFile(distDir, `${bare}.html`)
      || (bare.endsWith('.html') && isFile(distDir, bare));
    if (page) problems.push(`${from}: is a live page and must not be redirected`);
    else if (code === '302' && isFile(distDir, bare)) problems.push(`${from}: is a published file and must not be redirected`);
  }
  return problems;
}

module.exports = { shadowed };
