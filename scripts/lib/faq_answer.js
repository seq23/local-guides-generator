'use strict';
// An FAQ answer whose page set names its items shows them as a list (d2, 23 Dec
// 2026). The words stay the answer's own, so the FAQPage JSON-LD keeps the same text.
function faqAnswerHtml(a, list, escapeHtml) {
  const at = list && list.length ? a.indexOf(list[0]) : -1;
  if (at <= 0) return `<p>${escapeHtml(a)}</p>`;
  return `<p>${escapeHtml(a.slice(0, at).trim())}</p><ul>${list.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`;
}

module.exports = { faqAnswerHtml };
