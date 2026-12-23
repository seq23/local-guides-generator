// The answer block at the top of a next-steps page. When a city has no short local
// answer, the three ways forward are a list, not one running sentence: a reader
// picks the line that fits (Search Readiness d2, 23 Dec 2026).
const NEXT_STEPS_PATHS = [
  'Send the form below if you already want help reaching a provider.',
  'Open the education-first guides if cost, timing, or questions to ask are still unsettled.',
  'Use the lookup tools if you would rather verify things yourself first.',
];

// marketLabelHtml and localAnswerHtml arrive already escaped.
function renderNextStepsAnswerHtml(marketScoped, marketLabelHtml, localAnswerHtml) {
  const open = '<p data-next-steps-answer="true" data-citation-summary-answer="true">';
  if (localAnswerHtml) return open + localAnswerHtml + '</p>';
  return open + (marketScoped ? 'In ' + marketLabelHtml + ', three' : 'Three') + ' paths lead out of this page.</p>'
    + '<ul data-next-steps-paths="true">' + NEXT_STEPS_PATHS.map((path) => '<li>' + path + '</li>').join('') + '</ul>';
}

module.exports = { NEXT_STEPS_PATHS, renderNextStepsAnswerHtml };
