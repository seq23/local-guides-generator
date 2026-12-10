'use strict';

// All six publications identify themselves and record only form or buy pages.
const HOSTS = new Set(['uscisexam.com', 'dentistryguides.com', 'theaccidentguides.com',
  'neuroevalguides.com', 'hormonesivhair.com', 'memphisseniorcarehomes.com']);
// Reviewed search copy for long editorial headings. A missing/invalid registry
// fails before the renderer writes anything; no automatic truncation or slug copy.
const TITLE_COPY = require('../../data/search_title_copy.json');
const { removeElements } = require('./html_text');
function scoped(siteUrl) { return HOSTS.has(new URL(siteUrl).hostname); }
function normalize(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Over-long head copy is trimmed here, at the source, rather than failed by a
// validator (owner ruling 2 Nov 2026: over a length limit never fails; the
// generator trims to fit). Cut at a word boundary and mark the cut.
const TITLE_MAX = 65;
const DESC_MAX = 160;
function fitLength(text, max) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:|\-\u2013\u2014]+$/, '') + '\u2026';
}

function brandedTitle(title, siteUrl, brandName, route = '') {
  const key = '/' + String(route).replace(/^\/+|\/+$/g, '') + '/';
  const copy = (TITLE_COPY[new URL(siteUrl).hostname] || {})[key];
  if (copy) title = copy;
  if (!scoped(siteUrl) || normalize(title).includes(normalize(brandName))) return fitLength(title, TITLE_MAX);
  // Reviewed copy fits already; anything longer is trimmed so the brand suffix
  // survives. The uniqueness contract still catches a collision a trim causes.
  const suffix = ` | ${brandName}`;
  return fitLength(title, TITLE_MAX - suffix.length) + suffix;
}

function formOrBuy(html, siteUrl) {
  const content = removeElements(html, ['script', 'style'], '', { comments: true });
  if (/<form\b/i.test(content)) return true;
  const anchors = content.match(/<a\b[^>]*>/gi) || [];
  return anchors.some((tag) => {
    const match = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    if (!match) return false;
    try {
      const u = new URL((match[1] ?? match[2] ?? match[3]).replace(/&amp;/g, '&'), siteUrl);
      if (!/^https?:$/.test(u.protocol)) return false;
      return /(^|\.)(gumroad\.com|stripe\.com|paypal\.com|lemonsqueezy\.com|square\.link|checkout\.shopify\.com)$/.test(u.hostname)
        || /\/(checkout|cart|buy|order|book(ing)?)(\/|$)/i.test(u.pathname);
    } catch { return false; }
  });
}

function clarityEligible(html, siteUrl) { return !scoped(siteUrl) || formOrBuy(html, siteUrl); }

module.exports = { scoped, brandedTitle, clarityEligible, fitLength, TITLE_MAX, DESC_MAX };
