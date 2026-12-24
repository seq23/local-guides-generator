import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { addSpeakable } = createRequire(import.meta.url)('../../scripts/lib/page_speakable.js');

const page = (body, ld) => `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><main>${body}</main></body></html>`;
const ldOf = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script\b[^>]*>/i)[1]);

test('a page with a definition and an FAQ marks both as read-aloud', () => {
  const out = addSpeakable(page('<p data-next-steps-definition="true">A.</p><div class="faq-accordion"></div>', [{ '@type': 'Organization' }, { '@type': 'WebPage', name: 'x </script>' }]));
  assert.deepEqual(ldOf(out)[1].speakable.cssSelector, ['[data-next-steps-definition="true"]', '.faq-accordion']);
});

test('a page that already declares it, or has nothing to read, is left alone', () => {
  const declared = page('<p data-faq-definition="true">A.</p>', { '@type': 'WebPage', speakable: { '@type': 'SpeakableSpecification' } });
  assert.equal(addSpeakable(declared), declared);
  const bare = page('<p>A.</p>', { '@type': 'WebPage' });
  assert.equal(addSpeakable(bare), bare);
});

test('a hub without a WebPage node carries it on its CollectionPage', () => {
  const out = addSpeakable(page('<p data-citation-summary-answer="true">A.</p>', { '@graph': [{ '@type': 'CollectionPage' }] }));
  assert.deepEqual(ldOf(out)['@graph'][0].speakable.cssSelector, ['[data-citation-summary-answer="true"]']);
});
