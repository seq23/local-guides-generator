'use strict';

const fs = require('fs');
const path = require('path');

function stateRoute(abbr, child) {
  const hub = 'states/' + String(abbr).toLowerCase();
  return child ? hub + '/' + child : hub;
}

function stateAbbrFromRoute(route) {
  const match = String(route || '').match(/^\/?states\/([a-z]{2})\/?$/i);
  return match ? match[1].toUpperCase() : null;
}

function normalizeStateRoute(route) {
  return String(route || '').replace(
    /^(\/?states\/)([A-Za-z]{2})(\/|$)/,
    (_, prefix, abbr, tail) => prefix + abbr.toLowerCase() + tail
  );
}

// Case-sensitive existence check under rootDir so macOS APFS (case-insensitive)
// and Linux ext4 agree on /states/CA/ vs /states/ca/.
function existsExactCase(rootDir, relPath) {
  const parts = String(relPath || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  let cur = rootDir;
  for (const part of parts) {
    let entries;
    try { entries = fs.readdirSync(cur); } catch (_) { return false; }
    if (!entries.includes(part)) return false;
    cur = path.join(cur, part);
  }
  return fs.existsSync(cur);
}

module.exports = { stateRoute, stateAbbrFromRoute, normalizeStateRoute, existsExactCase };
