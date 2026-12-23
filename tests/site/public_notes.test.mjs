// What a stranger must never read on a guide site: the owner's notes about a
// page, hidden data blocks, the owner page, and a promise about requests that
// no code keeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pageContent = require('../../scripts/lib/page_content.js');
const notesContract = require('../../scripts/validation/internal_text_contract.js');
const adminContract = require('../../scripts/validation/admin_page_contract.js');
const { publishSponsorAssets } = require('../../scripts/helpers/sponsor_catalog.js');
const { elementRanges } = require('../../scripts/lib/html_text.js');

const NOTE = 'Ask the office about the Tuesday list before writing this section';

function tmpRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-notes-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

function withRoot(files, fn) {
  const root = tmpRoot(files);
  try { return fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

const page = (extra) => JSON.stringify({ route: '/guides/x/', title: 'X', main_html: '<p>Hello</p>', ...extra });
const read = (extra) => withRoot({ 'data/global_pages/x.json': page(extra) },
  (root) => pageContent.readPage(path.join(root, 'data/global_pages/x.json')));

test('a note field nobody has taught the builder about stops the build', () => {
  assert.throws(() => read({ editor_note: NOTE }), /PAGE_FIELD_UNKNOWN.*editor_note/);
});

test('the notes field is never handed to a template, and must hold sentences', () => {
  const out = read({ internal_notes: [NOTE] });
  assert.ok(!JSON.stringify(out).includes(NOTE));
  assert.throws(() => read({ internal_notes: NOTE }), /PAGE_NOTES_MALFORMED/);
  assert.throws(() => read({ internal_notes: ['  '] }), /PAGE_NOTES_MALFORMED/);
});

test('comments and editing marks do not reach a page; the address guard comment does', () => {
  const out = read({ main_html: '<!-- todo: fix --><div data-folded-from="old page">Hi <!--email_off-->a@b.co<!--/email_off--></div>' });
  assert.equal(out.main_html, '<div>Hi <!--email_off-->a@b.co<!--/email_off--></div>');
});

test('a data block inside a page is refused', () => {
  const block = '<script type="application/json" id="inventory">{"slots":1}</script>';
  assert.throws(() => read({ route: '/for-providers/', main_html: block }), /PAGE_SCRIPT_NOT_ALLOWED/);
});

test('every page source of every site passes, and keeps its forms and scripts byte for byte', () => {
  assert.ok(pageContent.allNotes(ROOT).length > 0, 'no notes were read, so nothing is being guarded');
  let compared = 0;
  const parts = (html) => ['form', 'script']
    .flatMap((tag) => elementRanges(html, tag).map(([a, b]) => html.slice(a, b)));
  for (const file of pageContent.pageSourceFiles(ROOT)) {
    const before = parts(String(JSON.parse(fs.readFileSync(file, 'utf8')).main_html || ''));
    if (!before.length) continue;
    assert.deepEqual(parts(pageContent.readPage(file).main_html), before, path.relative(ROOT, file));
    compared += before.length;
  }
  assert.ok(compared > 0, 'no form or script was compared');
});

// --- The check on the built site --------------------------------------------

const sellPage = '<main><section><h1>Listing for $99 a month</h1></section></main>';

function built(files) {
  return withRoot({
    'data/global_pages/x.json': page({ internal_notes: [NOTE] }),
    'dist/for-providers/index.html': sellPage,
    ...files,
  }, (repoRoot) => notesContract.run({ repoRoot }));
}

test('a clean build passes the note check', () => {
  built({ 'dist/index.html': '<p>Ask the office about their hours</p>' });
});

const HIDING_PLACES = {
  'page text': ['dist/index.html', `<p>${NOTE}</p>`],
  'split by inline tags': ['dist/index.html', `<p>${NOTE.replace('Tuesday', '<strong>Tues</strong>day')}</p>`],
  'entities and line breaks': ['dist/index.html', `<p>${NOTE.replace(/ the /, '\n  &#116;he&nbsp;')}</p>`],
  'a data attribute': ['dist/index.html', `<div data-brief="${NOTE}"></div>`],
  'an HTML comment': ['dist/index.html', `<!-- ${NOTE} -->`],
  'a script block': ['dist/index.html', `<script>var brief = '${NOTE}';</script>`],
  'JSON-LD with escapes': ['dist/index.html', `<script type="application/ld+json">{"description":"${NOTE.replace('T', '\\u0054')}"}</script>`],
  'a second template': ['dist/states/tn/index.html', `<aside>${NOTE}</aside>`],
  'a data file': ['dist/pages.json', JSON.stringify({ html: `<p>${NOTE}</p>` })],
  'a text feed': ['dist/llms.txt', NOTE.toUpperCase()],
  'the owner page': ['dist/admin/index.html', `<p>${NOTE}</p>`],
};

for (const [where, [file, body]] of Object.entries(HIDING_PLACES)) {
  test(`a note in ${where} fails the build`, () => {
    assert.throws(() => built({ [file]: body }), /carries an internal note/);
  });
}

// --- The owner page ---------------------------------------------------------

const admin = (files) => withRoot({ 'dist/index.html': '<p>Home</p>', ...files }, (repoRoot) => adminContract.run({ repoRoot }));

test('a build with no owner page passes', () => {
  admin({ 'dist/guides/administrator-fees/index.html': '<a href="/guides/administration/">x</a>' });
});

for (const file of ['admin/index.html', 'Admin/index.html', 'ADMIN/state.json', 'admin.html', 'admin.json', 'data/admin.json']) {
  test(`the owner page published as ${file} fails the build`, () => {
    assert.throws(() => admin({ [`dist/${file}`]: '{}' }), /owner page is published/);
  });
}

test('a link to the owner page, or its markup on another page, fails the build', () => {
  for (const body of ['<a href="/admin/">x</a>', '<a href="/Admin">x</a>', '<a href="https://example.com/admin?x=1">x</a>', '<div data-admin-slots="3"></div>']) {
    assert.throws(() => admin({ 'dist/about/index.html': body }), /owner-page markup/, body);
  }
});

test('instructions left in a sponsor image folder fail the build', () => {
  assert.throws(() => admin({ 'dist/assets/sponsors/x/PLACE_ASSETS_HERE.txt': 'Drop files here' }), /text file of instructions/);
  admin({ 'dist/assets/sponsors/x/logo.png': '' });
});

for (const file of ['distribution-readme.txt', 'distribution-checklist.txt', 'distribution-summary.txt']) {
  test(`the staff file ${file} in the public build fails it`, () => {
    assert.throws(() => admin({ [`dist/${file}`]: 'Submit these first' }), /staff working file/);
  });
}

test('a fixture sponsor and an unreadable one are not published; a real one is', () => {
  const intake = (slug, record) => ({
    [`in/${slug}/sponsor.json`]: record,
    [`in/${slug}/assets/logo.png`]: 'png',
    [`in/${slug}/assets/PLACE_ASSETS_HERE.txt`]: 'Drop files here',
  });
  const fixture = JSON.stringify({ fixture_only: true, allowed_environments: ['training'] });
  withRoot({ ...intake('sample', fixture), ...intake('real', '{}'), ...intake('broken', '{') }, (root) => {
    publishSponsorAssets(path.join(root, 'in'), path.join(root, 'out'));
    assert.deepEqual(fs.readdirSync(path.join(root, 'out')), ['real']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'out', 'real')), ['logo.png']);
  });
});

test('the repo\'s own training sponsor is not published in a production build', () => {
  withRoot({ 'out/.keep': '' }, (root) => {
    publishSponsorAssets(path.join(ROOT, 'data/sponsor_intake/sponsors'), path.join(root, 'out'), 'baseline');
    assert.equal(fs.existsSync(path.join(root, 'out', 'acme-law')), false);
  });
});

test('a build that was not read is not a pass', () => {
  assert.throws(() => withRoot({ 'data/x': '' }, (repoRoot) => adminContract.run({ repoRoot })), /dist\/index\.html is missing/);
});

// --- Requests ---------------------------------------------------------------

test('the provider page does not say requests are passed straight on', () => {
  const html = pageContent.readPage(path.join(ROOT, 'data/global_pages/for-providers.json')).main_html;
  assert.doesNotMatch(html, /forwarded to you|go(es)? to you|requests forwarded/i);
});
