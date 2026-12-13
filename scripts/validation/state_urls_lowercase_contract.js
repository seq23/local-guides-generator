#!/usr/bin/env node
/* eslint-disable no-console */
'use strict';
/**
 * Hard-fail: state URLs are lowercase (/states/ca/, /states/ca/next-steps/) and
 * legacy uppercase URLs 301 permanently to them (Search Readiness item b11).
 *
 * Checks against dist/ (one pack per run, invoked per pack by build_all_packs.js):
 *   1. dist/states/ exists and has at least one lowercase two-letter state dir
 *   2. no directory under dist/states/ contains uppercase letters
 *   3. every built /states/<st>/ (and /states/<st>/next-steps/ when built) has
 *      both bare and trailing-slash uppercase->lowercase 301 lines in dist/_redirects
 *   4. no sitemap*.xml <loc> and no built page's canonical/internal href uses
 *      /states/[A-Z]{2}/
 */
const fs = require('fs');
const path = require('path');
const { existsExactCase } = require('../lib/state_routes');

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function checkDist(distDir) {
  const problems = [];
  const statesDir = path.join(distDir, 'states');
  if (!fs.existsSync(statesDir)) return ['dist/states/ is missing'];
  const dirs = fs.readdirSync(statesDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  if (!dirs.length) return ['dist/states/ has no state directories'];

  const redirectsPath = path.join(distDir, '_redirects');
  const redirectLines = fs.existsSync(redirectsPath)
    ? new Set(fs.readFileSync(redirectsPath, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean))
    : new Set();

  for (const d of dirs) {
    if (!/^[a-z]{2}$/.test(d.name)) {
      problems.push(`dist/states/${d.name}/ is not a lowercase two-letter state code`);
      continue;
    }
    const st = d.name;
    const upper = st.toUpperCase();
    if (existsExactCase(distDir, path.join('states', st, 'index.html'))) {
      for (const line of [`/states/${upper} /states/${st}/ 301`, `/states/${upper}/ /states/${st}/ 301`]) {
        if (!redirectLines.has(line)) problems.push(`missing 301 in _redirects: "${line}"`);
      }
    }
    if (existsExactCase(distDir, path.join('states', st, 'next-steps', 'index.html'))) {
      for (const line of [`/states/${upper}/next-steps /states/${st}/next-steps/ 301`, `/states/${upper}/next-steps/ /states/${st}/next-steps/ 301`]) {
        if (!redirectLines.has(line)) problems.push(`missing 301 in _redirects: "${line}"`);
      }
    }
  }

  const files = walk(distDir);
  for (const f of files) {
    const base = path.basename(f);
    if (/^sitemap.*\.xml$/i.test(base)) {
      const xml = fs.readFileSync(f, 'utf8');
      const m = xml.match(/<loc>[^<]*\/states\/[A-Z]{2}\//);
      if (m) problems.push(`${path.relative(distDir, f)}: uppercase state URL in sitemap (${m[0]})`);
    } else if (base.endsWith('.html')) {
      const html = fs.readFileSync(f, 'utf8');
      const can = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["'][^"']*\/states\/[A-Z]{2}\/[^"']*["']/);
      if (can) problems.push(`${path.relative(distDir, f)}: uppercase state URL in canonical`);
      const href = html.match(/href=["'](?:https?:\/\/[^"']+)?\/states\/[A-Z]{2}\//);
      if (href) problems.push(`${path.relative(distDir, f)}: uppercase state link (${href[0]})`);
    }
  }

  return problems;
}

function run() {
  const root = path.resolve(__dirname, '..', '..');
  const distDir = process.env.LKG_DIST_DIR ? path.resolve(process.env.LKG_DIST_DIR) : path.join(root, 'dist');
  const problems = checkDist(distDir);
  if (problems.length) {
    console.error('FAIL: state URLs lowercase contract');
    for (const p of problems.slice(0, 30)) console.error('  - ' + p);
    if (problems.length > 30) console.error(`  ... and ${problems.length - 30} more`);
    process.exit(1);
  }
  const statesCount = fs.readdirSync(path.join(distDir, 'states'), { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  console.log(`✅ STATE URLS LOWERCASE CONTRACT PASS (${statesCount} lowercase state dir(s), uppercase 301s verified, zero uppercase state links/sitemaps)`);
}

module.exports = { checkDist, run };
if (require.main === module) run();
