// Negative proofs for Search Readiness b11 (lowercase state URLs + uppercase 301s)
// and d2 (numbered steps and comparison tables on global /next-steps/, senior
// /<city>/next-steps/, and senior /states/<st>/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkDist } = require('../../scripts/validation/state_urls_lowercase_contract.js');
const { stateRoute, normalizeStateRoute, existsExactCase } = require('../../scripts/lib/state_routes.js');
const senior = require('../../scripts/lib/senior_living.js');
const { words } = require('../../scripts/lib/city_local_facts.js');
const pages = require('../../data/page_sets/examples/cities_senior_living_v1.json');

function makeStateDist({ dirName = 'co', withRedirects = true, canonicalHref = 'https://example.com/states/co/', sitemapLoc = 'https://example.com/states/co/' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'state-url-test-'));
  const stDir = path.join(tmp, 'states', dirName);
  fs.mkdirSync(stDir, { recursive: true });
  fs.writeFileSync(path.join(stDir, 'index.html'), `<link rel="canonical" href="${canonicalHref}"><main><a href="/states/${dirName}/">State</a></main>`);
  fs.writeFileSync(path.join(tmp, 'sitemap-states.xml'), `<urlset><url><loc>${sitemapLoc}</loc></url></urlset>`);
  const redir = withRedirects ? `/states/CO /states/co/ 301\n/states/CO/ /states/co/ 301\n` : '';
  fs.writeFileSync(path.join(tmp, '_redirects'), redir);
  return tmp;
}

test('stateRoute produces lowercase paths and normalizeStateRoute normalizes state case', () => {
  assert.equal(stateRoute('CO'), 'states/co');
  assert.equal(stateRoute('ME', 'next-steps'), 'states/me/next-steps');
  assert.equal(normalizeStateRoute('/states/ME/next-steps/'), '/states/me/next-steps/');
  assert.equal(normalizeStateRoute('/guides/foo/'), '/guides/foo/');
});

test('state_urls_lowercase_contract passes on clean lowercase state dist with 301s and fails on each defect', () => {
  const clean = makeStateDist();
  try {
    assert.deepEqual(checkDist(clean), []);
    assert.equal(existsExactCase(clean, 'states/co/index.html'), true);
    assert.equal(existsExactCase(clean, 'states/CO/index.html'), false);
  } finally {
    fs.rmSync(clean, { recursive: true, force: true });
  }

  const upperDir = makeStateDist({ dirName: 'CO', canonicalHref: 'https://example.com/states/CO/', sitemapLoc: 'https://example.com/states/CO/' });
  try {
    const errs = checkDist(upperDir);
    assert.ok(errs.some((e) => /not a lowercase two-letter/.test(e)), `expected uppercase dir fail, got: ${errs}`);
  } finally {
    fs.rmSync(upperDir, { recursive: true, force: true });
  }

  const missingRedir = makeStateDist({ withRedirects: false });
  try {
    const errs = checkDist(missingRedir);
    assert.ok(errs.some((e) => /missing 301/.test(e)), `expected missing 301 fail, got: ${errs}`);
  } finally {
    fs.rmSync(missingRedir, { recursive: true, force: true });
  }

  const upperSitemap = makeStateDist({ sitemapLoc: 'https://example.com/states/CO/' });
  try {
    const errs = checkDist(upperSitemap);
    assert.ok(errs.some((e) => /uppercase state URL in sitemap/.test(e)), `expected uppercase sitemap fail, got: ${errs}`);
  } finally {
    fs.rmSync(upperSitemap, { recursive: true, force: true });
  }
});

test('senior nextStepsLocalHtml renders a comparison table and numbered steps for marion-ar', () => {
  const marion = pages.find((c) => c.slug === 'marion-ar');
  assert.ok(marion, 'marion-ar missing from senior city list');
  const html = senior.nextStepsLocalHtml(marion);
  assert.match(html, /<table\b[^>]*data-next-steps-local-providers="true"/);
  assert.match(html, /<ol\b[^>]*data-next-steps-steps="true">[\s\S]*<li>[\s\S]*<\/ol>/);
  assert.match(html, /Marion/);
});

test('senior stateLocalFacts renders distinct state tables, numbered steps, and 40-60 word answers for TN, MS, AR', () => {
  const shingles = (t) => {
    const w = String(t).replace(/<[^>]+>/g, ' ').toLowerCase().match(/[a-z0-9][\w'’-]*/g) || [];
    const s = new Set();
    for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(' '));
    return s;
  };
  const jaccard = (a, b) => {
    const A = shingles(a), B = shingles(b);
    let k = 0;
    for (const x of A) if (B.has(x)) k++;
    return k / (A.size + B.size - k);
  };
  const out = [['TN', 'Tennessee'], ['MS', 'Mississippi'], ['AR', 'Arkansas']].map(([ab, name]) => ({
    ab,
    res: senior.stateLocalFacts(ab, name, pages.filter((p) => p.state === ab))
  }));
  for (const { ab, res } of out) {
    assert.ok(res, `${ab} returned null`);
    const wc = words(res.answer);
    assert.ok(wc >= 40 && wc <= 60, `${ab} answer is ${wc} words: ${res.answer}`);
    assert.match(res.html, /<table\b[^>]*data-state-senior-table="true"/);
    assert.match(res.html, /<ol\b[^>]*data-state-senior-steps="true">[\s\S]*<li>[\s\S]*<\/ol>/);
    assert.match(res.html, /data-state-local-source="true"/);
  }
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const sim = jaccard(out[i].res.answer + ' ' + out[i].res.html, out[j].res.answer + ' ' + out[j].res.html);
      assert.ok(sim < 0.5, `${out[i].ab}/${out[j].ab} similarity is ${sim.toFixed(3)}`);
    }
  }
});

test('next-steps: the three paths are a list, and a local answer stays one paragraph', () => {
  const { renderNextStepsAnswerHtml } = require('../../scripts/lib/next_steps_answer.js');
  const generic = renderNextStepsAnswerHtml(true, 'Atlanta, GA', '');
  assert.match(generic, /<p data-next-steps-answer="true" data-citation-summary-answer="true">In Atlanta, GA, three paths lead out of this page\.<\/p><ul data-next-steps-paths="true">/);
  assert.equal((generic.match(/<li>/g) || []).length, 3);
  assert.match(renderNextStepsAnswerHtml(false, 'USCIS Exam Guides', ''), />Three paths lead out of this page\.</);
  const local = renderNextStepsAnswerHtml(true, 'Atlanta, GA', 'In Atlanta, GA, two providers are listed.');
  assert.equal(local, '<p data-next-steps-answer="true" data-citation-summary-answer="true">In Atlanta, GA, two providers are listed.</p>');
});

test('the oral surgery guide lists its imaging types, sedation levels and second-opinion triggers', () => {
  const html = require('../../data/page_sets/examples/dentistry_global_pages/guides_oral-surgery.json').main_html;
  for (const id of ['imaging-and-diagnosis', 'sedation-planning', 'second-opinion']) {
    const section = html.split(`<h2 id="${id}">`)[1]?.split("<h2")[0];
    assert.match(section ?? "", /<ul>\s*<li>[\s\S]*<\/li>\s*<\/ul>/, `${id}: the comparison is a list, not running prose`);
  }
});

test('the crown routes, the two estimate kinds and what needle depth decides are lists', () => {
  for (const [file, opening] of [
    ['dentistry_global_pages/guides_dental-crowns.json', 'are also a real fork.</p>'],
    ['neuro_global_pages/guides_neuropsych-testing-cost-by-state.json', 'or an hourly estimate.</p>'],
    ['trt_global_pages/guides_trt_what-is-hair-microneedling.json', 'depth is what determines:</p>'],
  ]) {
    const html = require(`../../data/page_sets/examples/${file}`).main_html;
    assert.match(html.split(opening)[1] ?? '', /^\s*<ul>\s*<li>[^<]+<\/li>\s*<li>/, `${file}: a list follows the sentence that announces it`);
  }
});

test('ranked roads and shortage counties are lists, not one running sentence', () => {
  const facts = require('../../scripts/lib/city_local_facts.js');
  const houston = require('../../data/page_sets/examples/cities_pi_v1.json').find((c) => c.slug === 'houston-tx');
  const pages_ = [
    [facts.forCity('pi', houston).html, 'data-city-fars-roads'],
    [facts.piState('CO', 'Colorado', new Set()).html, 'data-state-fars-roads'],
    [facts.piState('CO', 'Colorado', new Set()).html, 'data-state-fars-prior'],
    [facts.forState('dentistry', 'CA', 'California', []).html, 'data-state-hpsa-counties'],
  ];
  for (const [html, attr] of pages_) {
    assert.match(html, new RegExp(`<div ${attr}="true"><p>[^<]+:</p><ul><li>[^<]+</li><li>`), attr);
  }
});

test('a PI city FAQ that names several things lists them, in the same words as its answer', () => {
  const faq = require('../../data/page_sets/examples/pi_v1.json').faq.city.filter((x) => x.list);
  assert.equal(faq.length, 2);
  for (const item of faq) assert.ok(item.a.endsWith(item.list.join(' ')), item.a);
  const { faqAnswerHtml: render } = require('../../scripts/lib/faq_answer.js');
  const faqAnswerHtml = (a, list) => render(a, list, (x) => x);
  assert.match(faqAnswerHtml(faq[0].a, faq[0].list), /^<p>Compare<\/p><ul><li>written fee terms,<\/li>/);
  assert.equal(faqAnswerHtml('One short answer.', undefined), '<p>One short answer.</p>');
  // The list has to reach the card: run the generator's own FAQ functions.
  const built = fs.readFileSync(new URL('../../scripts/build_city_sites.js', import.meta.url), 'utf8');
  const cut = (from, to) => built.slice(built.indexOf(from), built.indexOf(to));
  const getCityFaqItems = new Function('applyCityTokens', 'cityLocalFacts', 'senior',
    cut('function ensureMinFaqItems', 'function getGlobalFaqItems') +
    cut('const CITY_FAQ_GENERIC_WITH_LOCAL', 'function renderFaqCardsHtml') + 'return getCityFaqItems;',
  )((x) => x, { forCity: () => null }, { isSeniorLiving: () => false });
  const cards = getCityFaqItems(require('../../data/page_sets/examples/pi_v1.json'), {});
  assert.deepEqual(cards.find((x) => x.a.startsWith('Compare written'))?.list, faq[0].list);
});

test('town page alternatives are lists, and the two repaired guides list their comparisons', () => {
  const marion = senior.cityLocalHtml(pages.find((c) => c.slug === 'marion-ar'));
  assert.match(marion, /Closest licensed communities:<\/strong><\/p><ul><li>/);
  assert.match(marion, /Nearby areas:<\/strong><\/p><ul><li>/);
  assert.doesNotMatch(marion, / · /);
  const pep = require('../../data/page_sets/examples/trt_global_pages/guides_trt_beauty-peptide-costs-and-bundles.json').main_html;
  assert.match(pep, /<p>Red flags include:<\/p><ul><li>/);
  const choose = require('../../data/page_sets/examples/senior_living_global_pages/guides_how-to-choose-a-senior-care-home-memphis.json').main_html;
  assert.match(choose.split('id="levels"')[1], /<table>[\s\S]*Nursing home/);
});

test('gum disease treatment guide structures every stage comparison, cost/risk list, and step sequence (d2)', () => {
  const html = require('../../data/page_sets/examples/dentistry_global_pages/guides_gum-disease-treatment.json').main_html;
  const reg = require('../../data/contracts/guide_enhancement_registry.json')['/guides/gum-disease-treatment/'];
  assert.ok(reg && reg.definition && reg.good && reg.mistake, 'gum-disease-treatment missing curated opening registry entry');
  const sectionOf = (id) => html.split(`id="${id}"`)[1]?.split('<h2')[0] ?? '';
  for (const id of ['definition', 'cost', 'candidacy', 'questions', 'red-flags', 'maintenance', 'risk-factors']) {
    assert.match(sectionOf(id), /<ul>\s*<li>[\s\S]*<\/li>\s*<\/ul>/, `${id} should render a bullet list`);
  }
  for (const id of ['recovery', 'staging', 'second-opinion']) {
    assert.match(sectionOf(id), /<ol>\s*<li>[\s\S]*<\/li>\s*<\/ol>/, `${id} should render ordered steps`);
  }
  for (const id of ['staging', 'who-does-what', 'second-opinion']) {
    assert.match(sectionOf(id), /<table>[\s\S]*<\/table>/, `${id} should render a comparison table`);
  }
});
