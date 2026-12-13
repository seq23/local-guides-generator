'use strict';
/**
 * THE TERMS OF USE AND THE CRISIS LINE: the one place both are decided for the guide sites.
 *
 * Every site renders /terms/ from data/global_pages/terms.json (a shared page, never a pack copy:
 * scripts/validation/pack_shadow_globals.js) and links it from the shared footer partial
 * (templates/partials/footer.html). Counsel gap pass, 12 Dec 2026 (legal-counsel-panel card,
 * personal counsel last): general information only, AI-drafted content can be wrong, no guarantee,
 * listings are not endorsements, liability capped at the greater of what the reader paid (nothing)
 * or $100.
 *
 * neuroevalguides.com is read by families of children and adults being evaluated for ADHD, autism
 * and related conditions, so every one of its pages (the footer) and its /terms/ page carry the 988
 * line below, word for word. scripts/validation/site_terms_contract.js holds all of this on the
 * built pages.
 */

// Pinned word for word (a safety text): the 988 Suicide & Crisis Lifeline answers calls and texts.
const CRISIS_LINE = 'In crisis? Call or text 988';
const CRISIS_LINE_HTML = '<strong>' + CRISIS_LINE + '</strong> (the 988 Suicide &amp; Crisis Lifeline, US) any time, day or night. In an emergency, call 911.';

const CRISIS_VERTICALS = new Set(['neuro']);

function hasCrisisLine(verticalKey) {
  return CRISIS_VERTICALS.has(String(verticalKey || '').toLowerCase());
}

/** The /terms/ page's %%CRISIS_LINE%% slot: a section on crisis sites, nothing elsewhere. */
function termsCrisisSection(verticalKey) {
  return hasCrisisLine(verticalKey)
    ? '<section class="section" data-crisis-line="true">\n  <p>' + CRISIS_LINE_HTML + '</p>\n</section>'
    : '';
}

/** The shared footer with the crisis line added on crisis sites. Throws if the footer changed shape. */
function applyToFooter(footerHtml, verticalKey) {
  const html = String(footerHtml || '');
  if (!hasCrisisLine(verticalKey)) return html;
  const anchor = '<div class="footer-meta">';
  if (!html.includes(anchor)) throw new Error('site_terms: shared footer has no footer-meta line to put the 988 line before');
  return html.replace(anchor, '<p data-crisis-line="true">' + CRISIS_LINE_HTML + '</p>\n    ' + anchor);
}

module.exports = { CRISIS_LINE, CRISIS_VERTICALS, hasCrisisLine, termsCrisisSection, applyToFooter };
