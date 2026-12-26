import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { addVisibleFaq } = require('../../scripts/lib/page_faq_schema.js');
const ledger = require('../../scripts/lib/lastmod_ledger.js');

const head = (ld) => `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
const faqOf = (html) => JSON.parse(html.match(/ld\+json">([\s\S]*?)<\/script>/)[1]).filter((n) => n['@type'] === 'FAQPage');
const card = '<details class="faq-item">\n  <summary>How soon should I act?</summary>\n  <div class="faq-answer"><p>Act early &amp; keep records.</p></div>\n</details>';

test('b5: the FAQPage carries the questions the page shows', () => {
  const out = addVisibleFaq(`${head([{ '@type': 'WebPage' }])}<main>${card}</main>`);
  assert.equal(faqOf(out).length, 1);
  assert.deepEqual(faqOf(out)[0].mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), [['How soon should I act?', 'Act early & keep records.']]);
});

test('b5: a page that shows no question gets no FAQPage', () => {
  const page = `${head([{ '@type': 'WebPage' }])}<main><h1>State hub</h1></main>`;
  assert.equal(addVisibleFaq(page), page);
});

test('b5: a question already in the FAQPage is not repeated', () => {
  const once = addVisibleFaq(`${head([{ '@type': 'WebPage' }])}<main>${card}</main>`);
  assert.equal(faqOf(addVisibleFaq(once))[0].mainEntity.length, 1);
});

test('the question headings keep every page on its recorded lastmod', () => {
  const before = '<main><h2>What this page recommends</h2><h2 class="c">View your next steps for Ohio</h2><h2>In Akron, OH</h2><details class="accordion" id="state-faq"></details></main>';
  const after = '<main><h2>Where should you start?</h2><h2 class="c">What are your next steps in Ohio?</h2><h2 data-local-heading="true">What is listed for Akron, OH?</h2><details class="accordion" id="state-faq" open></details></main>';
  assert.equal(ledger.contentHash(after), ledger.contentHash(before));
});
