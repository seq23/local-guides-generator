// The pull-request gate stays short without losing a check, the phone walk included.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dir = new URL('../../.github/workflows/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, dir), 'utf8');
// A job is the block under a two-space key inside `jobs:`.
const jobs = (text) => Object.fromEntries(text.split(/^jobs:\n/m)[1].split(/^(?=  [\w-]+:\n)/m)
  .map((block) => [block.match(/^  ([\w-]+):/)?.[1], block]).filter(([name]) => name));

test('the validate job builds with the validators on; only the browser build skips them', () => {
  const gate = jobs(read('validate.yml'));
  assert.ok(gate.validate && gate['forms-browser'], 'validate.yml jobs not found');
  assert.match(gate.validate, /node scripts\/build_all_packs\.js/);
  assert.match(gate.validate, /npm run validate:all/);
  assert.doesNotMatch(gate.validate, /LKG_BROWSER_BUILD/);
  const skipping = fs.readdirSync(dir).filter((f) => /LKG_BROWSER_BUILD/.test(read(f))).sort();
  assert.deepEqual(skipping, ['phone-walk.yml', 'validate.yml'], 'no deploy or publish workflow may skip the validators');
});

test('the phone walk runs on the pull request, before the merge, and by hand', () => {
  const triggers = read('phone-walk.yml').split(/^jobs:/m)[0];
  assert.match(triggers, /^  pull_request:\n    branches: \[main\]/m);
  assert.match(triggers, /^  workflow_dispatch:/m);
});

test('the phone walk split keeps every check: dead ends, every page, and a scroll check in both browsers', () => {
  const walk = jobs(read('phone-walk.yml')).walk;
  assert.match(walk, /^ {8}pack: \[dentistry_v1, pi_v1, trt_v1, neuro_v1, uscis_medical_v1, senior_living_v1\]$/m);
  assert.match(walk, /^ {8}part: \[pages-1, pages-2, pages-3, chromium-phone, chromium-wide, webkit-phone, webkit-wide\]$/m);
  for (const n of [1, 2, 3]) assert.match(walk, new RegExp(`part: pages-${n}, flags: '--no-scroll --dead-ends --shard ${n}/3'`));
  for (const browser of ['chromium', 'webkit']) {
    assert.match(walk, new RegExp(`part: ${browser}-phone, flags: '--browsers ${browser} --viewports phone,small'`));
    assert.match(walk, new RegExp(`part: ${browser}-wide, flags: '--browsers ${browser} --viewports tablet,desktop'`));
  }
  assert.match(walk, /journeys\.mjs[^\n]*\n[^\n]*\n\s*--only walk-\$\{\{ matrix\.site \}\} \$\{\{ matrix\.flags \}\}/);
  assert.match(walk, /if: \$\{\{ !cancelled\(\) && matrix\.part == 'pages-1' \}\}[\s\S]*phone_walk\.e2e\.mjs/);
});
