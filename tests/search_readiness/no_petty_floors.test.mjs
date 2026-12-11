// Owner rule no-petty-tests (6 Dec 2026, replacing the 2 Nov 2026 75% ruling):
// a count or size of our own text never fails a build, it only warns within 10%
// of its limit or past it; a missing or empty value still fails. Tone wording is
// a note; the weekly cap holds publishing, not merges. Each test drives the real
// helper or validator on both sides of the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const { judge, softLimit } = require('../../scripts/validation/lib/soft_limit');
const depth = require('../../scripts/validation/vertical_guide_depth_contract');
const { brandedTitle, fitLength } = require('../../scripts/lib/search_readiness_policy');

const tmp = (t, tag) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `petty-${tag}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const node = (script, { cwd = ROOT, env = {}, args = [] } = {}) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
  cwd, env: { ...process.env, ...env }, encoding: 'utf8',
});
const words = (n, tag = 'w') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ');

test('soft limit: warns within 10% or past a limit, never fails; only missing fails', (t) => {
  // A ceiling of 100: 89 is clear, 90 is inside the cushion, 100 and past it warn.
  assert.equal(judge(89, { max: 100 }), 'ok');
  assert.equal(judge(90, { max: 100 }), 'warn');
  assert.equal(judge(100, { max: 100 }), 'warn');
  assert.equal(judge(5000, { max: 100 }), 'warn');
  // A floor of 100: 111 is clear, 110 is inside the cushion, anything under warns.
  assert.equal(judge(111, { min: 100 }), 'ok');
  assert.equal(judge(110, { min: 100 }), 'warn');
  assert.equal(judge(1, { min: 100 }), 'warn');
  assert.equal(judge(50, { min: 40, max: 60 }), 'ok');
  // Not there or not measurable: the one hard fail.
  for (const v of [0, -1, NaN, Infinity, undefined, null, '120']) assert.equal(judge(v, { min: 100 }), 'missing', String(v));
  const lines = [];
  t.mock.method(console, 'warn', (m) => lines.push(m));
  assert.equal(softLimit(95, { max: 100, label: 'fixture words' }), 'warn');
  assert.equal(softLimit(50, { max: 100, label: 'fixture words' }), 'ok');
  assert.equal(softLimit(0, { max: 100, label: 'fixture words' }), 'missing');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^SOFT LIMIT fixture words: 95\b/);
});

test('guide depth: a short committed guide warns, an empty one fails, a short model draft is refused', () => {
  const sections = depth.SECTION_IDS.pi.map((id) => `<h2 id="${id}">${id}</h2><p>Be careful early: keep every medical record and photo.</p>`).join('');
  const guide = (body) => ({ route: '/guides/x/', title: 'X', main_html: body });
  const short = depth.checkGuide('pi', guide(sections), 'x.json');
  assert.deepEqual(short.issues, [], short.issues.join('; '));
  assert.ok(short.words > 0 && short.words < depth.RULES.pi.minWords - 20, String(short.words));
  assert.match(short.draftShort, /below the draft floor/);
  const empty = depth.checkGuide('pi', guide(''), 'x.json');
  assert.ok(empty.issues.some((i) => /has no body text/.test(i)), empty.issues.join('; '));
  const long = depth.checkGuide('pi', guide(sections + `<p>${words(400)}</p>`), 'x.json');
  assert.equal(long.draftShort, null);
});

test('meta contract: a short title or description passes with a warning; an empty one fails', (t) => {
  const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/site.json'), 'utf8'));
  const dir = tmp(t, 'meta');
  const page = (route, title, desc) => {
    fs.mkdirSync(path.join(dir, route), { recursive: true });
    fs.writeFileSync(path.join(dir, route, 'index.html'), `<html><head><title>${title}</title><meta name="description" content="${desc}"></head><body></body></html>`);
  };
  page('a', `A | ${site.brandName}`, 'Short one.');
  // Clear of both cushions: a 50-character title, a 135-character description.
  page('b', `${'Bee page '.repeat(6).slice(0, Math.max(1, 47 - site.brandName.length)).trim()} | ${site.brandName}`, 'Fixture description of a page, written long enough. '.repeat(3).slice(0, 135));
  const env = { PAGES_OUT_DIR: path.relative(ROOT, dir) };
  let r = node('scripts/validation/meta_length_uniqueness_contract.js', { env });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /SOFT LIMIT description length: 1 page/);
  page('a', `A | ${site.brandName}`, '');
  r = node('scripts/validation/meta_length_uniqueness_contract.js', { env });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /description is missing or empty/);
});

test('PI wording: outcome and dollar promises stay blocking; pushy tone is a note', () => {
  const pi = require('../../scripts/validation/pi_trust_tone_contract');
  for (const p of ['guaranteed win', 'guaranteed outcome', 'million-dollar', 'we win big']) assert.ok(pi.BANNED_PHRASES.includes(p), p);
  for (const p of ['call now', 'act now', 'limited time']) {
    assert.ok(!pi.BANNED_PHRASES.includes(p), p);
    assert.ok(pi.TONE_PHRASES.includes(p), p);
  }
});

test('generator trims over-long head copy and keeps the brand', () => {
  const t = brandedTitle('A very long editorial heading about car accident settlements and what they cost in Ohio', 'https://theaccidentguides.com', 'The Accident Guides');
  assert.ok(t.length <= 65, t);
  assert.match(t, /… \| The Accident Guides$/);
  assert.equal(fitLength('short', 160), 'short');
  assert.ok(fitLength(words(60), 160).length <= 160);
});

test('cadence: the weekly cap blocks the publish lane and is a warning in the merge lane', (t) => {
  const dir = tmp(t, 'cadence');
  fs.mkdirSync(path.join(dir, 'data/cadence'), { recursive: true });
  const urls = Array.from({ length: 6 }, (_, i) => `https://example.org/p${i}/`);
  fs.writeFileSync(path.join(dir, 'sitemap.xml'), urls.map((u) => `<url><loc>${u}</loc><lastmod>2026-11-01</lastmod></url>`).join(''));
  const ledger = JSON.stringify({ urls: [urls[0]], by_host: { 'example.org': [urls[0]] } });
  const run = (lane) => {
    fs.writeFileSync(path.join(dir, 'data/cadence/known_urls.json'), ledger);
    return node('scripts/cadence_gate.js', { cwd: dir, env: { CADENCE_TODAY: '2026-11-02' }, args: lane ? ['--lane', lane] : [] });
  };
  let r = run(null);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCK +weekly_cap: 5 URLs are new/);
  r = run('merge');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /WARN +weekly_cap: 5 URLs are new.*merge lane/);
  // Merge lane still blocks the other conditions: an undated URL.
  fs.writeFileSync(path.join(dir, 'sitemap.xml'), '<url><loc>https://example.org/p0/</loc></url>');
  r = run('merge');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCK +no_freshness_signal/);
});

test('answer wording: the generator seats a question heading and a self-contained first sentence', () => {
  const { seatAnswerShape, selfContainedFirst } = require('../../scripts/lib/answer_shape_seat');
  const page = (heading, span) => `<main><h1>USCIS medical exam: costs</h1><h2>${heading}</h2>` +
    `<p data-citation-summary-answer="true">${span}</p><div data-content-block="recommendation_summary"></div></main>`;
  // Render-time: the label becomes the house question; a page in shape is untouched.
  const seated = seatAnswerShape(page('Short answer', 'The exam costs money.'), 'guides/x');
  assert.match(seated, /<h2>USCIS medical exam: what should you know before you decide\?<\/h2>/);
  const inShape = page('What does it cost?', 'The exam costs money.');
  assert.equal(seatAnswerShape(inShape, 'guides/x'), inShape);
  // Composition: a span never opens on a dangling sentence.
  assert.deepEqual(selfContainedFirst(['It is required.', 'The I-693 exam is required.', 'Bring records.']),
    ['The I-693 exam is required.', 'It is required.', 'Bring records.']);
});

test('tier runner: a passing validator\'s soft-limit lines are shown; a failing one still fails', (t) => {
  const dir = tmp(t, 'tier');
  fs.mkdirSync(path.join(dir, 'scripts/validation'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data/contracts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts/validation/run_validator_tier.js'), path.join(dir, 'scripts/validation/run_validator_tier.js'));
  fs.writeFileSync(path.join(dir, 'data/contracts/validator_tiering_policy.json'), JSON.stringify({ hard_fail: ['scripts/validation/fx.js'], warning: [], developer: [] }));
  const fixture = (code) => fs.writeFileSync(path.join(dir, 'scripts/validation/fx.js'), `console.warn('SOFT LIMIT fixture words: 95 (soft target at most 100)'); process.exit(${code});`);
  const runTier = () => spawnSync(process.execPath, [path.join(dir, 'scripts/validation/run_validator_tier.js'), 'hard_fail'], { cwd: dir, encoding: 'utf8' });
  fixture(0);
  let r = runTier();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fx\.js: 1 soft limit warning\(s\), not blocking/);
  assert.match(r.stdout, /SOFT LIMIT fixture words: 95/);
  fixture(1);
  r = runTier();
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /VALIDATOR FAILED: scripts\/validation\/fx\.js/);
});
