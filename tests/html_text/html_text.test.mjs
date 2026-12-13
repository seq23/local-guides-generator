// The shared HTML text helpers (scripts/lib/html_text.js) on the inputs the old
// one-pass regexes got wrong (CodeQL js/bad-tag-filter, incomplete multi-character
// sanitization, double escaping, incomplete URL substring sanitization).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const h = require('../../scripts/lib/html_text.js');

test('script and style bodies never leak into text, whatever their end tag looks like', () => {
  for (const html of [
    '<p>keep</p><script>steal()</script >',
    '<p>keep</p><script>steal()</script foo="bar">',
    '<p>keep</p><SCRIPT>steal()</SCRIPT>',
    '<p>keep</p><script>steal()</script\t\n>',
    '<p>keep</p><style>steal{}</style >',
  ]) assert.equal(h.textOf(html), 'keep', html);
});

test('a tag rebuilt from leftovers is never left behind', () => {
  for (const html of ['<scr<script>x</script>ipt>alert(1)</script>', '<<script>x</script>script>y</script>', '<!<!--- -->-->tail']) {
    const text = h.textOf(html);
    assert.doesNotMatch(text, /<script|<!--/i, `${html} -> ${text}`);
    const cut = h.removeElements(html, 'script');
    assert.doesNotMatch(h.textOf(cut), /<script/i, `${html} -> ${cut}`);
  }
});

test('comments, including --!> ends, are not text', () => {
  assert.equal(h.textOf('a<!-- hidden -->b'), 'a b');
  assert.equal(h.textOf('a<!-- hidden --!>b'), 'a b');
});

test('entities decode once: &amp;lt; is the text &lt;, never <', () => {
  assert.equal(h.decodeEntities('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(h.textOf('<p>&amp;lt;script&amp;gt;</p>'), '&lt;script&gt;');
  assert.equal(h.decodeEntities('&#39;&#x27;&quot;&nbsp;&amp;'), `''" &`);
  // Only the auditor's set by default (word-count parity); more on request; junk kept.
  assert.equal(h.decodeEntities('&mdash;&#x2014;'), '&mdash;&#x2014;');
  assert.equal(h.decodeEntities('&mdash;&#x2014;', { named: { mdash: '—' }, hex: true }), '——');
  assert.equal(h.decodeEntities('&#99999999;'), '&#99999999;');
});

test('a name every object inherits is not an entity and stays as written', () => {
  const s = '&constructor; &toString; &hasOwnProperty; &valueOf; &amp;';
  assert.equal(h.decodeEntities(s), '&constructor; &toString; &hasOwnProperty; &valueOf; &');
  assert.equal(h.decodeEntities(s, { named: { amp: '+' } }), '&constructor; &toString; &hasOwnProperty; &valueOf; +');
  assert.equal(h.textOf('<p>R&amp;D &constructor;</p>'), 'R&D &constructor;');
  assert.equal(h.decodeEntities('&AMP;&Amp;'), '&&', 'upper case still decodes');
});

test('sep "" joins inline markup the way a reader sees it', () => {
  assert.equal(h.textOf('Senior <em>care</em> homes', { sep: '' }), 'Senior care homes');
  assert.equal(h.textOf('a<b>c</b>d', { sep: '' }), 'acd');
  assert.equal(h.textOf('a<b>c</b>d'), 'a c d');
});

test('removeElements cuts only what matches and keeps the rest byte for byte', () => {
  const page = '<head><script data-clarity-loader src="/a.js" defer></script><script src="/b.js"></script></head><body>x</body>';
  const out = h.removeElements(page, (name, attrs) => name === 'script' && 'data-clarity-loader' in attrs);
  assert.equal(out, '<head><script src="/b.js"></script></head><body>x</body>');
  assert.equal(h.removeElements('no scripts here', 'script'), 'no scripts here');
  assert.equal(h.removeElements('a<script>never closed', 'script'), 'a');
});

test('scriptBodies returns each script body and its attributes', () => {
  const got = h.scriptBodies('<script type="application/ld+json">{"a":1}</script ><p>x</p><script>go()</script>');
  assert.deepEqual(got.map((s) => [s.attribs.type, s.text]), [['application/ld+json', '{"a":1}'], [undefined, 'go()']]);
  assert.deepEqual(h.scriptBodies('<p>none</p>'), []);
});

test('hostMatches compares the parsed host, never a substring', () => {
  assert.equal(h.hostMatches('https://api.airtable.com/v0/base', 'api.airtable.com'), true);
  assert.equal(h.hostMatches('https://api.airtable.com/v0/base', 'airtable.com'), true);
  assert.equal(h.hostMatches('https://evil.com/?x=api.airtable.com', 'api.airtable.com'), false);
  assert.equal(h.hostMatches('https://api.airtable.com.evil.com/', 'api.airtable.com'), false);
  assert.equal(h.hostMatches('https://notairtable.com/', 'airtable.com'), false);
  assert.equal(h.hostMatches('not a url', 'airtable.com'), false);
  assert.equal(h.hostMatches('', 'airtable.com'), false);
});

test('removeElements with comments: true drops comments too, even a --!> end', () => {
  assert.equal(h.removeElements('a<!-- <form> -->b<!-- x --!>c<script>y</script >d', 'script', '', { comments: true }), 'abcd');
  assert.equal(h.removeElements('a<!-- <form> -->b', 'script'), 'a<!-- <form> -->b');
});

test('ends puts a chosen break at an element end', () => {
  assert.equal(h.textOf('<p>one</p><p>two</p>', { ends: { p: '\n' }, collapse: false }).trim(), 'one\n two');
  assert.equal(h.textOf('<td>Expert witnesses</td><td>Attorney time</td>', { ends: { td: ' | ' } }), 'Expert witnesses | Attorney time |');
});

test('jsonForScript can never close a script or break a line, and still parses to the same value', () => {
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const v = { 'a.com': 'x</script><script>alert(1)</script>', line: 'a' + LS + 'b' + PS + 'c' };
  const j = h.jsonForScript(v);
  assert.doesNotMatch(j, /[<>/]/);
  assert.ok(!j.includes(LS) && !j.includes(PS), j);
  assert.deepEqual(JSON.parse(j), v);
});
