'use strict';
const { textOf, decodeEntities } = require('../../lib/html_text');
/**
 * The Search Readiness audit's own word measurement, transcribed.
 *
 * Source: boss-os src/shared/boss/searchReadiness/audit.mjs, visibleText() and
 * wordCount(). It is copied rather than imported because that file lives in a
 * different repository and this one takes no dependency on it. It measures the
 * same way on purpose, because a floor measured a different way from the
 * auditor is a floor that passes here and fails in the weekly queue: the same
 * skipped elements (script, style, noscript, comments), the same entity set
 * (BASIC_ENTITIES + decimal + &#x27;), the same word regex. The HTML is read by
 * the shared parser (scripts/lib/html_text.js) instead of the auditor's regexes;
 * on well-formed pages the text is identical (all six packs' validator output
 * was unchanged by the swap), and on malformed markup the parser is the one
 * that matches what a browser shows.
 */
const decode = (s) => decodeEntities(s);

function visibleText(html) {
  return textOf(html, { skip: ['script', 'style', 'noscript'] });
}

const wordCount = (text) => (String(text).match(/[A-Za-z0-9][\w'’-]*/g) ?? []).length;

const visibleWordCount = (html) => wordCount(visibleText(html));

module.exports = { decode, visibleText, wordCount, visibleWordCount };
