// The local facts on the Memphis pages: each has a source and a read date, a
// missing one is never guessed, and the contract catches a wrong or stale one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const lib = require('../../scripts/lib/senior_living');
const localFacts = require('../../scripts/lib/senior_local_facts');
const contract = require('../../scripts/validation/senior_local_facts_contract');

const repo = contract.loadRepo();
const real = localFacts.loadFacts();
const copy = () => structuredClone(real);
const NOW = Date.parse(real.read + 'T12:00:00Z');
const DAY = 86400000;
const city = (slug) => repo.cities.find((c) => c.slug === slug);
const page = (slug) => lib.directoryHtml(city(slug));
const problemsFor = (change, now = NOW) => {
  const facts = copy();
  change(facts);
  return contract.checkData(facts, repo, now).problems.join('\n');
};

test('the facts in the repo pass on the day they were read', () => {
  assert.deepEqual(contract.checkData(real, repo, NOW).problems, []);
});

test('a stale read warns first and then fails', () => {
  const at = (days) => contract.checkData(real, repo, NOW + days * DAY);
  assert.deepEqual(at(200).problems, []);
  assert.ok(at(200).warnings.length > 0);
  assert.match(at(contract.MAX_AGE_DAYS + 2).problems.join('\n'), /stale, read/);
});

test('a fact with no source or no read date fails', () => {
  assert.match(problemsFor((f) => { f.communities[0].source = 'nowhere'; }), /not in the source list/);
  assert.match(problemsFor((f) => { delete f.nursing_homes[0].read; }), /no read date/);
  assert.match(problemsFor((f) => { delete f.pages['bartlett-tn']; }), /page bartlett-tn: no local facts/);
});

test('a fact that disagrees with the rest of the repository fails', () => {
  assert.match(problemsFor((f) => { f.communities.find((c) => c.name === 'American House Bartlett').phone = '901-000-0000'; }), /American House Bartlett: phone/);
  assert.match(problemsFor((f) => { f.hospitals.find((h) => h.page === 'memphis-va-medical-center').address = '1030 Jefferson Avenue, Memphis, TN 38104'; }), /memphis-va-medical-center: page says/);
  assert.match(problemsFor((f) => { f.prices.assisted_living_year.TN = 67140; }), /not the figure/);
  assert.deepEqual(contract.wrongMedians('the annual median cost of assisted living in Tennessee at $67,140, against', 70140), [67140]);
});

test('American House Bartlett is shown with the status Tennessee gives it', () => {
  const html = page('bartlett-tn');
  assert.match(html, /data-licence-status="flag">State status: Licensed - On Probation/);
  assert.match(html, /data-status-note="true"><strong>Licence status:<\/strong> Tennessee lists American House Bartlett/);
});

test('every list of local facts names its source and the day it was read', () => {
  for (const c of repo.cities) {
    const block = page(c.slug).split('data-senior-facts="true"')[1];
    assert.ok(block, c.slug);
    const lists = block.split('<h3>').slice(1);
    assert.ok(lists.length, `${c.slug}: no fact list`);
    for (const part of lists) assert.match(part, /data-fact-source="true">Read \d+ \w+ \d{4}: <a href="https:/, c.slug);
  }
});

test('town, assisted living and hospital pages say who helps and what it costs; memory care pages do not', () => {
  for (const slug of ['bartlett-tn', 'assisted-living-bartlett-tn', 'methodist-north-hospital']) {
    const html = page(slug);
    assert.match(html, /Free help: <strong>Aging Commission of the Mid-South/, slug);
    assert.match(html, /data-facts-price="TN">Tennessee median, assisted living: \$5,845 a month, \$70,140 a year \(2025 survey, not a quote\)/, slug);
  }
  assert.match(page('southaven-ms'), /data-facts-price="MS"/);
  assert.doesNotMatch(page('memory-care-bartlett-tn'), /data-facts-price/);
});

test('a fact we do not hold is said to be missing, never filled in', () => {
  const va = page('memphis-va-medical-center');
  assert.match(va, /data-senior-discharge="true"/);
  assert.match(page('baptist-memorial-hospital-memphis'), /We found no discharge-planning number to quote/);
  const unknown = localFacts.localFactsHtml({ ...city('bartlett-tn'), slug: 'not-a-page' }, [], { esc: String, titleCaseName: String, telHref: String });
  assert.match(unknown, /We could not confirm local facts for this page/);
  assert.equal(localFacts.statusFor({ name: 'No Such Home', city: 'Memphis' }), null);
});

test('only hospital pages carry the discharge questions, with that hospital\'s own line', () => {
  const north = page('methodist-north-hospital');
  assert.match(north, /What to ask before discharge from Methodist North Hospital/);
  assert.match(north, /901-516-5587/);
  assert.doesNotMatch(page('bartlett-tn'), /data-senior-discharge/);
});

test('the built-page check catches a page that drops the facts, a source, the form or a status', () => {
  const c = city('bartlett-tn');
  const good = '<form id="senior-intake"></form>' + page('bartlett-tn');
  assert.deepEqual(contract.checkPage(c, good, real), []);
  const fails = (html, why) => assert.match(contract.checkPage(c, html, real).join('\n'), why);
  fails('<form id="senior-intake"></form>', /no local facts block/);
  fails(good.replace('id="senior-intake"', ''), /request form is missing/);
  fails(good.replace(/<p class="muted small" data-fact-source="true">.*?<\/p>/g, ''), /no source line/);
  fails(good.replaceAll('Licensed - On Probation', 'Licensed'), /On Probation/);
  // The licence status note, then one list, without its source while the others keep theirs.
  const sourceLines = [...good.matchAll(/<p class="muted small" data-fact-source="true">.*?<\/p>/g)];
  const without = (m) => good.slice(0, m.index) + good.slice(m.index + m[0].length);
  fails(without(sourceLines[0]), /no source under the licence status note/);
  fails(without(sourceLines.at(-1)), /no source under "Paying for care"/);
  fails(good.replaceAll('data-facts-price=', 'data-x='), /no state price/);
  fails(good + '<p>The median in Tennessee at $67,140.</p>', /\$67,140 as the Tennessee median/);
  // A tag around the figure does not hide it.
  fails(good + '<p>The median in Tennessee at <strong>$67,140</strong>.</p>', /\$67,140 as the Tennessee median/);
  const north = '<form id="senior-intake"></form>' + page('methodist-north-hospital');
  assert.deepEqual(contract.checkPage(city('methodist-north-hospital'), north, real), []);
  assert.match(contract.checkPage(city('methodist-north-hospital'), north.replace('data-senior-discharge="true"', ''), real).join('\n'), /before discharge/);
  // A page that is not a town page still may not name a flagged community bare.
  const bare = north.replaceAll('Licensed - On Probation', 'Licensed') + '<strong>American House Bartlett</strong>';
  assert.match(contract.checkPage(city('methodist-north-hospital'), bare, real).join('\n'), /American House Bartlett is shown without/);
});
