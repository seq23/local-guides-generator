// The built-page check must go red on each way a form can ship unable to send, or
// send without showing what happened.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { checkPage, missingStates } = createRequire(import.meta.url)('../../scripts/validation/form_submit_script_contract.js');
const world = { hasFile: (src) => src !== '/assets/gone.js', apiNames: new Set(['request-assistance']) };
const guard = '<script defer src="/assets/lead-guard.js?v=1"></script>';
const sender = '<script defer src="/assets/form-states.js"></script>';
const sheet = '<link rel="stylesheet" href="/assets/form-states.css" />';
const shellStyle = '<style>.request-assistance-shell .ra-form-grid{}</style>';
const pageScript = "<script>var s=document.getElementById('provider_type')</script>";
const post = 'method="post" action="/api/request-assistance"';
const requestForm = `<div class="section request-assistance-shell"><form id="request-assistance-form" ${post}></form></div>`;
const homeForm = `<form data-home-callback-form="true" ${post}></form>`;
const good = requestForm + guard + sender + sheet + shellStyle + pageScript;
const check = (html) => checkPage(html, world);

test('a page with its form, its scripts and its styles passes', () => {
  const r = check(good);
  assert.deepEqual(r.problems, []);
  assert.equal(r.leadForms, 1);
  assert.deepEqual(check(homeForm + guard + sender + sheet).problems, []);
});

for (const [name, html, want] of [
  ['the sending script dropped', good.replace(sender, ''), /form-states\.js is not loaded/],
  ['the sending script only in a comment', good.replace(sender, `<!-- ${sender} -->`), /form-states\.js is not loaded/],
  ['the homepage form without the sending script', homeForm + guard + sheet, /homepage callback form: \/assets\/form-states\.js is not loaded/],
  ['the state styles not linked', good.replace(sheet, ''), /form-states\.css is not linked/],
  ['a form the sending script would not pick up', good.replace('action="/api/request-assistance"', ''), /must post to/],
  ['the page script dropped (the 8 April bug)', good.replace(pageScript, ''), /page script is missing/],
  ['the page script only as JSON data', good.replace(pageScript, pageScript.replace('<script>', '<script type="application/ld+json">')), /page script is missing/],
  ['the next-steps page without the form styles', good.replace(shellStyle, ''), /missing the form's styles/],
  ['the next-steps page without the styled wrapper', good.replace(' request-assistance-shell"', '"'), /missing the form's styles/],
  ['the bot-check asset missing', good.replace(guard, ''), /bot check/],
  ['the senior questions without their script', `<form id="senior-intake"></form>${guard}`, /senior-intake\.js is not loaded/],
  ['a POST form nobody listed', '<form method="post" action="/x"></form>', /has no submit-script rule/],
  ['a script that is not in the build', '<script src="/assets/gone.js"></script>', /not in the build/],
  ['an action with no function', '<form method="get" action="/api/nothing"></form>', /has no function/],
  ['a jump link to a form that is not there', '<a href="#request-form">Ask</a>', /not on the page/]
]) {
  test(`fails: ${name}`, () => assert.match(check(html).problems.join('\n'), want));
}

test('the shipped scripts have a sending, a sent and a not-sent state', () => {
  for (const src of ['/assets/form-states.js', '/assets/senior-intake.js']) {
    const text = fs.readFileSync(new URL('../..' + src, import.meta.url), 'utf8');
    assert.deepEqual(missingStates(src, text), [], src);
    assert.ok(missingStates(src, text.replaceAll('Sending', 'Send')).length, `${src} without its sending state`);
  }
});

test('a search form (GET) needs no script', () => {
  assert.deepEqual(check('<form action="/search/" method="get"></form>').problems, []);
  assert.equal(check('<form></form>').leadForms, 0);
});
