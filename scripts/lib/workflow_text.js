'use strict';

/** True when a `git add` line of a workflow file names `target`, read as plain text. */
function gitAdds(workflowText, target) {
  return String(workflowText).split('\n').some((line) => {
    const at = line.indexOf('git add ');
    return at >= 0 && line.includes(target, at);
  });
}

module.exports = { gitAdds };
