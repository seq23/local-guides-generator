// Search Readiness q1, 10 Nov 2026: dentistry /states/<ST>/ hubs and PI
// /states/<ST>/next-steps/ pages were one page with the state name swapped in
// (0.74 and 0.87 alike). Each state now carries its own sourced facts.
import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { forState, piState, words } = require('../../scripts/lib/city_local_facts.js');

const shingles = (t) => { const w = String(t).replace(/<[^>]+>/g, ' ').toLowerCase().match(/[a-z0-9][\w'’-]*/g) || []; const s = new Set(); for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(' ')); return s; };
const jaccard = (a, b) => { const A = shingles(a), B = shingles(b); let k = 0; for (const x of A) if (B.has(x)) k++; return k / (A.size + B.size - k); };
const linksOut = (html) => /<a href="https:\/\/(?!dentistryguides|theaccidentguides)[^"]+"/.test(html);

for (const [label, get, pairs] of [
  ['dentistry state hub (HRSA)', (ab, name) => forState('dentistry', ab, name, []), [['AZ', 'Arizona'], ['OH', 'Ohio'], ['KS', 'Kansas']]],
  ['PI state next steps (FARS)', (ab, name) => piState(ab, name), [['SD', 'South Dakota'], ['HI', 'Hawaii'], ['MT', 'Montana']]],
  // Search Readiness q1, 24 Nov 2026: the state hubs the Monday sample flagged.
  ['USCIS state hub (field office ZIP file)', (ab, name) => forState('uscis_medical', ab, name, []), [['NH', 'New Hampshire'], ['NC', 'North Carolina'], ['KS', 'Kansas']]],
  ['TRT state hub (CMS)', (ab, name) => forState('trt', ab, name, []), [['KY', 'Kentucky'], ['NJ', 'New Jersey'], ['NE', 'Nebraska']]],
  ['neuro state hub (CMS)', (ab, name) => forState('neuro', ab, name, []), [['MT', 'Montana'], ['MA', 'Massachusetts'], ['AK', 'Alaska']]],
]) {
  test(label + ': a 40-60 word defining answer, a linked source, and its own words', () => {
    const out = pairs.map(([ab, name]) => get(ab, name));
    for (const r of out) {
      assert.ok(r, 'no facts for a state the research file covers');
      const w = words(r.answer);
      assert.ok(w >= 40 && w <= 60 && /\b(is|are)\b/.test(r.answer), `answer is ${w} words: ${r.answer}`);
      assert.ok(linksOut(r.html), 'the figures link no source');
    }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const s = jaccard(out[i].answer + out[i].html, out[j].answer + out[j].html);
      assert.ok(s < 0.5, `${pairs[i][0]}/${pairs[j][0]} facts are ${s.toFixed(2)} alike`);
    }
  });
}

test('a state with no research row gets no invented facts', () => {
  assert.equal(forState('dentistry', 'ZZ', 'Nowhere', []), null);
  assert.equal(forState('uscis_medical', 'ZZ', 'Nowhere', []), null);
  assert.equal(piState('ZZ', 'Nowhere'), null);
});

test('USCIS: a state split between offices names each, and an office across the state line says so', () => {
  const ks = forState('uscis_medical', 'KS', 'Kansas', []);
  assert.match(ks.answer, /Wichita/);
  assert.match(ks.answer, /Kansas City, in Missouri/);
  assert.match(ks.html, /data-state-field-office-out="true"/);
  // Connecticut's file rows have no county: no "None" and no empty county column.
  const ct = forState('uscis_medical', 'CT', 'Connecticut', []);
  assert.doesNotMatch(ct.html, /\bNone\b|0 counties/);
});

// Search Readiness d2 came back on /states/ms/next-steps/ (27 Dec 2026): the
// answer paragraph ran two years of road rankings together as one sentence.
test('PI state next-steps answer names one road; the ranking stays a list', () => {
  const fars = require('../../data/research/pi/fars_city_fatal_crashes.json');
  const [y1, y0] = fars.years.map(String);
  for (const [name, years] of Object.entries(fars.states)) {
    if (!years[y1]) continue;
    const { lead, html } = piState('XX', name);
    const roads = [y1, y0].flatMap((y) => ((years[y] && years[y].top_trafficways) || []).filter((r) => r[1] > 1).slice(0, 3))
      .map(([road, k]) => `${road.replace(/\s+/g, ' ')} (${k})`);
    assert.ok(roads.filter((r) => lead.includes(r)).length === 0 && !lead.includes(';'), `${name} lead lists roads: ${lead}`);
    if (roads.length) assert.match(html, /<ul><li>/, `${name} roads are not a list`);
  }
});

test('PI state hub FAQ is the state\'s own census, never the shared fee questions', () => {
  const a = piState('UT', 'Utah'); const b = piState('MT', 'Montana');
  assert.ok(a.faq.length >= 2 && b.faq.length >= 2);
  for (const r of [a, b]) for (const f of r.faq) assert.doesNotMatch(f.q, /contingency fee|verify before signing/i);
  assert.ok(a.faq.every((f) => /Utah/.test(f.q)), 'every question names the state');
});

test('strengthened neuro state hubs leave Montana and Wyoming locally distinct', () => {
  const { pairwiseSimilarity } = require('../../scripts/lib/template_text.js');
  const { renderStateStrengtheningHtml } = require('../../scripts/search_intelligence/render_blocks.js');
  const { state_hub: template } = require('../../data/page_sets/examples/neuro_v1.json').search_strengthening;
  const pages = [['MT', 'Montana'], ['WY', 'Wyoming']].map(([id, name]) => {
    const facts = forState('neuro', id, name, []);
    assert.ok(facts?.answer && facts.html, `${id} must have local facts`);
    const spec = JSON.parse(JSON.stringify(template).replaceAll('%%STATE%%', name));
    const section = renderStateStrengtheningHtml(spec);
    assert.match(section, /data-search-strengthening="state_hub"/);
    return { id, html: `<main>${section}<p>${facts.answer}</p>${facts.html}</main>` };
  });
  const [pair] = pairwiseSimilarity(pages);
  assert.ok(pair, 'both state pages must be compared');
  assert.ok(pair.sim <= 0.5, `${pair.a}/${pair.b} similarity is ${pair.sim.toFixed(3)}`);
});
