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
