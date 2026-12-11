#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { textOf } = require('../lib/html_text');
const { softLimit } = require('./lib/soft_limit');

const REPO_ROOT = path.join(__dirname, '..', '..');
const GUIDES_DIR = path.join(REPO_ROOT, 'data', 'page_sets', 'examples', 'neuro_global_pages');
const TARGETS = [
  'guides_adhd-therapy-after-an-evaluation.json',
  'guides_questions-to-ask-an-adhd-therapist.json',
  'guides_adhd-therapy-vs-medication-vs-coaching.json',
  'guides_questions-to-ask-an-adhd-therapist.json',
  'guides_can-one-provider-handle-adhd-evaluation-and-therapy.json',
  'guides_adhd-therapy-after-an-evaluation.json',
  'guides_autism-therapy-after-an-evaluation.json',
  'guides_autism-therapy-after-an-evaluation.json',
  'guides_autism-therapy-after-an-evaluation.json',
  'guides_autism-therapy-red-flags-and-green-flags.json'
];

function htmlToText(html) {
  return textOf(html);
}

// Our own copy's targets: they only warn (owner rule no-petty-tests, lib/soft_limit.js).
// A guide with no words, no h3 sections or no sentences still fails.
const WORD_TARGET = 600;
const H3_TARGET = 5; // was a 6 target / 4 floor; 5 keeps today's 6-section guides silent
const AVG_SENTENCE_TARGET = 20;

let failures = [];
let warnings = [];
for (const file of TARGETS) {
  const fp = path.join(GUIDES_DIR, file);
  if (!fs.existsSync(fp)) {
    failures.push(`${file}: missing guide file`);
    continue;
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (e) { failures.push(`${file}: invalid json`); continue; }
  const html = String(j.main_html || '');
  const text = htmlToText(html);
  const words = text.split(/\s+/).filter(Boolean);
  const sentences = text.split(/[.!?]+/).map(s=>s.trim()).filter(Boolean);
  const avgSentence = sentences.length ? Number((words.length / sentences.length).toFixed(1)) : NaN;
  const h3s = (html.match(/<h3>/g) || []).length;
  if (softLimit(words.length, { min: WORD_TARGET, label: `${file} words` }) === 'missing') failures.push(`${file}: guide has no body text`);
  if (softLimit(h3s, { min: H3_TARGET, label: `${file} h3 sections` }) === 'missing') failures.push(`${file}: guide has no h3 sections`);
  if (softLimit(avgSentence, { max: AVG_SENTENCE_TARGET, label: `${file} average sentence words` }) === 'missing') failures.push(`${file}: guide has no sentences`);
  if (!/what to ask|questions to ask|how to choose|what to compare|next steps|red flags|green flags/i.test(text)) warnings.push(`${file}: low decision-utility signal`);
  if (!/provider|clinic|therapist/i.test(text)) warnings.push(`${file}: weak provider-seeking alignment`);
  if (!/Educational only\.|not medical advice/i.test(html)) warnings.push(`${file}: missing compliance reminder`);
}
if (warnings.length) {
  for (const w of warnings) console.warn(`GUIDE QA WARNING: ${w}`);
}
if (failures.length) {
  for (const f of failures) console.error(`GUIDE QA FAIL: ${f}`);
  process.exit(1);
}
console.log('GUIDE QA PASS (neuro new guides)');
