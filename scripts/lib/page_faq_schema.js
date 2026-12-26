'use strict';
/**
 * The page's FAQPage carries the questions the page shows (Search Readiness b5).
 *
 * City, state and global pages used to publish a one-question FAQPage made of
 * the page title and meta description, with no such question on the page, while
 * the FAQ cards a city page did show were left out of it. The questions are now
 * read off the rendered cards where the page is written, so the two cannot drift.
 *
 * Head only: <main> is untouched, so no page's content hash or lastmod moves.
 */
const { textOf, scriptBodies, BASIC_ENTITIES } = require('./html_text');

const CARD = /<details class="faq-item"[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<div class="faq-answer">([\s\S]*?)<\/div>/g;
const JSON_LD = /(<script type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script\b[^>]*>)/i;

const plain = (html) => textOf(html, { decode: { named: BASIC_ENTITIES } }).trim();
const key = (q) => String(q || '').replace(/\s+/g, ' ').trim().toLowerCase();

function addVisibleFaq(html) {
  const doc = String(html);
  const main = (doc.match(/<main\b[^>]*>([\s\S]*?)<\/main\b[^>]*>/i) || ['', ''])[1];
  const cards = [...main.matchAll(CARD)].map((m) => ({ q: plain(m[1]), a: plain(m[2]) })).filter((c) => c.q && c.a);
  const block = doc.match(JSON_LD);
  if (!cards.length || !block) return doc;

  const data = JSON.parse(block[2]);
  const nodes = Array.isArray(data) ? data : (Array.isArray(data['@graph']) ? data['@graph'] : null);
  if (!nodes) return doc;
  // A second FAQPage elsewhere in the head would be a duplicate: leave the page as it is.
  const elsewhere = scriptBodies(doc.slice(block.index + block[0].length)).some((s) => s.text.includes('"FAQPage"'));
  if (elsewhere) return doc;

  let faq = nodes.find((n) => n && n['@type'] === 'FAQPage');
  if (!faq) {
    faq = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] };
    nodes.push(faq);
  }
  const questions = [].concat(faq.mainEntity || []);
  const seen = new Set(questions.map((x) => key(x && x.name)));
  for (const { q, a } of cards) {
    if (seen.has(key(q))) continue;
    seen.add(key(q));
    questions.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
  }
  faq.mainEntity = questions;
  return doc.slice(0, block.index) + block[1] + JSON.stringify(data).replace(/</g, '\\u003c') + block[3] + doc.slice(block.index + block[0].length);
}

module.exports = { addVisibleFaq };
