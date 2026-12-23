#!/usr/bin/env node
/**
 * Every built page with a form ships the script that sends it.
 *
 * Why: from 8 April to 23 December 2026 a section reorder dropped the submit script
 * from the accident site's state next-steps pages. The form stayed, the browser
 * posted it raw, the server refused it, and no test read the built page.
 *
 * Reads dist/ (the pack that was just built). For each <form>:
 *   - a lead form must have the script that sends it on the same page, plus the bot-check asset;
 *   - that script must be the one with a sending, a sent and a not-sent state (a person once
 *     pressed Send, saw nothing change and could not tell whether it had worked), with its
 *     styles; the request page form must also keep its page script and its form styles;
 *   - a GET form (search, calculator, state picker) needs none;
 *   - any other POST form fails until it is given a rule here.
 * Also: every local script it loads exists, every /api/ action has a function, and
 * every jump link to a form lands on something.
 *
 * Usage: node scripts/validation/form_submit_script_contract.js   (LKG_DIST_DIR overrides dist/)
 */
const fs = require('fs');
const path = require('path');
const { removeElements, scriptBodies } = require('../lib/html_text');

const repoRoot = path.resolve(__dirname, '..', '..');
const distRoot = process.env.LKG_DIST_DIR ? path.resolve(process.env.LKG_DIST_DIR) : path.join(repoRoot, 'dist');

const SENDER = '/assets/form-states.js';
const SENDER_CSS = '/assets/form-states.css';
const ACTION = '/api/request-assistance';
const RULES = [
  { name: 'request page form', match: (f) => f.id === 'request-assistance-form', src: SENDER, action: ACTION, css: SENDER_CSS,
    // Where the visitor came from and the ?pt= lock still live in the page's own script.
    inline: ["getElementById('provider_type')"], shell: 'request-assistance-shell' },
  { name: 'homepage callback form', match: (f) => 'data-home-callback-form' in f, src: SENDER, action: ACTION, css: SENDER_CSS },
  { name: 'senior intake', match: (f) => f.id === 'senior-intake', src: '/assets/senior-intake.js' }
];
const GUARD = '/assets/lead-guard.js';
// What the built script must hold to count as having the three states.
const STATES = {
  [SENDER]: ['Sending\\u2026', 'We have your request', 'Your request did not go through', 'AbortController'],
  '/assets/senior-intake.js': ['Sending\\u2026', 'si-done-icon', 'AbortController']
};

/** Which state markers a built script lacks ('' for a script with no list). */
function missingStates(src, text) {
  return (STATES[src] || []).filter((m) => !text.includes(m));
}

function attrs(tag) {
  const out = {};
  for (const m of tag.replace(/^<\w+/, '').matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** Problems on one built page, and how many lead forms it carries. */
function checkPage(html, { hasFile, apiNames }) {
  const clean = removeElements(html, [], '', { comments: true });
  const sources = [];
  const inline = [];
  for (const { attribs, text } of scriptBodies(clean)) {
    if (attribs.src) sources.push(attribs.src.split('?')[0]);
    else if (!attribs.type || /javascript|module/i.test(attribs.type)) inline.push(text);
  }
  const markup = removeElements(clean, 'script');
  const styles = [...markup.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0])).filter((l) => l.rel === 'stylesheet').map((l) => String(l.href || '').split('?')[0]);
  const problems = [];
  let leadForms = 0;
  for (const src of sources) {
    if (src.startsWith('/') && !src.startsWith('//') && !hasFile(src)) problems.push(`loads ${src}, which is not in the build`);
  }
  for (const m of markup.matchAll(/<form\b[^>]*>/gi)) {
    const form = attrs(m[0]);
    const label = form.id ? `form #${form.id}` : `form action=${form.action || '(none)'}`;
    if (String(form.action || '').startsWith('/api/') && !apiNames.has(form.action.slice(5).split(/[?/]/)[0])) problems.push(`${label} posts to ${form.action}, which has no function`);
    const rule = RULES.find((r) => r.match(form));
    if (!rule) {
      if (String(form.method || '').toLowerCase() === 'post') problems.push(`${label} posts but has no submit-script rule`);
      continue;
    }
    leadForms += 1;
    if (rule.src && !sources.includes(rule.src)) problems.push(`${rule.name}: ${rule.src} is not loaded`);
    if (rule.inline && !inline.some((s) => rule.inline.every((needle) => s.includes(needle)))) problems.push(`${rule.name}: its page script is missing`);
    if (rule.action && (form.action !== rule.action || String(form.method || '').toLowerCase() !== 'post')) problems.push(`${rule.name}: it must post to ${rule.action}, or ${SENDER} does not send it`);
    if (rule.css && !styles.includes(rule.css)) problems.push(`${rule.name}: ${rule.css} is not linked`);
    if (rule.shell && !(new RegExp(`class="[^"]*\\b${rule.shell}\\b`).test(markup) && clean.includes(`.${rule.shell} .ra-form-grid`))) problems.push(`${rule.name}: the page is missing the form's styles`);
    if (!sources.includes(GUARD)) problems.push(`${rule.name}: ${GUARD} (bot check) is not loaded`);
  }
  const ids = new Set([...markup.matchAll(/\sid\s*=\s*"([^"]+)"/gi)].map((m) => m[1]));
  for (const m of markup.matchAll(/<a\b[^>]*\shref\s*=\s*"#([^"]*(?:form|request|intake|callback|match)[^"]*)"/gi)) {
    if (!ids.has(m[1])) problems.push(`link to #${m[1]}, which is not on the page`);
  }
  return { problems, leadForms };
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

function main() {
  const fail = (lines) => {
    console.error('FAIL: form submit script contract');
    for (const l of [].concat(lines)) console.error('  ' + l);
    process.exit(1);
  };
  if (!fs.existsSync(distRoot)) fail(`${distRoot} is missing; build a pack first.`);
  const apiNames = new Set(fs.readdirSync(path.join(repoRoot, 'functions', 'api')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)));
  const hasFile = (src) => fs.existsSync(path.join(distRoot, src));
  const bad = [];
  for (const src of Object.keys(STATES)) {
    if (!hasFile(src)) continue; // a page that loads it and does not find it fails below
    for (const m of missingStates(src, fs.readFileSync(path.join(distRoot, src), 'utf8'))) bad.push(`${src}: lacks ${m}, so a send shows no state`);
  }
  let pages = 0;
  let forms = 0;
  for (const file of walk(distRoot, [])) {
    const r = checkPage(fs.readFileSync(file, 'utf8'), { hasFile, apiNames });
    pages += 1;
    forms += r.leadForms;
    for (const p of r.problems) bad.push(`${path.relative(distRoot, file)}: ${p}`);
  }
  if (!forms) fail(`no lead form on any of ${pages} pages; refusing to pass on nothing.`);
  if (bad.length) fail([`${bad.length} problem(s):`, ...bad.slice(0, 40)]);
  console.log(`PASS: form submit script contract (${forms} lead forms on ${pages} pages)`);
}

module.exports = { checkPage, missingStates };
if (require.main === module) main();
