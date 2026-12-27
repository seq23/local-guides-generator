'use strict';
/**
 * The answer comes first (Search Readiness b4 and d1, 27 Dec 2026). City and
 * guide heroes printed a one-line disclaimer between the H1 and the answer, so
 * the first paragraph a reader or an answer engine met said nothing about the
 * page. The same line, word for word, now follows the opening answer section.
 */
const HERO = /<section class="hero"[^>]*>[\s\S]*?<\/section>/i;
const DISCLAIMER = /\s*<p class="muted">\s*(?:Published by [^<]*Educational only\.[^<]*|Educational framework only\.[^<]*)<\/p>/i;
const OPENING = /<section\b[^>]*data-citation-summary="true"[^>]*>[\s\S]*?<\/section>/i;

function answerFirst(html) {
  const doc = String(html);
  const hero = doc.match(HERO);
  const line = hero && hero[0].match(DISCLAIMER);
  if (!line) return doc;
  const without = doc.replace(hero[0], () => hero[0].replace(line[0], ''));
  const opening = without.match(OPENING);
  if (!opening) return doc;
  return without.replace(opening[0], () => opening[0] + '\n' + line[0].trim());
}

module.exports = { answerFirst };
