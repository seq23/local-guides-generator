// Sharing is off: no senior page or email may say that we introduce or pass a family to a community,
// that a community will receive their details or contact them, or that anyone pays for that.
// Such a sentence is allowed only when it denies it. Editorial advice about what a family or a case
// manager sends to a community is not a claim about us.
const PLACE = /\b(communit(y|ies)|facilit(y|ies))\b/i;
// Our own subject, ahead of the verb: "send these to the communities we choose" is the family speaking.
const WE = /\b(we|our)\b/i;
const WE_PASS = /\b(introduc\w*|referr\w*|refers?|connect(s|ed|ing)?|match(es|ed|ing)?|pass(es|ed|ing)? (you|your|it|them)\b|forward\w*|send(s|ing)?|sent|shar(e|es|ed|ing))\b/i;
const ALWAYS = [
  /\bintroduc(e|es|ed|ing|tion|tions)\b[^.]{0,60}\b(you|your|famil\w+|communit\w+)/i,
  /\b(referral|placement) fees?\b/i,
  /\bsponsor(ed|ships?|s)?\b/i,
  /\bget matched\b/i,
  /\bcommunit\w+ (will|may|can|might) (then )?(call|contact|text|email|reach out to) (you|your)\b/i,
  /\bcommunit\w+ (will|may|can|might)? ?(receive|receives|get|gets) (your|the) (name|details|request|number|information|contact)/i,
  /\b(communit\w+|facilit\w+)\b[^.]{0,40}\bpays? us\b/i,
  /\b(sent|shared|passed|forwarded|given) (to|with) (the |a |any |our |local |nearby |matching |up to \w+ )?(communit\w+|facilit\w+)/i,
  /\byour (details|request|information|name|number)\b[^.]{0,30}\b(sent|shared|passed|forwarded|given) to\b/i,
];
const DENIES = /\b(not|no|never|nothing|nobody|none|neither|without|don't|doesn't|won't|isn't|aren't)\b/i;

function sentences(text) {
  return String(text).split(/(?<=[.?!])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

// Judged clause by clause, so a "no" about something else does not excuse the claim.
function clausesOf(sentence) {
  return sentence.split(/[,;:]|\bbut\b|\band (?=we|they|a |the )/i);
}

function claimsPassing(sentence) {
  if (ALWAYS.some((re) => re.test(sentence)) && !DENIES.test(sentence)) return true;
  if (!PLACE.test(sentence)) return false;
  const hits = clausesOf(sentence).filter((c) => { const we = c.search(WE); return we >= 0 && WE_PASS.test(c.slice(we)); });
  return hits.some((c) => !DENIES.test(c));
}

/** Visible words of an HTML page: text, meta descriptions and structured data. */
function pageText(html) {
  return String(html)
    .replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, ' ')
    .replace(/<meta\b[^>]*\bcontent="([^"]*)"[^>]*>/gi, ' $1.\n')
    .replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script\b[^>]*>/gi, (m, j) => ` ${j.replace(/",\s*"/g, '.\n').replace(/[{}[\]"]/g, ' ')}\n`)
    .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, ' ')
    .replace(/<\/(p|li|h\d|div|td|th|summary|button|label|option|a|title|section)>/gi, '.\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&#x27;|&rsquo;|’/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ');
}

module.exports = { claimsPassing, sentences, pageText };
