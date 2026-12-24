// The local facts on the Memphis pages: each has a source and a read date, a
// missing one is never guessed, and the contract catches a wrong or stale one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { removeElements } = require('../../scripts/lib/html_text');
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
  // The CMS file of each nursing home goes stale sooner than our own reads.
  const ours = (r) => r.problems.filter((p) => !/CMS file of/.test(p));
  assert.deepEqual(at(60).problems, []);
  assert.match(at(60).warnings.join('\n'), /CMS file of .* reread before/);
  assert.match(at(100).problems.join('\n'), /CMS file of .* days old \(limit 150\)/);
  assert.deepEqual(ours(at(200)), []);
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

test('the American House status note is beside its own row, never on a page about a place far from it', () => {
  const own = page('bartlett-tn');
  // The row's name cell carries the status, so a phone shows it without a sideways swipe.
  assert.match(own, /<strong>American House Bartlett<\/strong><br><span class="muted">[^<]*<\/span><br><strong data-licence-status="flag">State status: Licensed - On Probation/);
  const far = ['memphis-va-medical-center', 'regional-one-health'].filter((slug) => repo.cities.some((c) => c.slug === slug));
  assert.ok(far.length >= 1, 'a far page exists to test');
  for (const slug of far) {
    const html = page(slug);
    assert.doesNotMatch(html, /data-status-note="true"/, slug);
  }
  // A town page still says it in words, for the town the community is in.
  assert.equal((own.match(/data-status-note="true"/g) || []).length, 1);
});

test('the VA page does not print Medicare\'s 3-day stay or fast-appeal questions as if they were the VA\'s', () => {
  const va = page('memphis-va-medical-center');
  assert.match(va, /data-senior-discharge="true"/);
  assert.doesNotMatch(va, /3-day stay/);
  assert.doesNotMatch(va, /fast appeal/);
  assert.doesNotMatch(va, /skilled-nursing-facility-care|fast-appeals/);
  // Another hospital keeps the Medicare questions.
  const other = page('methodist-north-hospital');
  assert.match(other, /3-day stay/);
  assert.match(other, /fast appeal/);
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
  fails(without(sourceLines.at(-1)), /no source under "Paying for care near /);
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

// Federal warnings. Every nursing home the site names carries what CMS records
// about it, and a field we could not read is never shown as "no warnings".
const helpers = { esc: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;'), titleCaseName: String };
const warningFor = (n) => localFacts.cmsWarningHtml(n, helpers);
const flagged = (n) => n.sff === 'SFF' || n.sff === 'SFF Candidate' || n.abuse_icon === 'Y';
const visible = (html) => removeElements(html, 'script', ' ');

test('every nursing home in the data shows its own CMS warnings, with the date and a Care Compare link', () => {
  for (const n of real.nursing_homes) {
    const w = warningFor(n);
    assert.ok(w.includes(`https://www.medicare.gov/care-compare/details/nursing-home/${n.ccn}/`), n.name);
    assert.ok(w.includes(`CMS file of ${localFacts.longDate(n.cms_date)}`), n.name);
    assert.equal(/data-cms-warning="flag">Federal warning:/.test(w), flagged(n), n.name);
    assert.equal(/Special Focus Facility candidate/.test(w), n.sff === 'SFF Candidate', n.name);
    assert.equal(/abuse icon\. Inspectors cited it/.test(w), n.abuse_icon === 'Y', n.name);
    assert.equal(/No Special Focus or abuse flag/.test(w), !flagged(n), n.name);
  }
  // Read off the CMS file of 1 November 2026 by CMS number. A newer file replaces this list.
  if (real.nursing_homes.every((n) => n.cms_date === '2026-11-01')) {
    assert.deepEqual(real.nursing_homes.filter(flagged).map((n) => n.ccn).sort(), ['045217', '445220', '445283', '445331', '445522']);
  }
});

test('a CMS field we could not read says "Not checked", never "no flag"', () => {
  const clean = real.nursing_homes.find((n) => !flagged(n));
  for (const change of [{ sff: undefined }, { sff: null }, { sff: 'Yes' }, { abuse_icon: null }, { abuse_icon: undefined }, { cms_date: undefined }]) {
    const w = warningFor({ ...clean, ...change });
    assert.match(w, /data-cms-warning="unknown">Not checked: we could not read/, JSON.stringify(change));
    assert.doesNotMatch(w, /No Special Focus or abuse flag/, JSON.stringify(change));
  }
});

test('on every page each named home carries its warnings, and the list is not offered as a recommendation', () => {
  let rows = 0;
  for (const c of repo.cities) {
    const html = page(c.slug);
    assert.deepEqual(contract.checkWarnings(c.slug, html, real), [], c.slug);
    if (!html.includes('data-facts-list="nursing"')) continue;
    rows += html.split('<li data-ccn=').length - 1;
    assert.match(html, /Nearest first by distance from [^<]+, not a recommendation\./, c.slug);
  }
  assert.ok(rows > 0);
});

test('the warning check catches a dropped warning, a wrong one, and a home named without them', () => {
  const html = page('bartlett-tn');
  const home = real.nursing_homes.find((n) => n.ccn === '445220');
  const clean = real.nursing_homes.find((n) => !flagged(n) && html.includes(`data-ccn="${n.ccn}"`));
  const why = (bad) => contract.checkWarnings('x', bad, real).join('\n');
  assert.ok(html.includes('data-ccn="445220"'));
  assert.match(why(html.replace(/<strong data-cms-warning="flag">[\s\S]*?<\/strong>/, '')), /Special Focus warning does not match/);
  assert.match(why(html.replace(`<li data-ccn="${clean.ccn}">`, `<li data-ccn="${clean.ccn}">Federal warning: CMS marks this home with its abuse icon. `)), /abuse icon warning does not match/);
  assert.match(why(html + `<p>Also try ${home.name.replace(/&/g, '&amp;')}.</p>`), /is named without its federal warnings/);
  assert.match(why(html.replace('/care-compare/details/nursing-home/445220/', '/care-compare/')), /no Care Compare link/);
});

test('the data check refuses a home with no CMS number, an unknown value or an old CMS file', () => {
  const flag = (f) => f.nursing_homes.find((n) => n.ccn === '445220');
  assert.match(problemsFor((f) => { delete flag(f).ccn; }), /CMS number/);
  assert.match(problemsFor((f) => { flag(f).sff = 'Maybe'; }), /Special Focus/);
  assert.match(problemsFor((f) => { delete flag(f).abuse_icon; }), /abuse icon/);
  assert.match(problemsFor((f) => { delete flag(f).cms_date; }), /CMS file date/);
  assert.match(problemsFor((f) => { flag(f).cms_date = '2026-01-01'; }), /CMS file/);
});

test('every facts block says we do not know who has a room or what each charges', () => {
  for (const c of repo.cities) {
    const lines = page(c.slug).match(/data-unknown="true">Near [^<]+, we do not know which community( or nursing home)? has a room today or what each charges\./g);
    assert.equal(lines && lines.length, 1, c.slug);
  }
  const good = '<form id="senior-intake"></form>' + page('bartlett-tn');
  assert.match(contract.checkPage(city('bartlett-tn'), good.replace('data-unknown="true"', ''), real).join('\n'), /do not say what we do not know/);
});

test('American House Bartlett is never put forward without its probation', () => {
  const bare = /American House Bartlett(?! \(Tennessee lists its licence as)/i;
  let seen = 0;
  for (const c of repo.cities) {
    const list = page(c.slug).match(/<p><strong>Closest licensed communities:<\/strong><\/p><ul>[\s\S]*?<\/ul>/)?.[0] || '';
    const next = lib.nextStepsLocalHtml(c);
    const steps = next.match(/<ol data-next-steps-steps="true">[\s\S]*?<\/ol>/)?.[0] || '';
    for (const part of [lib.cityIntroHtml(c), lib.nextStepsLead(c), lib.nextStepsAnswerLead(c), list, steps]) {
      if (/American House Bartlett/i.test(part)) seen += 1;
      assert.doesNotMatch(visible(part), bare, c.slug);
    }
    for (const row of next.match(/<tr>[\s\S]*?<\/tr>/g) || []) {
      if (/American House Bartlett/i.test(row)) assert.match(row, /State status: Licensed - On Probation/, c.slug);
    }
  }
  assert.ok(seen >= 5, `American House Bartlett seen ${seen} times`);
});

test('the price and VA support links go to a page that shows the figure or number', () => {
  const pdf = real.sources.carescout.url;
  assert.match(pdf, /\.pdf$/);
  assert.ok(page('bartlett-tn').includes(`href="${pdf}"`));
  assert.ok(require('../../data/page_sets/examples/senior_living_global_pages/guides_how-to-choose-a-senior-care-home-memphis.json').main_html.includes(pdf));
  assert.match(page('memphis-va-medical-center'), /href="https:\/\/www\.caregiver\.va\.gov\/"[^>]*>VA Caregiver Support<\/a>, read/);
});
