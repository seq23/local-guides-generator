'use strict';
/**
 * The one rule for size and count limits on this repository's own text.
 *
 * Owner rule no-petty-tests (6 Dec 2026, replacing the 2 Nov 2026 "fails only
 * below 75%" ruling): "A count or size of our own text never fails a build; at
 * most it warns with 10%+ cushion. Hard limits only where an outside system or
 * she set the number."
 *
 * So a word, character, section or FAQ count of our own copy is judged here:
 *  - 'missing': the value is 0, negative, NaN or not a number. The thing is not
 *    there at all (or could not be measured), which is a real defect (Rule 0),
 *    and the caller fails on it.
 *  - 'warn': within 10% of a limit, or past it. Printed as one SOFT LIMIT line,
 *    never a failure.
 *  - 'ok': clear of every limit by more than 10%.
 *
 * Hard limits (a number an outside system or the owner set, a clip the
 * generator applies, a Rule 0 inventory floor, a legal pin) never come through
 * here: they stay plain failures in their own validator.
 */
const CUSHION = 0.1;

// 'missing' | 'warn' | 'ok'. min and max are both optional.
function judge(value, { min, max } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'missing';
  if (min !== undefined && value <= min * (1 + CUSHION)) return 'warn';
  if (max !== undefined && value >= max * (1 - CUSHION)) return 'warn';
  return 'ok';
}

// The line a warning prints, shared so a validator that sums many values into
// one line words it the same way.
function describe(value, { min, max } = {}) {
  const target = min !== undefined && max !== undefined ? `${min}-${max}` : min !== undefined ? `at least ${min}` : `at most ${max}`;
  return `${value} (soft target ${target}; within 10% or past it warns, never fails: no-petty-tests)`;
}

// judge() plus one console.warn when it warns. Returns the verdict; the caller
// fails only on 'missing'.
function softLimit(value, { min, max, label }) {
  const verdict = judge(value, { min, max });
  if (verdict === 'warn') console.warn(`SOFT LIMIT ${label}: ${describe(value, { min, max })}`);
  return verdict;
}

// The one soft window for a page's definition paragraph (homepage, next-steps,
// strengthened guides and state hubs). The copy aims at 40-60 words (Search
// Readiness b4), and the search loop still refuses a model draft outside 40-60
// (canonical_loop.mjs gateStrengthening). For the committed copy the warning
// window sits 10% outside the 42-60 words measured on 11 Dec 2026, so today's
// pages are silent and only a real drift warns.
const DEFINITION_WORDS = Object.freeze({ min: 35, max: 70 });

module.exports = { CUSHION, DEFINITION_WORDS, judge, describe, softLimit };
