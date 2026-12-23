// Every submit button on the six sites is white text on a fill at 4.5:1 or better
// (WCAG AA). The sites render one light theme; there is no dark stylesheet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const luminance = (hex) => [1, 3, 5]
  .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  .reduce((total, x, i) => total + x * [0.2126, 0.7152, 0.0722][i], 0);
const onWhite = (hex) => 1.05 / (luminance(hex) + 0.05);
const readable = (hex, what) => assert.ok(onWhite(hex) >= 4.5, `${what} ${hex}: white text is ${onWhite(hex).toFixed(2)}:1`);

test('the request form button (every site) is readable at rest and on hover', () => {
  const css = read('assets/styles.css');
  // The last declaration wins, as it does in the browser.
  for (const name of ['--cta', '--cta-2']) {
    const values = [...css.matchAll(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map((m) => m[1]);
    assert.ok(values.length, `${name} is declared`);
    readable(values.at(-1), name);
  }
  assert.match(css, /\n\.button-primary,\na\.button-primary,\na\.btn\.primary \{\n  border-color: var\(--cta\);\n  background: var\(--cta\);\n  color: #fff;/);
  const forms = read('data/global_pages/request-assistance.json');
  assert.match(forms, /type=\\"submit\\" class=\\"button button-primary\\"/);
});

test('the home page submit buttons (every pack accent) are readable', () => {
  const accents = [...read('scripts/lib/homepage_v2.js').matchAll(/accent: '(#[0-9a-fA-F]{6})', accentHover: '(#[0-9a-fA-F]{6})'/g)];
  assert.equal(accents.length, 6, 'one accent per site');
  for (const [, accent, hover] of accents) { readable(accent, 'accent'); readable(hover, 'accent hover'); }
});

test("the Memphis form's button is readable in its light and dark themes", () => {
  const pairs = [...read('assets/senior-intake.css').matchAll(/--si-accent: (#[0-9a-fA-F]{6}); --si-accent-ink: (#[0-9a-fA-F]{6})/g)];
  assert.equal(pairs.length, 2, 'a light and a dark theme');
  for (const [, fill, ink] of pairs) {
    const [a, b] = [luminance(fill), luminance(ink)].sort((x, y) => y - x);
    assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `${ink} on ${fill}`);
  }
});
