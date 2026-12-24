// Sourced local facts for the Memphis senior pages, read from
// data/local_facts/memphis.json. Every line printed here carries the source it
// was read from and the day it was read. A fact we do not hold prints nothing,
// or says we could not find it. It is never guessed.
// scripts/validation/senior_local_facts_contract.js holds these promises.
const fs = require('fs');
const path = require('path');

const FACTS_PATH = path.join(__dirname, '..', '..', 'data', 'local_facts', 'memphis.json');
let cache = null;
function loadFacts() {
  if (!cache) cache = JSON.parse(fs.readFileSync(FACTS_PATH, 'utf8'));
  return cache;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function longDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '';
}

// The two statuses that need no warning: Tennessee says "Licensed"; the
// Mississippi and Arkansas directories publish a list with no status column.
const PLAIN_STATUS = ['Licensed', 'Listed'];

const nameKey = (f) => String(f.name) + '|' + String(f.city);
let statusByName = null;
function statusFor(facility) {
  if (!statusByName) statusByName = new Map(loadFacts().communities.map((c) => [nameKey(c), c.status]));
  return statusByName.get(nameKey(facility)) || null;
}

// The same status, for a sentence that names the community. Only Tennessee
// publishes a status that is not plainly licensed.
function statusClause(facility) {
  const status = statusFor(facility);
  return status && !PLAIN_STATUS.includes(status) ? ' (Tennessee lists its licence as "' + status + '")' : '';
}

// The licence-status line inside a directory row. Unknown prints nothing.
function statusCellHtml(facility, h) {
  const status = statusFor(facility);
  if (!status || status === 'Listed') return '';
  const text = 'State status: ' + h.esc(status);
  return '<br>' + (PLAIN_STATUS.includes(status)
    ? '<span class="muted">' + text + '</span>'
    : '<strong data-licence-status="flag">' + text + '</strong>');
}

function helpers(h) {
  const facts = loadFacts();
  const { esc } = h;
  // One line under each block: the sources, grouped by the day they were read.
  const src = (...ids) => {
    const byDay = new Map();
    for (const source of [...new Set(ids)].map((id) => facts.sources[id]).filter(Boolean)) {
      const link = '<a href="' + esc(source.url) + '" rel="nofollow noopener" target="_blank">' + esc(source.short || source.title) + '</a>';
      byDay.set(source.read, [...(byDay.get(source.read) || []), link]);
    }
    const lines = [...byDay].map(([day, links]) => 'Read ' + longDate(day) + ': ' + links.join('; '));
    return lines.length ? '<p class="muted small" data-fact-source="true">' + lines.join('. ') + '.</p>' : '';
  };
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const tel = (phone) => '<a href="' + h.telHref(phone) + '">' + esc(phone) + '</a>';
  return { facts, src, tel, communities: byId(facts.communities), nursing: byId(facts.nursing_homes), hospitals: byId(facts.hospitals), adult: byId(facts.adult_day) };
}

// A community with a status that is not plainly licensed, said in words above
// every other fact, on the page of its own town only. On a page for another town
// or a hospital the status sits beside the community's own row (name cell of the
// table, or the line in "Also nearby"), never as a note about a place 34 miles off.
function statusNoteHtml(city, shown, h, x) {
  const own = (f) => city.kind !== 'hospital' && String(f.city || '').toLowerCase() === String(city.licensed_city || city.city || '').toLowerCase();
  const flagged = shown.filter(own).map((f) => ({ f, status: statusFor(f) })).filter((r) => r.status && !PLAIN_STATUS.includes(r.status));
  if (!flagged.length) return '';
  const { esc } = h;
  return flagged.map((r) => '<p data-status-note="true"><strong>Licence status:</strong> Tennessee lists ' + esc(h.titleCaseName(r.f.name)) + ' in ' + esc(r.f.city) +
    ' as "' + esc(r.status) + '". Ask what that means for a new resident before you sign.</p>').join('') + x.src('tn_aclf');
}

// Licensed or state-listed residences near the page that the table above does
// not carry: homes for the aged, Arkansas, and Mississippi personal care homes.
function otherCommunities(city, page, shown, x) {
  const inTable = new Set(shown.map(nameKey));
  return page.communities.map((ref) => ({ ...x.communities.get(ref.id), miles: ref.miles }))
    .filter((c) => c.name && c.source && !inTable.has(nameKey(c)))
    .filter((c) => !(city.kind === 'care_type' && city.care_type === 'memory_care') || c.memory_care);
}

function otherCommunitiesHtml(rows, h, x) {
  if (!rows.length) return '';
  const { esc } = h;
  return '<h3>Also nearby, not in the table above</h3><ul data-facts-list="communities">' + rows.map((c) =>
    '<li><strong>' + esc(h.titleCaseName(c.name)) + '</strong>, ' + esc(c.city) + ' ' + esc(c.state) + ', ' + c.miles.toFixed(1) + ' miles: ' + esc(c.license_type) +
    (c.status === 'Listed' ? '' : ' (' + esc(c.status) + ')') + '. ' + (c.phone ? x.tel(c.phone) : 'The state report we read lists no phone number.') + '</li>').join('') +
    '</ul>' + x.src(...rows.map((c) => c.source));
}

// The two federal warnings a family must see beside a nursing home's name, from
// the CMS provider file and matched by the home's CMS number. Only an explicit
// "no" with a file date prints as no flag; a field we do not hold is "not checked".
const SFF_WARNINGS = {
  'SFF': 'CMS lists this home as a Special Focus Facility. It has a history of serious quality problems and is inspected more often.',
  'SFF Candidate': 'CMS lists this home as a Special Focus Facility candidate. On recent inspections it is among the homes in its state with the most, and most serious, problems, so it qualifies for extra oversight.',
};
const ABUSE_WARNING = 'CMS marks this home with its abuse icon. Inspectors cited it for abuse or neglect that harmed a resident in the latest inspection cycle, or that could have harmed a resident in each of the last two.';
const careCompareUrl = (ccn) => 'https://www.medicare.gov/care-compare/details/nursing-home/' + encodeURIComponent(ccn) + '/';

function cmsWarningHtml(n, h) {
  const { esc } = h;
  const date = longDate(n.cms_date);
  const dated = date ? ' <span class="muted">(CMS file of ' + date + ')</span>' : '';
  const sffFlag = Object.prototype.hasOwnProperty.call(SFF_WARNINGS, n.sff);
  const warnings = [sffFlag ? SFF_WARNINGS[n.sff] : null, n.abuse_icon === 'Y' ? ABUSE_WARNING : null].filter(Boolean);
  const unread = [];
  if (!sffFlag && !(n.sff === '' && date)) unread.push('Special Focus status');
  if (n.abuse_icon !== 'Y' && !(n.abuse_icon === 'N' && date)) unread.push('the abuse icon');
  const lines = warnings.map((w) => '<strong data-cms-warning="flag">Federal warning: ' + esc(w) + '</strong>' + dated);
  if (unread.length) lines.push('<strong data-cms-warning="unknown">Not checked: we could not read ' + unread.join(' or ') + ' for this home.</strong>');
  if (!lines.length) lines.push('No Special Focus or abuse flag (CMS file of ' + date + ').');
  if (n.ccn) lines.push('<a href="' + careCompareUrl(n.ccn) + '" rel="nofollow noopener" target="_blank">' + esc(h.titleCaseName(n.name)) + ' on Medicare Care Compare</a>');
  return lines.map((line) => '<br>' + line).join('');
}

function nursingHtml(city, page, h, x) {
  const rows = page.nursing_homes.map((ref) => ({ ...x.nursing.get(ref.id), miles: ref.miles })).filter((n) => n.name && n.source);
  if (!rows.length) return '';
  const { esc } = h;
  return '<h3>Rehab after hospital: nursing homes near ' + esc(placeName(city)) + '</h3>' +
    '<p>Nearest first by distance from ' + esc(placeName(city)) + ', not a recommendation. Only Special Focus and abuse warnings are shown; open Care Compare for star ratings, inspections and fines.</p>' +
    '<ul data-facts-list="nursing">' + rows.map((n) =>
    '<li data-ccn="' + esc(n.ccn || '') + '"><strong>' + esc(h.titleCaseName(n.name)) + '</strong>, ' + esc(n.city) + ', ' + n.miles.toFixed(1) + ' miles' + (n.beds ? ', ' + n.beds + ' certified beds' : '') + (n.phone ? ', ' + x.tel(n.phone) : '') + cmsWarningHtml(n, h) + '</li>').join('') +
    '</ul>' + x.src(...rows.map((n) => n.source));
}

// The one thing to say about reaching a hospital's discharge planners: the
// number the hospital publishes, what its page says to do, or that we found none.
function dischargeText(hosp, h, x) {
  if (hosp.discharge_line) return h.esc(hosp.discharge_line.label) + ': ' + x.tel(hosp.discharge_line.phone) + '.';
  const main = hosp.phone ? ' Main line: ' + x.tel(hosp.phone) + '.' : '';
  const link = hosp.how_link
    ? ' <span class="muted">(<a href="' + h.esc(hosp.how_link.url) + '" rel="nofollow noopener" target="_blank">' + h.esc(hosp.how_link.label) + '</a>, read ' + longDate(hosp.how_link.read) + ')</span>'
    : '';
  if (hosp.how) return h.esc(hosp.how) + link + main;
  return 'We found no discharge-planning number to quote; ask for the case manager.' + main;
}
function hospitalSourceHtml(hosp, h) {
  return '<a href="' + h.esc(hosp.url) + '" rel="nofollow noopener" target="_blank">' + h.esc(hosp.name) + ' source</a>, read ' + longDate(hosp.read);
}

function hospitalsHtml(city, page, h, x) {
  const rows = page.hospitals.map((ref) => ({ ...x.hospitals.get(ref.id), drive_miles: ref.drive_miles, drive_minutes: ref.drive_minutes })).filter((r) => r.name && r.url);
  if (!rows.length) return '';
  const { esc } = h;
  return '<h3>Hospitals by road from ' + esc(placeName(city)) + '</h3><ul data-facts-list="hospitals">' + rows.map((r) =>
    '<li><strong>' + (r.page ? '<a href="/' + esc(r.page) + '/">' + esc(r.name) + '</a>' : esc(r.name)) + '</strong>: ' + r.drive_miles + ' miles, about ' + r.drive_minutes + ' minutes without traffic. ' +
    dischargeText(r, h, x) + ' <span class="muted">(' + hospitalSourceHtml(r, h) + ')</span></li>').join('') +
    '</ul>' + x.src('osrm');
}

function adultDayHtml(city, page, h, x) {
  const rows = page.adult_day.map((ref) => x.adult.get(ref.id || ref)).filter((a) => a && a.source);
  if (!rows.length) return '';
  const { esc } = h;
  return '<h3>Adult day care, if your parent can stay at home for now</h3><ul data-facts-list="adult-day">' + rows.map((a) =>
    '<li><strong>' + esc(a.name) + '</strong>, ' + esc(a.address) + ', ' + esc(a.city) + ' ' + esc(a.state) + (a.phone ? ', ' + x.tel(a.phone) : '') + '</li>').join('') +
    '</ul>' + x.src(...rows.map((a) => a.source));
}

// Who helps for free, what Medicaid covers and the statewide price, in one short
// block: these are the same for every town in a state, so they stay brief and the
// guides carry the detail.
function payingHtml(city, page, h, x) {
  const county = x.facts.counties[page.county];
  if (!county) return '';
  const { esc } = h;
  const aging = county.aging;
  const medicaid = x.facts.medicaid[county.medicaid];
  const state = String(page.county || '').slice(-2);
  const p = x.facts.prices;
  const month = p.assisted_living_month[state];
  const year = p.assisted_living_year[state];
  const names = { TN: 'Tennessee', MS: 'Mississippi', AR: 'Arkansas' };
  const usd = (n) => '$' + n.toLocaleString('en-US');
  const items = ['<li>Free help: <strong>' + esc(aging.name) + '</strong>, ' + x.tel(aging.phone) + (aging.phone_note ? ' (' + esc(aging.phone_note) + ')' : '') + '</li>'];
  if (medicaid) {
    items.push('<li><strong>' + esc(medicaid.program) + '</strong>: ' + esc(medicaid.facts) + (medicaid.apply ? ' ' + esc(medicaid.apply) : '') +
      (medicaid.guide ? ' <a href="' + esc(medicaid.guide) + '">Our guide</a>.' : '') + '</li>');
  }
  if (month && year) {
    items.push('<li data-facts-price="' + state + '">' + names[state] + ' median, assisted living: ' + usd(month) + ' a month, ' + usd(year) + ' a year (' + p.year + ' survey, not a quote).</li>');
  }
  return '<h3>Paying for care near ' + esc(placeName(city)) + '</h3><ul data-facts-list="help">' + items.join('') + '</ul>' +
    x.src(aging.source, ...(medicaid ? [medicaid.source, medicaid.link_source].filter(Boolean) : []), ...(month && year ? [p.source] : []));
}

function placeName(city) {
  return city.kind === 'hospital' ? city.hospital_name : city.city;
}

// The block under the directory. Each kind of page carries the facts its reader
// came for and links the town page for the rest, so a town's three pages are not
// one page printed three times.
function localFactsHtml(city, shown, h) {
  const x = helpers(h);
  const page = x.facts.pages[city.slug];
  const { esc } = h;
  const open = '<section class="section senior-facts" data-senior-facts="true" data-facts-read="' + esc(x.facts.read) + '"><h2>Local facts for ' + esc(placeName(city)) + ', read ' + longDate(x.facts.read) + '</h2>';
  const who = city.kind === 'care_type' ? 'community' : 'community or nursing home';
  const unknown = '<p data-unknown="true">Near ' + esc(placeName(city)) + ', we do not know which ' + who + ' has a room today or what each charges.</p>';
  if (!page) return open + unknown + '<p>We could not confirm local facts for this page.</p></section>';
  const others = otherCommunitiesHtml(otherCommunities(city, page, shown, x), h, x);
  let parts;
  if (city.kind === 'care_type' && city.care_type === 'memory_care') {
    parts = [others, hospitalsHtml(city, page, h, x), adultDayHtml(city, page, h, x)];
  } else if (city.kind === 'care_type') {
    parts = [others, payingHtml(city, page, h, x)];
  } else if (city.kind === 'hospital') {
    parts = [others, nursingHtml(city, page, h, x), payingHtml(city, page, h, x)];
  } else {
    parts = [others, nursingHtml(city, page, h, x), hospitalsHtml(city, page, h, x), adultDayHtml(city, page, h, x), payingHtml(city, page, h, x)];
  }
  const base = city.kind === 'care_type' ? '<p>Rehab homes, hospitals and county help for this town are on the <a href="/' + esc(city.base_slug) + '/">' + esc(city.marketLabel) + ' page</a>.</p>' : '';
  return open + statusNoteHtml(city, shown, h, x) + unknown + parts.join('') + base + '</section>';
}

const SNF_URL = 'https://www.medicare.gov/coverage/skilled-nursing-facility-care';
const APPEAL_URL = 'https://www.medicare.gov/providers-services/claims-appeals-complaints/appeals/fast-appeals';
const LTC_URL = 'https://www.medicare.gov/coverage/long-term-care';
// The day the three Medicare pages above were read.
const MEDICARE_READ = '2026-12-23';

// What to ask before discharge, on a hospital page only.
function dischargeListHtml(city, h) {
  if (city.kind !== 'hospital') return '';
  const x = helpers(h);
  const { esc } = h;
  const hosp = x.facts.hospitals.find((r) => r.page === city.slug);
  const link = (url, text) => '<a href="' + url + '" rel="nofollow noopener" target="_blank">' + text + '</a>';
  // A VA stay is not a Medicare stay: the 3-day inpatient rule and the Medicare fast appeal
  // are Medicare's, so the VA page asks the questions that hold for any hospital and cites only
  // the Medicare page that is true everywhere (assisted living is not paid for).
  const va = !!(hosp && hosp.va);
  const stay = va
    ? '<li>Is my parent admitted or under observation, and what does that change for what the VA pays after discharge?</li>'
    : '<li>Is my parent an inpatient or under observation? Medicare does not count observation time toward the 3-day stay for skilled nursing cover.</li>';
  const tooSoon = va
    ? '<li>If this is too soon, who do we ask to look at the discharge date again?</li>'
    : '<li>If this is too soon, how do we ask for a fast appeal?</li>';
  const sources = va
    ? link(LTC_URL, 'long-term care')
    : link(SNF_URL, 'skilled nursing') + ', ' + link(APPEAL_URL, 'fast appeals') + ', ' + link(LTC_URL, 'long-term care');
  return '<section class="section senior-discharge" data-senior-discharge="true">' +
    '<h2>What to ask before discharge from ' + esc(city.hospital_name) + '</h2>' +
    (hosp ? '<p><strong>Who to ask:</strong> ' + dischargeText(hosp, h, x) + ' <span class="muted">(' + hospitalSourceHtml(hosp, h) + ')</span></p>' : '') +
    '<ol>' +
    stay +
    '<li>What day is discharge, and who is the case manager?</li>' +
    '<li>Is rehab needed first, and who takes our insurance?</li>' +
    '<li>Will you send the discharge summary, medication changes, orders and TB result to the communities we choose?</li>' +
    tooSoon +
    '<li>If home comes first, what equipment and home health are ordered?</li>' +
    '</ol>' +
    '<p>Medicare does not pay the monthly fee for assisted living.</p>' +
    '<p class="muted small" data-fact-source="true">Read ' + longDate(MEDICARE_READ) + ', Medicare.gov: ' + sources + '.</p>' +
    '</section>';
}

module.exports = { loadFacts, statusFor, statusClause, statusCellHtml, cmsWarningHtml, localFactsHtml, dischargeListHtml, longDate, PLAIN_STATUS, MEDICARE_READ, FACTS_PATH };
