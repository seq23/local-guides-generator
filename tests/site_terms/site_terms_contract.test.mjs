// Pins for scripts/validation/site_terms_contract.js and scripts/lib/site_terms.js (counsel gap
// pass, 12 Dec 2026). The fixtures are made from the REAL sources (data/global_pages/terms.json and
// templates/partials/footer.html, through lib/site_terms.js), so a clause, footer link or 988 line
// removed at the source turns these red; each rule is then broken on its own to prove the check sees it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const { check } = require('../../scripts/validation/site_terms_contract.js');
const siteTerms = require('../../scripts/lib/site_terms.js');

const termsPage = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/global_pages/terms.json'), 'utf8'));
const footerPartial = fs.readFileSync(path.join(ROOT, 'templates/partials/footer.html'), 'utf8');

const fill = (s, packKey) => String(s)
  .split('%%CRISIS_LINE%%').join(siteTerms.termsCrisisSection(packKey))
  .split('%%BRAND_NAME%%').join('Test Guides')
  .split('%%PARENT_COMPANY%%').join('The Industry Guides')
  .split('%%CONTACT_EMAIL%%').join('hello@example.com')
  .split('%%CURRENT_YEAR%%').join('2026');

const footerFor = (packKey) => siteTerms.applyToFooter(fill(footerPartial, packKey), packKey);
const page = (main, footer, head = '') => `<html><head><title>T</title>${head}</head><body><main>${main}</main>${footer}</body></html>`;

function site(t, packKey, edit = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-terms-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const footer = footerFor(packKey);
  const files = {
    'index.html': page('<h1>Home</h1>', footer),
    'guides/a/index.html': page('<h1>Guide</h1>', footer),
    'terms/index.html': page(fill(termsPage.main_html, packKey), footer),
    'sitemap-core.xml': '<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/terms/</loc></url></urlset>',
    ...edit,
  };
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) continue;
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

const run = (t, packKey, edit) => check({ distDir: site(t, packKey, edit), packKey }).problems;

test('the real terms page and footer pass on a non-crisis site and on neuro', (t) => {
  assert.deepEqual(run(t, 'dentistry'), []);
  assert.deepEqual(run(t, 'neuro'), []);
});

test('the 988 line is neuro only and pinned word for word', () => {
  assert.equal(siteTerms.CRISIS_LINE, 'In crisis? Call or text 988');
  assert.ok(footerFor('neuro').includes(siteTerms.CRISIS_LINE));
  assert.ok(siteTerms.termsCrisisSection('neuro').includes(siteTerms.CRISIS_LINE));
  for (const k of ['pi', 'dentistry', 'trt', 'uscis', 'senior_living']) {
    assert.ok(!footerFor(k).includes('988'), k);
    assert.equal(siteTerms.termsCrisisSection(k), '', k);
  }
});

test('a site with no /terms/ page fails', (t) => {
  assert.match(run(t, 'dentistry', { 'terms/index.html': null }).join('\n'), /not built/);
});

test('a noindex /terms/ fails', (t) => {
  const html = page(fill(termsPage.main_html, 'pi'), footerFor('pi'), '<meta name="robots" content="noindex,nofollow" />');
  assert.match(run(t, 'pi', { 'terms/index.html': html }).join('\n'), /noindex/);
});

test('/terms/ missing from every sitemap fails', (t) => {
  assert.match(run(t, 'pi', { 'sitemap-core.xml': '<urlset><url><loc>https://example.com/</loc></url></urlset>' }).join('\n'), /no sitemap file/);
});

test('each clause removed, or emptied of its meaning, fails', (t) => {
  for (const id of ['not-advice', 'ai', 'no-guarantee', 'listings', 'liability-cap']) {
    const re = new RegExp('<section\\b[^>]*data-terms-clause="' + id + '"[\\s\\S]*?<\\/section>');
    const gone = fill(termsPage.main_html, 'pi').replace(re, '');
    assert.match(run(t, 'pi', { 'terms/index.html': page(gone, footerFor('pi')) }).join('\n'), new RegExp('"' + id + '" clause'), id + ' removed');
    const hollow = fill(termsPage.main_html, 'pi').replace(re, `<section class="section" data-terms-clause="${id}"><h2>Section</h2><p>Some words.</p></section>`);
    assert.match(run(t, 'pi', { 'terms/index.html': page(hollow, footerFor('pi')) }).join('\n'), new RegExp('"' + id + '" clause does not say'), id + ' hollow');
  }
});

test('a cap of any other amount fails', (t) => {
  const other = fill(termsPage.main_html, 'pi').split('$100').join('$1,000');
  assert.match(run(t, 'pi', { 'terms/index.html': page(other, footerFor('pi')) }).join('\n'), /liability-cap/);
});

test('one page footer without the /terms/ link fails', (t) => {
  const bare = footerFor('pi').replace(/\s*<a href="\/terms\/">[^<]*<\/a>/, '');
  assert.notEqual(bare, footerFor('pi'));
  assert.match(run(t, 'pi', { 'guides/a/index.html': page('<h1>Guide</h1>', bare) }).join('\n'), /1\/3 page footers do not link \/terms\//);
});

test('a page that prints the site footer twice fails', (t) => {
  const twice = footerFor('pi') + footerFor('pi');
  assert.match(run(t, 'pi', { 'guides/a/index.html': page('<h1>Guide</h1>', twice) }).join('\n'), /1\/3 pages print the site footer twice/);
});

test('on neuro, a footer or /terms/ without the 988 line fails', (t) => {
  const plain = footerFor('dentistry');
  assert.match(run(t, 'neuro', { 'guides/a/index.html': page('<h1>Guide</h1>', plain) }).join('\n'), /lack the crisis line/);
  const noCrisisTerms = page(fill(termsPage.main_html, 'dentistry'), plain);
  assert.match(run(t, 'neuro', { 'terms/index.html': noCrisisTerms }).join('\n'), /\/terms\/ lacks the crisis line/);
});

test('an empty build fails instead of passing on nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-terms-empty-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const problems = check({ distDir: dir, packKey: 'pi' }).problems.join('\n');
  assert.match(problems, /zero page footers/);
  assert.match(problems, /not built/);
  assert.match(check({ distDir: path.join(dir, 'nope'), packKey: 'pi' }).problems.join('\n'), /missing/);
});
