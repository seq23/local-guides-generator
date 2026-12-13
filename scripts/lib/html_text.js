'use strict';
/**
 * One home for reading text out of HTML, cutting elements out of it, decoding
 * entities and checking URL hosts.
 *
 * Before this file, scripts/ and tests/ carried ~30 copies of homemade one-pass
 * regexes (`/<script[\s\S]*?<\/script>/`, `/<[^>]+>/`, chained `&amp;` decodes,
 * `url.includes('host.com')`). Those miss `</script >`, `</SCRIPT foo>` and
 * `--!>` comment ends, can rebuild a tag out of its own leftovers
 * (`<scr<script></script>ipt>`), decode `&amp;lt;` twice, and accept
 * `evil.com/?x=good.com` as good.com (CodeQL js/bad-tag-filter,
 * js/incomplete-multi-character-sanitization, js/double-escaping,
 * js/incomplete-url-substring-sanitization). Here HTML is tokenised by
 * htmlparser2 (the browser's tokeniser rules), entities are decoded in one pass,
 * and hosts are compared with `new URL(x).hostname`.
 *
 * Guarded by tests/html_text/html_text.test.mjs.
 */
const { Parser } = require('htmlparser2');

// The entities the boss-os Search Readiness auditor decodes (audit.mjs decode()),
// so word counts measured here match the auditor's. Callers that decode more pass
// their own `named` map.
const BASIC_ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });

/**
 * Decode entities in ONE pass: `&amp;lt;` becomes the text `&lt;`, never `<`.
 * Decimal references always; `&#x27;` always; other hex references only with
 * `hex: true`; named ones from `named`. Anything unknown or out of range is kept.
 */
function decodeEntities(s, { named = BASIC_ENTITIES, hex = false } = {}) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const isHex = e[1] === 'x' || e[1] === 'X';
      if (isHex && !hex && e.toLowerCase() !== '#x27') return m;
      const n = isHex ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    // Own names only: `&constructor;` is not an entity, whatever Object.prototype holds.
    const name = [e, e.toLowerCase()].find((k) => Object.hasOwn(named, k));
    return name === undefined ? m : named[name];
  });
}

const asMatcher = (match) => {
  if (typeof match === 'function') return match;
  const names = new Set([].concat(match).map((n) => String(n).toLowerCase()));
  return (name) => names.has(name);
};

/**
 * The [start, end) ranges of every outermost element for which
 * `match(name, attribs)` is true (or whose name is in the `match` list),
 * from its `<` to the `>` of its end tag (or the end of the input when it never closes).
 */
function elementRanges(html, match, { comments = false } = {}) {
  const want = asMatcher(match);
  const src = String(html ?? '');
  const ranges = [];
  let open = null; // { name, start, depth }
  const parser = new Parser({
    onopentag(name, attribs) {
      if (open) { if (name === open.name) open.depth += 1; return; }
      if (want(name, attribs)) open = { name, start: parser.startIndex, depth: 1 };
    },
    onclosetag(name) {
      if (!open || name !== open.name) return;
      open.depth -= 1;
      if (open.depth === 0) {
        // endIndex is the end of the tag NAME here; the end tag runs to its `>`
        // (`</script >`, `</script foo>`).
        const gt = src.indexOf('>', parser.endIndex);
        ranges.push([open.start, gt < 0 ? src.length : gt + 1]);
        open = null;
      }
    },
    oncomment() {
      if (comments && !open) ranges.push([parser.startIndex, Math.min(src.length, parser.endIndex + 1)]);
    },
  }, { decodeEntities: false });
  parser.end(src);
  if (open) ranges.push([open.start, src.length]);
  return ranges.sort((a, b) => a[0] - b[0]);
}

/**
 * The HTML with every matching element (see elementRanges) replaced by
 * `replacement`; with `comments: true`, every comment too.
 */
function removeElements(html, match, replacement = '', { comments = false } = {}) {
  const src = String(html ?? '');
  let out = '';
  let at = 0;
  for (const [start, end] of elementRanges(src, match, { comments })) {
    if (start < at) continue;
    out += src.slice(at, start) + replacement;
    at = end;
  }
  return out + src.slice(at);
}

/**
 * The text of an HTML fragment or page.
 * - skip: elements whose content is not text (default script and style)
 * - sep: what each tag, comment and doctype becomes (default ' '; '' joins inline text)
 * - ends: { tagName: string } — what that element's END tag becomes instead of sep
 *   (e.g. { p: '\n' } keeps paragraphs on their own lines)
 * - decode: decodeEntities options, or false to keep entities as written
 * - collapse: squeeze whitespace runs to one space and trim (default true)
 */
function textOf(html, { skip = ['script', 'style'], sep = ' ', ends = {}, decode = {}, collapse = true } = {}) {
  const skipped = asMatcher(skip);
  const parts = [];
  let depth = 0;
  const parser = new Parser({
    onopentag(name, attribs) {
      if (depth || skipped(name, attribs)) depth += 1;
      parts.push(sep);
    },
    onclosetag(name) {
      if (depth) depth -= 1;
      parts.push(Object.hasOwn(ends, name) ? ends[name] : sep);
    },
    ontext(t) { if (!depth) parts.push(t); },
    oncomment() { if (!depth) parts.push(sep); },
    onprocessinginstruction() { if (!depth) parts.push(sep); },
  }, { decodeEntities: false });
  parser.end(String(html ?? ''));
  let out = parts.join('');
  if (decode !== false) out = decodeEntities(out, decode);
  return collapse ? out.replace(/\s+/g, ' ').trim() : out;
}

/** Every <script> element: its attributes and its raw body. */
function scriptBodies(html) {
  const src = String(html ?? '');
  return elementRanges(src, 'script').map(([start, end]) => {
    let attribs = {};
    let body = '';
    const p = new Parser({
      onopentag(name, a) { if (name === 'script' && !Object.keys(attribs).length) attribs = a; },
      ontext(t) { body += t; },
    }, { decodeEntities: false });
    p.end(src.slice(start, end));
    return { attribs, text: body };
  });
}

/**
 * True when `url`'s host is `domain` or a subdomain of it. A URL that does
 * not parse is false. `evil.com/?x=good.com` and `good.com.evil.com` are false.
 */
function hostMatches(url, domain) {
  let host;
  try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return false; }
  const d = String(domain).toLowerCase().replace(/^\.+/, '');
  return host === d || host.endsWith('.' + d);
}

/**
 * JSON safe to place inside JavaScript source or a <script> element: `<`, `>`,
 * `/` and U+2028/U+2029 are written as \u escapes, so a value can never close
 * the script or break the line (CodeQL js/bad-code-sanitization).
 */
function jsonForScript(value) {
  return JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

module.exports = { BASIC_ENTITIES, decodeEntities, elementRanges, removeElements, textOf, scriptBodies, hostMatches, jsonForScript };
