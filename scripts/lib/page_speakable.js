'use strict';
/**
 * Read-aloud markup for every page that has something to read aloud
 * (Search Readiness c4: the definition paragraph and the FAQ).
 *
 * The home page and the guide pages declare their own SpeakableSpecification in
 * build_city_sites.js. City, next-steps, state, FAQ and provider pages declared
 * none, so the Monday quality sample (q1) failed them on all six sites. This
 * adds it where the page is written, from the elements the page really has.
 *
 * Head only: <main> is untouched, so no page's content hash or lastmod moves.
 */

// [selector, pattern that proves the element is on the page]
const CANDIDATES = [
  ['[data-citation-summary-answer="true"]', /\sdata-citation-summary-answer="true"/],
  ['[data-next-steps-definition="true"]', /\sdata-next-steps-definition="true"/],
  ['[data-faq-definition="true"]', /\sdata-faq-definition="true"/],
  ['.faq-accordion', /\sclass="(?:[^"]* )?faq-accordion(?: [^"]*)?"/],
  ['.for-providers-hero p.muted', /\sclass="(?:[^"]* )?for-providers-hero(?: [^"]*)?"/]
];
const JSON_LD = /(<script type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script\b[^>]*>)/gi;
const PAGE_TYPES = ['WebPage', 'CollectionPage'];

function nodesOf(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data['@graph'])) return data['@graph'];
  return [data];
}

function addSpeakable(html) {
  const doc = String(html);
  if (doc.includes('SpeakableSpecification')) return doc;
  // Only what a reader sees counts: every candidate lives inside <main>.
  const body = (doc.match(/<main\b[^>]*>([\s\S]*?)<\/main\b[^>]*>/i) || ['', ''])[1];
  const cssSelector = CANDIDATES.filter(([, present]) => present.test(body)).map(([selector]) => selector);
  if (!cssSelector.length) return doc;

  const blocks = [...doc.matchAll(JSON_LD)].map((m) => ({ match: m, data: JSON.parse(m[2]) }));
  for (const type of PAGE_TYPES) {
    for (const { match, data } of blocks) {
      const node = nodesOf(data).find((n) => n && n['@type'] === type);
      if (!node) continue;
      node.speakable = { '@type': 'SpeakableSpecification', cssSelector };
      const json = JSON.stringify(data).replace(/</g, '\\u003c');
      return doc.slice(0, match.index) + match[1] + json + match[3] + doc.slice(match.index + match[0].length);
    }
  }
  return doc;
}

module.exports = { addSpeakable };
