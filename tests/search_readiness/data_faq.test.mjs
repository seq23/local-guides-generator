// Search Readiness b5, b4 and d1 (27 Dec 2026): state and next-steps pages ask
// 3-6 questions with 40-60 word answers, and no disclaimer sits between a city or
// guide page's H1 and its answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const faq = require('../../scripts/lib/data_faq.js');
const { answerFirst } = require('../../scripts/lib/answer_first.js');
const senior = require('../../scripts/lib/senior_living.js');
const states = require('../../data/us_states.json');

const words = (t) => (t.match(/[A-Za-z0-9$][\w'’.,$-]*/g) || []).length;
const wellShaped = (items, where) => {
  assert.ok(items.length === 0 || (items.length >= 3 && items.length <= 6), `${where}: ${items.length} questions`);
  for (const x of items) {
    assert.ok(x.q.endsWith('?'), `${where}: not a question: ${x.q}`);
    assert.ok(words(x.a) >= 40 && words(x.a) <= 60, `${where}: ${words(x.a)} words: ${x.a}`);
    assert.doesNotMatch(x.a, /undefined|NaN|null/, where);
  }
};

test('every state hub FAQ is 3-6 questions of 40-60 words, or absent', () => {
  for (const vk of ['pi', 'trt', 'neuro', 'dentistry', 'uscis_medical']) {
    let built = 0;
    for (const [abbr, v] of Object.entries(states)) {
      const items = faq.stateHub(vk, abbr, String(v.name || v));
      wellShaped(items, `${vk} ${abbr}`);
      if (items.length) built += 1;
    }
    assert.ok(built > 10, `${vk}: only ${built} state hubs got an FAQ`);
  }
});

test('the sampled next-steps pages get an FAQ', () => {
  const cases = [
    ['pi', { slug: 'charlotte-nc', city: 'Charlotte' }],
    ['neuro', { slug: 'memphis-tn', city: 'Memphis', state: 'TN' }],
    ['trt', { slug: 'columbus-oh', city: 'Columbus', state: 'OH' }],
    ['dentistry', { slug: 'atlanta-ga', marketLabel: 'Atlanta, GA' }],
    ['uscis_medical', { slug: 'los-angeles-ca', marketLabel: 'Los Angeles, CA' }],
    ['uscis_medical', { slug: 'hartford-ct', marketLabel: 'Hartford, CT' }],
  ];
  for (const [vk, city] of cases) {
    const items = faq.cityNextSteps(vk, city);
    assert.ok(items.length >= 3, `${vk} ${city.slug}: ${items.length}`);
    wellShaped(items, `${vk} ${city.slug}`);
  }
  const ms = faq.stateNextSteps('pi', 'Mississippi');
  assert.equal(ms.length, 3);
  wellShaped(ms, 'Mississippi next steps');
});

test('a page with no data gets no FAQ and no empty section', () => {
  assert.deepEqual(faq.cityNextSteps('pi', { slug: 'nowhere-zz' }), []);
  assert.equal(faq.renderDataFaqHtml([], 'Nowhere', 'div'), '');
});

test('Memphis town pages ask three questions of 40-60 words', () => {
  for (const slug of ['marion-ar', 'oakland-tn', 'memory-care-southaven-ms', 'memory-care-somerville-tn']) {
    const items = senior.cityFaqItems(senior.loadPages().find((p) => p.slug === slug));
    assert.equal(items.length, 3, slug);
    wellShaped(items, slug);
  }
});

test('Lakeland and Cordova memory-care next-steps pages can render local FAQs', () => {
  for (const slug of ['memory-care-lakeland-tn', 'memory-care-cordova-tn']) {
    const city = senior.loadPages().find((page) => page.slug === slug);
    const items = faq.cityNextSteps('senior_living', city);
    assert.equal(items.length, 3, slug);
    wellShaped(items, slug);
    assert.match(faq.renderDataFaqHtml(items, city.city, 'div'), /class="faq-accordion"/);
    assert.doesNotMatch(items.find((item) => item.q.includes('10 miles')).a, /This page lists .*with address/);
  }
});

test('the disclaimer follows the answer and keeps its words', () => {
  const answer = '<section class="section" data-citation-summary="true"><p>The answer.</p></section>';
  for (const line of ['Published by The Accident Guides. Educational only. No rankings or endorsements.', 'Educational framework only. Not medical or legal advice.']) {
    const out = answerFirst(`<main><section class="hero"><h1>T</h1>\n<p class="muted">${line}</p></section>\n${answer}</main>`);
    assert.ok(out.indexOf('The answer.') < out.indexOf(line));
    assert.equal(out.split(line).length, 2);
  }
  const noAnswer = '<section class="hero"><h1>T</h1><p class="muted">Educational framework only. Not medical or legal advice.</p></section>';
  assert.equal(answerFirst(noAnswer), noAnswer);
});

// Every count and "nearest" claim on the 84 senior pages, counted again from the
// data files with this test's own distance, never from the list a page shows
// (Germantown published 10 within 10 miles against 31 in the directory).
const PAGES = require('../../data/page_sets/examples/cities_senior_living_v1.json');
const ROWS = require('../../data/listings/senior-living/facilities.json').facilities;
const miles = (a, b) => {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(h));
};
const kind = (p) => (p.kind === 'care_type' ? p.care_type : 'all');
// The rows a page's list is chosen from, nearest first.
const listPool = (p) => ROWS.filter((f) => kind(p) !== 'memory_care' || f.memory_care).sort((a, b) => miles(p, a) - miles(p, b));
const nameKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);

test('every "within 10 miles" count is the whole directory, on all 84 pages', () => {
  assert.equal(PAGES.length, 84);
  const wrong = [];
  for (const p of PAGES) {
    const within = listPool(p).filter((f) => miles(p, f) <= 10);
    const item = senior.cityFaqItems(p).find((x) => /within 10 miles/.test(x.q));
    if (!item) { wrong.push(`${p.slug}: no count question`); continue; }
    if (words(item.a) < 40 || words(item.a) > 60) wrong.push(`${p.slug}: answer is ${words(item.a)} words`);
    const said = /has no licensed/.test(item.a) ? 0 : Number((item.a.match(/has (\d+) licensed/) || [])[1]);
    if (said !== within.length) wrong.push(`${p.slug}: says ${said}, directory has ${within.length}`);
    if (!within.length) continue;
    const beds = Number((item.a.match(/with (\d+) licensed beds/) || [])[1]);
    if (beds !== within.reduce((n, f) => n + f.total_beds, 0)) wrong.push(`${p.slug}: beds ${beds}`);
    if (kind(p) === 'memory_care') {
      if (!/licensed memory care communit/.test(item.a)) wrong.push(`${p.slug}: memory care count not labelled`);
    } else if (Number((item.a.match(/; (\d+) report secured/) || [])[1]) !== within.filter((f) => f.memory_care).length) {
      wrong.push(`${p.slug}: memory care part`);
    }
    // The "lists N of those M" line matches the table on the same page.
    const table = senior.directoryHtml(p);
    const listed = within.filter((f) => table.includes(`data-facility-license="${f.license_number}"`)).length;
    const line = item.a.match(/lists (\d+) of those (\d+),/);
    if (listed < within.length) {
      if (!line || Number(line[1]) !== listed || Number(line[2]) !== within.length) wrong.push(`${p.slug}: table lists ${listed} of ${within.length}, line ${line && line[0]}`);
    } else if (!/lists every one of them/.test(item.a)) wrong.push(`${p.slug}: table lists all ${listed}`);
  }
  assert.deepEqual(wrong, []);
});

test('every "nearest" claim is the nearest row in the directory, not the first row listed', () => {
  const wrong = [];
  for (const p of PAGES) {
    const pool = listPool(p);
    const { q, a } = senior.cityFaqItem(p);
    const near = a.match(/(?:nearest to the centre|The closest|The nearest) is (.+?) \(/) || (/closest to/.test(q) ? a.match(/^(.+?) \(/) : null);
    if (near && nameKey(near[1]) !== nameKey(pool[0].name)) wrong.push(`${p.slug}: ${near[1]}, not ${pool[0].name}`);
    const mc = a.match(/nearest with secured memory care is (.+?) \(/);
    const trueMc = pool.find((f) => f.memory_care);
    if (mc && nameKey(mc[1]) !== nameKey(trueMc.name)) wrong.push(`${p.slug}: memory care ${mc[1]}, not ${trueMc.name}`);
  }
  assert.deepEqual(wrong, []);
});

test('next-steps counts name what they count and match the directory', () => {
  const wrong = [];
  const keep = { memory_care: (f) => f.memory_care, assisted_living: (f) => !f.memory_care, all: () => true };
  const noun = { memory_care: 'memory care ', assisted_living: 'assisted-living-only ', all: '' };
  for (const p of PAGES) {
    const count = (r) => ROWS.filter((f) => keep[kind(p)](f) && miles(p, f) <= r).length;
    const claim = (where, text, radius, re) => {
      const n = count(radius);
      if (!n) return;
      const m = text.match(re);
      if (!m || Number(m[1]) !== n || (m[2] || '') !== noun[kind(p)]) wrong.push(`${p.slug} ${where}: ${n} ${noun[kind(p)]}expected, got ${m && m[0]}`);
    };
    claim('answer facts', senior.areaFactsSentence(p), 10, /there (?:is|are) (\d+) licensed (memory care |assisted-living-only )?communit/);
    claim('answer lead', senior.nextStepsAnswerLead(p), 15, /(\d+) licensed (memory care |assisted-living-only )?communit(?:y is|ies are) within 15/);
    claim('local block', senior.nextStepsLocalHtml(p), 10, /Within 10 miles of [^:]+: (\d+) licensed (memory care |assisted-living-only )?communit/);
  }
  assert.deepEqual(wrong, []);
});

test('a page with no coordinates is not asked for a count', () => {
  const items = senior.cityFaqItems({ kind: 'city', slug: 'nowhere', city: 'Nowhere', state: 'TN' });
  assert.equal(items.filter((x) => /within 10 miles/.test(x.q)).length, 0);
});

test('a city split between two field offices is not given to one', () => {
  const items = faq.cityNextSteps ? faq.cityNextSteps('uscis_medical', { slug: 'columbia-sc', marketLabel: 'Columbia, SC' }) : [];
  const office = items.find((x) => /field office covers/.test(x.q));
  assert.ok(office, 'no field office question');
  assert.match(office.a, /33 go to the Charleston field office and 1 go(?:es)? to the Greer field office/);
  assert.match(office.html, /<ul><li>33 go to the Charleston field office<\/li><li>and 1 goes to the Greer field office\.<\/li><\/ul>/);
});

test('data_faq renders ordered steps and bullet lists instead of running prose checklists (d2)', () => {
  const { textOf, BASIC_ENTITIES } = require('../../scripts/lib/html_text.js');
  const plain = (h) => textOf(h, { decode: { named: BASIC_ENTITIES } }).trim();

  // Every city in PI, USCIS and Dentistry gets valid 40-60 word structured FAQs whose plain HTML matches item.a.
  for (const [vk, file] of [
    ['pi', 'cities_pi_v1.json'],
    ['uscis_medical', 'cities_uscis_medical_v1.json'],
    ['dentistry', 'cities_dentistry_v1.json'],
  ]) {
    const cities = require('../../data/page_sets/examples/' + file);
    for (const city of cities) {
      const items = faq.cityNextSteps(vk, city);
      wellShaped(items, `${vk} ${city.slug}`);
      for (const x of items) {
        if (x.html) assert.equal(plain(x.html), x.a, `${vk} ${city.slug}: plain(html) drifted from a`);
      }
    }
  }

  // Sacramento PI next-steps and Orlando USCIS next-steps structure their checklists and booking steps.
  const sac = faq.cityNextSteps('pi', { slug: 'sacramento-ca', city: 'Sacramento', state: 'CA' });
  const sacPrep = sac.find((x) => /have ready before contacting/.test(x.q));
  assert.ok(sacPrep, 'Sacramento missing pre-consultation question');
  assert.match(sacPrep.html, /<ol><li>[\s\S]*<\/li><\/ol>/);
  assert.match(faq.renderDataFaqHtml(sac, 'Sacramento, CA', 'div'), /<div class="faq-answer"><p>[^<]+:<\/p><ol><li>/);

  const orl = faq.cityNextSteps('uscis_medical', { slug: 'orlando-fl', marketLabel: 'Orlando, FL' });
  const orlWho = orl.find((x) => /Who can do my Form I-693/.test(x.q));
  const orlTake = orl.find((x) => /What should I take to an Orlando civil surgeon\?/.test(x.q));
  assert.ok(orlWho && orlTake, 'Orlando missing booking or documents FAQ');
  assert.match(orlWho.html, /<ol><li>[\s\S]*<\/li><\/ol>/);
  assert.match(orlTake.html, /<ul><li>[\s\S]*<\/li><\/ul>/);

  // State hubs and PI state next-steps also render lists/steps and stay 40-60 words across all 50 states.
  for (const [, v] of Object.entries(states)) {
    const sname = String(v.name || v);
    const stNs = faq.stateNextSteps('pi', sname);
    wellShaped(stNs, `pi state next-steps ${sname}`);
    for (const x of stNs) {
      if (x.html) assert.equal(plain(x.html), x.a, `pi state next-steps ${sname} parity`);
    }
  }
  const wa = faq.stateHub('uscis_medical', 'WA', 'Washington');
  assert.match(wa.find((x) => /field offices serve/.test(x.q)).html, /<ul><li>/);
  assert.match(wa.find((x) => /anywhere in Washington/.test(x.q)).html, /<ol><li>/);
});
