/**
 * No page or family email may say a family is introduced or passed to a community while sharing
 * is off. The built site is read by scripts/validation/senior_no_passing_claims.js; this pins the
 * judgement it uses, the page sources, and the email a family gets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { makeWorld, PII } from './harness.mjs';

const { claimsPassing, sentences, pageText } = createRequire(import.meta.url)('../../scripts/lib/senior_passing_claims.js');
const claimsIn = (text) => sentences(text).filter(claimsPassing);

test('sentences that say we pass a family on, or are paid for it, are caught', () => {
  for (const s of [
    'Communities may pay us when we introduce a family.',
    'A community may pay us a flat fee or a referral fee.',
    'We charge a placement fee only when a family pays privately.',
    'After you confirm, we may share your contact details with up to five communities.',
    'We will send your request to local communities.',
    'Communities will call you within a day.',
    'Get free introductions to you and your family.',
    'Your details are shared with communities near you.',
    'Some communities buy sponsored placements.',
    'We never charge you, and we share your details with communities.',
  ]) assert.equal(claimsPassing(s), true, s);
});

test('denials, and advice about what a family sends, are not claims', () => {
  for (const s of [
    'We do not share it with any community, and we do not sell it.',
    'You never pay us, and no community pays us.',
    'No community receives your name, contact details or care needs from us.',
    'Nothing you told us is shared with any community.',
    'Ask the case manager to send these to the communities you choose.',
    'Will you send the discharge summary and orders to the communities we choose?',
    'TennCare pays an assisted living community up to a set amount.',
  ]) assert.equal(claimsPassing(s), false, s);
});

test('no senior page source says a family is introduced or passed to a community', () => {
  const dir = new URL('../../data/page_sets/examples/senior_living_global_pages/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.includes('privacy.json') && files.includes('for-providers.json'), files.join(' '));
  const found = [];
  const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  for (const f of files) {
    for (const s of strings(JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')))) {
      for (const hit of claimsIn(pageText(s))) found.push(`${f} :: ${hit}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the email a family gets says nothing is shared, and claims no introduction', async () => {
  const world = makeWorld({ share: false });
  const r = await world.submit({});
  assert.equal(r.status, 200);
  const mail = world.to(PII.email);
  assert.equal(mail.length, 1);
  assert.match(mail[0].text, /Nothing you told us is shared with any community/);
  assert.deepEqual(claimsIn(mail[0].text), []);
});
