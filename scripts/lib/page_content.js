'use strict';
/**
 * The one door from a page's JSON source (any *_global_pages folder) to a public page.
 *
 * - `internal_notes` (a list of strings) is where a note about a page lives. It is removed
 *   here, so no template can render it, and internal_text_contract.js fails the build if
 *   one of those strings is anywhere in dist/.
 * - Every other key has to be on the list below, so a note field added later cannot be
 *   rendered by accident: the build stops and names it.
 * - HTML comments, editing-tool attributes and unexpected scripts stay out of public pages.
 */
const fs = require('fs');
const path = require('path');
const { Parser } = require('htmlparser2');
const { elementRanges, scriptBodies } = require('./html_text');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const NOTES_KEY = 'internal_notes';
const HTML_KEYS = ['main_html', 'quick_routing_map_html'];
const PAGE_KEYS = new Set([
  NOTES_KEY, ...HTML_KEYS,
  'route', 'title', 'description', 'meta_title', 'meta_description',
  'guide_cards', 'schema', 'search_strengthening', 'sections', 'inline_scripts',
  // Written by the refresh job (scripts/automation/refresh_lane.mjs).
  'refresh_faq', 'refresh_tried',
]);
// Records of which tool last edited a block. Nothing on a page reads them.
const EDITING_ATTRS = ['data-citation-agent-fix', 'data-consolidated-from', 'data-folded-from', 'data-multi-vertical-fix'];
// The only pages whose source may carry its own <script> or <style>.
const SCRIPT_ROUTES = new Set(['/admin/', '/request-assistance/', '/guides/neuropsych-evaluation-cost-estimator/']);
// Cloudflare reads this pair to leave the contact address alone.
const KEPT_COMMENT = /^<!--\s*\/?email_off\s*-->$/;

class PageContentError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

const isPageSource = (file) => path.dirname(path.resolve(file)).endsWith('global_pages') && file.endsWith('.json');

function dropEditingAttrs(html) {
  const tags = [];
  const parser = new Parser({
    onopentag(name, attribs) {
      if (EDITING_ATTRS.some((a) => a in attribs)) tags.push([parser.startIndex, parser.endIndex + 1]);
    },
  }, { decodeEntities: false });
  parser.end(html);
  const attr = new RegExp(`\\s+(?:${EDITING_ATTRS.join('|')})(?![\\w-])(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'gi');
  let out = '';
  let at = 0;
  for (const [start, end] of tags) {
    out += html.slice(at, start) + html.slice(start, end).replace(attr, '');
    at = end;
  }
  return out + html.slice(at);
}

function dropComments(html) {
  let out = '';
  let at = 0;
  for (const [start, end] of elementRanges(html, () => false, { comments: true })) {
    if (KEPT_COMMENT.test(html.slice(start, end))) continue;
    out += html.slice(at, start);
    at = end;
  }
  return out + html.slice(at);
}

/** An authored HTML fragment as a stranger may see it. */
const publicHtml = (html) => dropEditingAttrs(dropComments(String(html)));

/** The page's notes; a note that is not a non-empty string would guard nothing. */
function notesOf(page, file) {
  const notes = page[NOTES_KEY] === undefined ? [] : page[NOTES_KEY];
  if (!Array.isArray(notes) || notes.some((n) => typeof n !== 'string' || !n.trim())) {
    throw new PageContentError('PAGE_NOTES_MALFORMED', `${file}: ${NOTES_KEY} must be a list of sentences`);
  }
  return notes;
}

function readSource(file) {
  const page = JSON.parse(fs.readFileSync(file, 'utf8'));
  const unknown = Object.keys(page).filter((k) => !PAGE_KEYS.has(k));
  if (unknown.length) {
    throw new PageContentError('PAGE_FIELD_UNKNOWN', `${file}: ${unknown.join(', ')}. A note goes in ${NOTES_KEY}; a new public field is added in scripts/lib/page_content.js`);
  }
  return page;
}

/** The page as the builder may use it: no notes, no comments, no editing marks. */
function readPage(file) {
  const page = readSource(file);
  notesOf(page, file);
  delete page[NOTES_KEY];
  for (const key of HTML_KEYS) {
    if (typeof page[key] !== 'string') continue;
    page[key] = publicHtml(page[key]);
    const carriesCode = scriptBodies(page[key]).length > 0 || elementRanges(page[key], 'style').length > 0;
    // Training starter pages are built only by the training set, never by a public site.
    if (carriesCode && !SCRIPT_ROUTES.has(page.route) && !String(page.route).startsWith('/training/')) {
      throw new PageContentError('PAGE_SCRIPT_NOT_ALLOWED', `${file}: ${key} carries a script or style block; data for a page belongs outside its HTML`);
    }
  }
  return page;
}

/** Every page source file of every site. */
function pageSourceFiles(repoRoot = REPO_ROOT) {
  const data = path.join(repoRoot, 'data');
  const examples = path.join(data, 'page_sets', 'examples');
  const dirs = [path.join(data, 'global_pages')];
  if (fs.existsSync(examples)) {
    for (const e of fs.readdirSync(examples, { withFileTypes: true })) {
      if (e.isDirectory() && e.name.endsWith('global_pages')) dirs.push(path.join(examples, e.name));
    }
  }
  return dirs.filter((d) => fs.existsSync(d))
    .flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)));
}

/** Every note on every site: none of them may be in any site's output. Reads every source, so a bad one stops here. */
function allNotes(repoRoot = REPO_ROOT) {
  return pageSourceFiles(repoRoot).flatMap((file) => {
    const notes = notesOf(readSource(file), file);
    readPage(file);
    return notes.map((note) => ({ note, file: path.relative(repoRoot, file) }));
  });
}

module.exports = { NOTES_KEY, PageContentError, isPageSource, publicHtml, readPage, pageSourceFiles, allNotes };
