// The built-page check must go red on each way a form can ship unable to send.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { checkPage } = createRequire(import.meta.url)('../../scripts/validation/form_submit_script_contract.js');
const world = { hasFile: (src) => src !== '/assets/gone.js', apiNames: new Set(['request-assistance']) };
const guard = '<script defer src="/assets/lead-guard.js?v=1"></script>';
const submit = "<script>var f=document.getElementById('request-assistance-form');f&&fetch('/api/request-assistance')</script>";
const home = "<script>document.querySelector('[data-home-callback-form=\"true\"]');fetch('/api/request-assistance')</script>";
const check = (html) => checkPage(html, world);

test('a page with its form and both scripts passes', () => {
  const r = check(`<form id="request-assistance-form"></form>${guard}${submit}`);
  assert.deepEqual(r.problems, []);
  assert.equal(r.leadForms, 1);
});

for (const [name, html, want] of [
  ['the submit script dropped (the 8 April bug)', `<form id="request-assistance-form"></form>${guard}`, /submit script is missing/],
  ['the submit script only in a comment', `<form id="request-assistance-form"></form>${guard}<!-- ${submit} -->`, /submit script is missing/],
  ['the submit script only as JSON data', `<form id="request-assistance-form"></form>${guard}${submit.replace('<script>', '<script type="application/ld+json">')}`, /submit script is missing/],
  ['the homepage form without its script', `<form data-home-callback-form="true"></form>${guard}${submit}`, /homepage callback form: its submit script is missing/],
  ['the bot-check asset missing', `<form id="request-assistance-form"></form>${submit}`, /bot check/],
  ['the senior questions without their script', `<form id="senior-intake"></form>${guard}`, /senior-intake\.js is not loaded/],
  ['a POST form nobody listed', `<form method="post" action="/x"></form>`, /has no submit-script rule/],
  ['a script that is not in the build', `<script src="/assets/gone.js"></script>`, /not in the build/],
  ['an action with no function', `<form method="get" action="/api/nothing"></form>`, /has no function/],
  ['a jump link to a form that is not there', `<a href="#request-form">Ask</a>`, /not on the page/]
]) {
  test(`fails: ${name}`, () => assert.match(check(html).problems.join('\n'), want));
}

test('a search form (GET) needs no script', () => {
  assert.deepEqual(check('<form action="/search/" method="get"></form>').problems, []);
  assert.equal(check('<form></form>').leadForms, 0);
  assert.equal(home.length > 0 && check(`<form data-home-callback-form="true"></form>${guard}${home}`).problems.length, 0);
});
