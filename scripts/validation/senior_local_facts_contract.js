// Wrong or stale local facts on the Memphis senior pages.
//
// Reads data/local_facts/memphis.json and fails when a fact has no source or
// read date, when a read is older than MAX_AGE_DAYS, when the file disagrees
// with another copy of the same fact in this repository, or when a built page
// drops the facts, their source, a licence warning or the request form.
// It never fetches anything: a source that is down is unknown, not false.
// --built: the senior build must be in dist/, so a source-only pass cannot count.
const fs = require('fs');
const path = require('path');
const localFacts = require('../lib/senior_local_facts');
const { textOf } = require('../lib/html_text');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');
// The sources are reread by hand. Past WARN_AGE_DAYS the run says so; past
// MAX_AGE_DAYS the pages would be presenting last year as current, and it fails.
const WARN_AGE_DAYS = 180;
const MAX_AGE_DAYS = 270;
// Federal warnings change monthly: the CMS file date on each nursing home.
const CMS_WARN_AGE_DAYS = 90;
const CMS_MAX_AGE_DAYS = 150;
const ITEM_GROUPS = ['communities', 'adult_day', 'nursing_homes'];

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const digits = (s) => String(s || '').replace(/\D/g, '');
const ageDays = (iso, now) => Math.floor((now - Date.parse(iso + 'T00:00:00Z')) / 86400000);
const isDay = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) && !Number.isNaN(Date.parse(iso + 'T00:00:00Z'));

function loadRepo() {
  return {
    cities: readJson('data/page_sets/examples/cities_senior_living_v1.json'),
    facilities: readJson('data/listings/senior-living/facilities.json').facilities,
    costSources: readJson('data/research/costs/sources.json').sources,
  };
}

function checkData(facts, repo, now = Date.now()) {
  const problems = [];
  const warnings = [];
  const date = (where, iso) => {
    if (!isDay(iso)) { problems.push(`${where}: no read date`); return; }
    const age = ageDays(iso, now);
    if (age < -1) problems.push(`${where}: read date ${iso} is in the future`);
    else if (age > MAX_AGE_DAYS) problems.push(`${where}: stale, read ${iso}, ${age} days ago (limit ${MAX_AGE_DAYS})`);
    else if (age > WARN_AGE_DAYS) warnings.push(`${where}: read ${iso}, ${age} days ago; reread before ${MAX_AGE_DAYS}`);
  };
  const sources = facts.sources || {};
  if (!Object.keys(sources).length) problems.push('no sources');
  for (const [id, s] of Object.entries(sources)) {
    if (!/^https:\/\//.test(String(s.url || '')) || !s.title) problems.push(`source ${id}: needs a title and an https link`);
    date(`source ${id}`, s.read);
  }
  const needSource = (where, id) => { if (!sources[id]) problems.push(`${where}: source "${id}" is not in the source list`); };

  for (const group of ITEM_GROUPS) {
    if (!(facts[group] || []).length) problems.push(`${group}: empty`);
    for (const item of facts[group] || []) {
      needSource(`${group} ${item.id}`, item.source);
      date(`${group} ${item.id}`, item.read);
    }
  }
  for (const h of facts.hospitals || []) {
    if (!/^https:\/\//.test(String(h.url || ''))) problems.push(`hospital ${h.id}: no source link`);
    date(`hospital ${h.id}`, h.read);
  }
  for (const [name, c] of Object.entries(facts.counties || {})) {
    needSource(`county ${name}`, c.aging && c.aging.source);
    if (!facts.medicaid[c.medicaid]) problems.push(`county ${name}: no Medicaid entry`);
  }
  for (const [name, m] of Object.entries(facts.medicaid || {})) needSource(`medicaid ${name}`, m.source);
  needSource('prices', facts.prices && facts.prices.source);

  // A nursing home's warnings are keyed by its CMS number. null is "not checked";
  // a missing field or a value we do not know how to say stops the build. CMS
  // posts this file monthly, so it goes stale sooner than the rest.
  const ccns = new Set();
  for (const n of facts.nursing_homes || []) {
    const where = `nursing home ${n.id}`;
    if (!/^[0-9A-Z]{6}$/.test(String(n.ccn || ''))) problems.push(`${where}: no CMS number`);
    else if (ccns.has(n.ccn)) problems.push(`${where}: CMS number ${n.ccn} is used twice`);
    ccns.add(n.ccn);
    if (![null, '', 'SFF', 'SFF Candidate'].includes(n.sff)) problems.push(`${where}: Special Focus status ${JSON.stringify(n.sff)} is not one we can say`);
    if (![null, 'Y', 'N'].includes(n.abuse_icon)) problems.push(`${where}: abuse icon ${JSON.stringify(n.abuse_icon)} is not Y, N or not checked`);
    if (!localFacts.longDate(n.cms_date)) problems.push(`${where}: no CMS file date`);
    else {
      const age = ageDays(n.cms_date, now);
      if (age > CMS_MAX_AGE_DAYS) problems.push(`${where}: CMS file of ${n.cms_date} is ${age} days old (limit ${CMS_MAX_AGE_DAYS})`);
      else if (age > CMS_WARN_AGE_DAYS) warnings.push(`${where}: CMS file of ${n.cms_date} is ${age} days old; reread before ${CMS_MAX_AGE_DAYS}`);
    }
  }

  // Every page in the set has an entry, and every entry points at real rows.
  const ids = Object.fromEntries([...ITEM_GROUPS, 'hospitals'].map((g) => [g, new Set((facts[g] || []).map((r) => r.id))]));
  for (const city of repo.cities) {
    const page = (facts.pages || {})[city.slug];
    if (!page) { problems.push(`page ${city.slug}: no local facts`); continue; }
    if (!facts.counties[page.county]) problems.push(`page ${city.slug}: county "${page.county}" has no entry`);
    for (const g of [...ITEM_GROUPS, 'hospitals']) {
      for (const ref of page[g] || []) if (!ids[g].has(ref.id || ref)) problems.push(`page ${city.slug}: unknown ${g} "${ref.id || ref}"`);
    }
  }

  // The same fact held twice must agree.
  const byName = new Map(repo.facilities.map((f) => [f.name + '|' + f.city, f]));
  for (const c of facts.communities || []) {
    const listed = byName.get(c.name + '|' + c.city);
    if (listed && c.phone && digits(listed.phone) !== digits(c.phone)) problems.push(`${c.name}: phone ${c.phone} here, ${listed.phone} in the directory`);
  }
  for (const city of repo.cities.filter((c) => c.kind === 'hospital')) {
    const h = (facts.hospitals || []).find((r) => r.page === city.slug);
    if (!h) { problems.push(`page ${city.slug}: no hospital record`); continue; }
    const street = (a) => String(a || '').split(',')[0].toLowerCase().replace(/\b(north|south|east|west)\b/g, (w) => w[0]).replace(/\b(avenue|ave|road|rd|street|st|drive|dr|boulevard|blvd|parkway|pkwy)\b\.?/g, '').replace(/[^a-z0-9]/g, '');
    if (street(city.hospital_address) !== street(h.address)) problems.push(`page ${city.slug}: page says "${city.hospital_address}", the source read says "${h.address}"`);
  }
  const tnMedian = facts.prices && facts.prices.assisted_living_year && facts.prices.assisted_living_year.TN;
  const carescout = repo.costSources.find((s) => s.id === 'carescout_2025_tennessee');
  if (!tnMedian || !carescout || !String(carescout.what_it_gives).includes('$' + tnMedian.toLocaleString('en-US'))) {
    problems.push(`Tennessee yearly median ${tnMedian} is not the figure data/research/costs/sources.json records`);
  }
  for (const [state, month] of Object.entries((facts.prices || {}).assisted_living_month || {})) {
    const year = facts.prices.assisted_living_year[state];
    // The survey rounds the month and the year separately.
    if (!year || Math.abs(month * 12 - year) > 12) problems.push(`prices ${state}: ${month} a month does not match ${year} a year`);
  }
  return { problems, warnings };
}

// Any "$NN,NNN" named as the Tennessee median must be the survey's figure.
// Takes HTML or plain text. Script bodies stay in: the FAQ answers sit in JSON-LD too.
function wrongMedians(html, median) {
  const text = textOf(html, { skip: [], sep: '' });
  const re = /median[^.$]{0,80}in Tennessee at \$([\d,]+)/g;
  return [...text.matchAll(re)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n !== median);
}

// A nursing home with a federal warning (or one we could not check) is never
// named on any page without it: its name may appear only inside its own list
// row, marked with its CMS number, and that row says what the data says.
function checkWarnings(label, html, facts) {
  const problems = [];
  const bad = (why) => problems.push(`${label}: ${why}`);
  const plain = (s) => s.replace(/&amp;/g, '&').replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/\s+/g, ' ').toLowerCase();
  const byCcn = new Map(facts.nursing_homes.map((n) => [n.ccn, n]));
  const rest = html.replace(/<li data-ccn="([^"]*)">([\s\S]*?)<\/li>/g, (whole, ccn, body) => {
    const n = byCcn.get(ccn);
    if (!n) { bad(`a row carries CMS number "${ccn}", which is not in the data`); return ' '; }
    const row = plain(body);
    const has = (words) => row.includes(words.toLowerCase());
    if (!has('<strong>' + n.name + '</strong>')) bad(`the row for CMS number ${ccn} does not name ${n.name}`);
    if (!has('/care-compare/details/nursing-home/' + ccn + '/')) bad(`${n.name}: no Care Compare link`);
    const sff = n.sff === 'SFF' || n.sff === 'SFF Candidate';
    const candidate = n.sff === 'SFF Candidate';
    if (sff !== has('Special Focus Facility')) bad(`${n.name}: the Special Focus warning does not match the data`);
    if (sff && candidate !== has('Special Focus Facility candidate')) bad(`${n.name}: candidate and Special Focus Facility are mixed up`);
    if ((n.abuse_icon === 'Y') !== has('marks this home with its abuse icon')) bad(`${n.name}: the abuse icon warning does not match the data`);
    const unread = !(sff || n.sff === '') || !['Y', 'N'].includes(n.abuse_icon);
    if (unread !== has('Not checked')) bad(`${n.name}: a field we could not read must say "Not checked", and only then`);
    if ((!unread && !sff && n.abuse_icon === 'N') !== has('No Special Focus or abuse flag')) bad(`${n.name}: "no flag" does not match the data`);
    if (!unread && !has('CMS file of ' + localFacts.longDate(n.cms_date))) bad(`${n.name}: the CMS file date is missing`);
    return ' ';
  });
  const outside = plain(rest) + ' ' + plain(textOf(rest, { skip: [], sep: '' }));
  for (const n of facts.nursing_homes) {
    if (n.sff === '' && n.abuse_icon === 'N') continue;
    if (outside.includes(plain(n.name))) bad(`${n.name} is named without its federal warnings`);
  }
  return problems;
}

function checkPage(city, html, facts) {
  const problems = [];
  const bad = (why) => problems.push(`${city.slug}: ${why}`);
  if (!html.includes('data-senior-facts="true"')) { bad('no local facts block'); return problems; }
  if (!html.includes('id="senior-intake"')) bad('the request form is missing');
  const block = html.slice(html.indexOf('data-senior-facts="true"'));
  const section = block.slice(0, block.indexOf('</section>'));
  if (!section.includes('data-fact-source="true"')) bad('local facts carry no source line');
  if (!section.includes('data-unknown="true"')) bad('local facts do not say what we do not know');
  if (!section.includes(localFacts.longDate(facts.read))) bad('local facts carry no read date');
  // The licence status note sits above the first list and needs its own source.
  const head = section.split('<h3>')[0];
  if (head.includes('data-status-note="true"') && !head.includes('data-fact-source="true"')) bad('no source under the licence status note');
  for (const part of section.split('<h3>').slice(1)) {
    if (!part.includes('data-fact-source="true"')) bad(`no source under "${part.slice(0, part.indexOf('<'))}"`);
  }
  // Every page but the memory care ones says what a month costs across the state.
  if (city.care_type !== 'memory_care' && !section.includes('data-facts-price=')) bad('local facts carry no state price');
  // A community that is not plainly licensed is named with its status wherever it appears.
  for (const c of facts.communities.filter((r) => !localFacts.PLAIN_STATUS.includes(r.status))) {
    const page = facts.pages[city.slug];
    const name = c.name.toLowerCase();
    const shown = html.toLowerCase().includes('<strong>' + name + '</strong>');
    if (shown && !html.includes(c.status)) bad(`${c.name} is shown without "${c.status}"`);
    if (city.kind === 'city' && page.communities.some((r) => r.id === c.id) && !html.includes(c.status)) bad(`${c.name} is near and its status "${c.status}" is not said`);
  }
  if (city.kind === 'hospital') {
    const h = facts.hospitals.find((r) => r.page === city.slug);
    if (!html.includes('data-senior-discharge="true"')) bad('no "what to ask before discharge" list');
    else if (h && h.discharge_line && !html.includes(h.discharge_line.phone)) bad(`the discharge line ${h.discharge_line.phone} is missing`);
  }
  for (const n of wrongMedians(html, facts.prices.assisted_living_year.TN)) bad(`names $${n.toLocaleString('en-US')} as the Tennessee median`);
  return problems;
}

function main() {
  const fail = (list) => {
    console.error('SENIOR LOCAL FACTS CONTRACT FAIL');
    list.slice(0, 40).forEach((p) => console.error('  - ' + p));
    process.exit(1);
  };
  const facts = localFacts.loadFacts();
  const repo = loadRepo();
  const { problems, warnings } = checkData(facts, repo);

  const dir = path.join(ROOT, 'data', 'page_sets', 'examples', 'senior_living_global_pages');
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const n of wrongMedians(text, facts.prices.assisted_living_year.TN)) problems.push(`${f}: names $${n.toLocaleString('en-US')} as the Tennessee median`);
  }

  const site = readJson('data/site.json');
  const built = /senior_living_v1\.json$/.test(String(site.pageSetFile || '')) && fs.existsSync(path.join(DIST, 'index.html'));
  if (process.argv.includes('--built') && !built) fail(['--built was asked and dist/ does not hold the senior pack']);
  let pages = 0;
  let read = 0;
  if (built) {
    for (const city of repo.cities) {
      const file = path.join(DIST, city.slug, 'index.html');
      if (!fs.existsSync(file)) { problems.push(`${city.slug}: page not built`); continue; }
      problems.push(...checkPage(city, fs.readFileSync(file, 'utf8'), facts));
      pages += 1;
    }
    // Every page the site serves, not only the town and hospital ones.
    for (const rel of fs.readdirSync(DIST, { recursive: true })) {
      if (!String(rel).endsWith('.html')) continue;
      problems.push(...checkWarnings(String(rel), fs.readFileSync(path.join(DIST, String(rel)), 'utf8'), facts));
      read += 1;
    }
  }
  warnings.slice(0, 10).forEach((w) => console.warn('⚠️  ' + w));
  if (problems.length) fail(problems);
  console.log(`✅ SENIOR LOCAL FACTS CONTRACT PASS (${facts.communities.length} communities, ${facts.hospitals.length} hospitals, ${Object.keys(facts.pages).length} page entries${pages ? `; ${pages} town and hospital pages, ${read} pages read for nursing warnings` : ''})`);
}

module.exports = { checkData, checkPage, checkWarnings, loadRepo, wrongMedians, MAX_AGE_DAYS };
if (require.main === module) main();
