// Search readiness h5: the pull-request gate stays short without losing a check.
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

test('the phone walk runs after a merge and by hand, never on the pull request', () => {
  const triggers = read('phone-walk.yml').split(/^jobs:/m)[0];
  assert.match(triggers, /^  push:\n    branches: \[main\]/m);
  assert.match(triggers, /^  workflow_dispatch:/m);
  assert.doesNotMatch(triggers, /^  pull_request:/m);
});
