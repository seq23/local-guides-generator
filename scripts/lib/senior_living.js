'use strict';
/**
 * The senior-living vertical (memphisseniorcarehomes.com).
 *
 * Everything this pack renders that the other five packs do not lives here, so
 * build_city_sites.js only asks "is this senior-living?" and calls in:
 *  - the licensed-facility directory (data/listings/senior-living/facilities.json,
 *    from the Tennessee Health Facilities Commission registry), shown on every
 *    city and hospital-proximity page, nearest first;
 *  - the intake embed slot the lead backend mounts into (assets/senior-intake.js
 *    and functions/api/senior-* belong to the backend, never to this file);
 *  - the "how we are paid" line in the footer and beside the directory. Since 23
 *    Dec 2026 nothing is sold here and nothing about a family goes to a community
 *    (lib/senior/sharing.mjs), and these words say exactly that.
 *
 * The vertical's public id is `senior-living` (data/contracts/velocity_vertical_aliases.json);
 * the page-set file name gives the internal pack key `senior_living`.
 */
const localFacts = require('./senior_local_facts');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PACK_KEY = 'senior_living';
const PUBLIC_ID = 'senior-living';
const FACILITIES_PATH = path.join(ROOT, 'data', 'listings', 'senior-living', 'facilities.json');
const SEAT_SOURCE = path.join(ROOT, 'data', 'senior_seat.json');
const HOME_CITY_SLUG = 'memphis-tn';
const HOME_ZIP = '38104';
const DISCLOSURE = 'We are not paid for this guide. It is free to families, no community pays us, and nothing you tell us is shared with any community.';

// R-LEAD-09 (health-care counsel, Anti-Kickback Statute, 12 Dec 2026): fees only on private-pay move-ins.
// No fee is charged or offered while nothing is sold, so no page shows this; it
// must be on /for-providers/ again before any fee is offered.
const PLACEMENT_FEE_RULE = 'We charge a placement fee only when a family pays privately. There is never a fee for a move-in paid in any part by Medicaid, Medicare or a VA benefit.';

function isSeniorLiving(verticalKey) {
  const v = String(verticalKey || '').trim().toLowerCase();
  return v === PACK_KEY || v === PUBLIC_ID;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let facilitiesCache = null;
function loadFacilities() {
  if (facilitiesCache) return facilitiesCache;
  const doc = JSON.parse(fs.readFileSync(FACILITIES_PATH, 'utf8'));
  facilitiesCache = doc;
  return doc;
}

function milesBetween(aLat, aLng, bLat, bLng) {
  if ([aLat, aLng, bLat, bLng].some((x) => typeof x !== 'number' || !isFinite(x))) return null;
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// The communities shown on one page: every licensed community in the page's own
// city first (a city page that hid one of its own communities would be a wrong
// directory), then the nearest others until the page shows at least MIN.
// A memory care page (kind care_type, care_type memory_care) lists only the
// communities the state records as having a secured unit; an assisted living
// page lists every licensed community, since each one holds an assisted living
// licence. A Memphis neighbourhood has no licensed city of its own, so its "own"
// communities are the ones within NEIGHBORHOOD_MILES of its centre.
const MIN_ROWS = 10;
const NEIGHBORHOOD_MILES = 4;
// Every directory row the page's list is chosen from, nearest first. A count or a
// "nearest" claim reads this: the list itself is cut to MIN_ROWS, own town first.
function directoryRows(city) {
  let all = loadFacilities().facilities || [];
  if (city.kind === 'care_type' && city.care_type === 'memory_care') all = all.filter((f) => f.memory_care);
  const withDist = all.map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) }));
  return withDist.sort((a, b) => (a.miles == null ? 1e9 : a.miles) - (b.miles == null ? 1e9 : b.miles));
}

function facilitiesForPage(city) {
  const withDist = directoryRows(city);
  if (city.kind === 'hospital') return withDist.slice(0, MIN_ROWS);
  const own = String(city.licensed_city || city.city || '').toLowerCase();
  const inCity = city.neighborhood_of
    ? withDist.filter((f) => f.miles != null && f.miles <= NEIGHBORHOOD_MILES)
    : withDist.filter((f) => String(f.city || '').toLowerCase() === own);
  const rest = withDist.filter((f) => !inCity.includes(f));
  return inCity.concat(rest.slice(0, Math.max(0, MIN_ROWS - inCity.length)));
}

function intakeSlotHtml(citySlug, zip) {
  // The wizard mounts its questions here. Declare the actual form in the
  // source HTML so recording eligibility can distinguish it from a CTA link.
  return '<form id="senior-intake" aria-label="Senior care matching" data-vertical="senior-living" data-city="' + esc(citySlug) + '" data-zip="' + esc(zip) + '"></form><script src="/assets/senior-intake.js" defer></script>';
}

function intakeSlotForCity(city) {
  return intakeSlotHtml(city.slug, city.primary_zip);
}

function intakeSlotForSite() {
  return intakeSlotHtml(HOME_CITY_SLUG, HOME_ZIP);
}

function titleCaseName(n) {
  const s = String(n || '');
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;
}

function isMemoryCarePage(city) { return city.kind === 'care_type' && city.care_type === 'memory_care'; }
function isAssistedLivingPage(city) { return city.kind === 'care_type' && city.care_type === 'assisted_living'; }
// What a page covers, in running text ("memory care", "assisted living", or both).
function topicFor(city) {
  if (isMemoryCarePage(city)) return 'memory care';
  if (isAssistedLivingPage(city)) return 'assisted living';
  return 'assisted living and memory care';
}
function stateName(st) { return st === 'MS' ? 'Mississippi' : (st === 'AR' ? 'Arkansas' : 'Tennessee'); }
function aAn(word) { return (/^[aeiou]/i.test(String(word || '')) ? 'an ' : 'a ') + word; }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
function sumBeds(list, key) { return list.reduce((a, f) => a + (typeof f[key] === 'number' ? f[key] : 0), 0); }

function h1For(city) {
  if (city.kind === 'hospital') return 'Assisted living and memory care near ' + esc(city.hospital_name);
  if (city.kind === 'care_type') return (isMemoryCarePage(city) ? 'Memory care in ' : 'Assisted living in ') + esc(city.marketLabel);
  return 'Assisted living and memory care in ' + esc(city.marketLabel);
}

function cityIntroHtml(city) {
  const list = facilitiesForPage(city);
  const mc = list.filter((f) => f.memory_care).length;
  // What assisted living and memory care ARE is defined once, on the home page
  // (validate:homepage-definition). The same 56 words on every town page made
  // neighbouring pages near-copies and pushed the local facts down the screen.
  if (city.kind === 'hospital') {
    return '<section class="section senior-city-intro" data-senior-city-intro="hospital">' +
      '<p>If your parent is being discharged from <strong>' + esc(city.hospital_name) + '</strong> (' + esc(city.hospital_address) + ') and cannot safely go home, these are the ' + list.length + ' licensed assisted living communities closest to the hospital, ' + mc + ' of them with secured memory care beds. ' +
      'Ask the hospital case manager or discharge planner for the discharge summary, medication list and physician orders now: every community below will ask for them before it can assess your parent.</p>' +
      '<p class="muted">Read <a href="/guides/hospital-discharge-to-assisted-living-memphis/">From hospital to assisted living</a> for the timeline and what to have ready in 72 hours.</p>' +
      '</section>';
  }
  if (city.kind === 'care_type') return '<section class="section senior-city-intro" data-senior-city-intro="' + esc(city.care_type) + '">' + careTypeLeadHtml(city, list) + '</section>';
  if (city.neighborhood_of) {
    const near = list.filter((f) => f.miles != null && f.miles <= NEIGHBORHOOD_MILES);
    const first = list[0];
    const lead = near.length
      ? esc(city.city) + ' is a Memphis neighbourhood, so the state registry files its communities under Memphis. ' + plural(near.length, 'licensed assisted living community lies', 'licensed assisted living communities lie') + ' within ' + NEIGHBORHOOD_MILES + ' miles of the centre of ' + esc(city.city) + ' (ZIP ' + esc(city.primary_zip) + '); below ' + (near.length === 1 ? 'it is' : 'they are') + ' listed first, then the nearest others, ' + mc + ' of the ' + list.length + ' with memory care.'
      : 'No licensed assisted living community lies within ' + NEIGHBORHOOD_MILES + ' miles of the centre of ' + esc(city.city) + ' (ZIP ' + esc(city.primary_zip) + '). Below are the ' + list.length + ' licensed communities nearest to it, ' + mc + ' of them with memory care; the closest is ' + esc(shownName(first)) + ', ' + first.miles.toFixed(1) + ' miles away in ' + esc(first.city) + '.';
    return '<section class="section senior-city-intro" data-senior-city-intro="neighborhood"><p>' + lead + '</p></section>';
  }
  const own = list.filter((f) => String(f.city || '').toLowerCase() === String(city.licensed_city || city.city).toLowerCase()).length;
  const nearest = list[0];
  const lead = city.state === 'AR'
    ? 'Families in ' + esc(city.marketLabel) + ' often look east across the river. This directory lists communities licensed in Tennessee and Mississippi; Arkansas licenses its own, and those we found nearby are listed under the table. In the table are the ' + list.length + ' licensed communities nearest to ' + esc(city.city) + ', ' + mc + ' of them with memory care.'
    : (own
      ? esc(city.city) + ' has ' + own + ' licensed assisted living ' + (own === 1 ? 'community' : 'communities') + ' in the ' + (city.state === 'MS' ? 'Mississippi' : 'Tennessee') + ' registry. Below ' + (own === 1 ? 'it is' : 'they are') + ' listed first, then the nearest others, ' + mc + ' of the ' + list.length + ' with memory care.'
      : 'The ' + (city.state === 'MS' ? 'Mississippi' : 'Tennessee') + ' registry lists no assisted living community with ' + aAn(esc(city.city)) + ' address' + (city.county ? ' (' + esc(city.county) + ')' : '') + ', so below are the ' + list.length + ' licensed communities nearest to ' + esc(city.city) + ', ' + mc + ' of them with memory care. The closest is ' + esc(shownName(nearest)) + ' in ' + esc(nearest.city) + ', ' + nearest.miles.toFixed(1) + ' miles away; every row shows its distance.');
  return '<section class="section senior-city-intro" data-senior-city-intro="city"><p>' + lead + '</p></section>';
}

function telHref(phone) {
  return 'tel:+1' + String(phone || '').replace(/\D/g, '');
}

const factHelpers = { esc, titleCaseName, telHref };
// A community's name never appears without the licence status Tennessee gives it.
const shownName = (f) => titleCaseName(f.name) + localFacts.statusClause(f);

// The discharge questions (hospital pages), the licensed directory, then the
// sourced local facts.
function directoryHtml(city) {
  return localFacts.dischargeListHtml(city, factHelpers) + directoryTableHtml(city) +
    localFacts.localFactsHtml(city, facilitiesForPage(city), factHelpers);
}

function directoryTableHtml(city) {
  const doc = loadFacilities();
  const list = facilitiesForPage(city);
  const rows = list.map((f) => {
    const site = f.website ? '<a href="' + esc(f.website) + '" rel="nofollow noopener" target="_blank">Website</a>' : '<span class="muted">No website listed</span>';
    const dist = f.miles == null ? '' : f.miles.toFixed(1) + ' mi';
    return '<tr data-facility-license="' + esc(f.license_number) + '">' +
      '<td><strong>' + esc(titleCaseName(f.name)) + '</strong><br><span class="muted">' + esc(f.address) + ', ' + esc(f.city) + ', ' + esc(f.state) + ' ' + esc(f.zip) + '</span>' + localFacts.statusCellHtml(f, factHelpers) + '</td>' +
      '<td><a href="' + telHref(f.phone) + '">' + esc(f.phone) + '</a></td>' +
      '<td>' + (f.memory_care ? (typeof f.secured_beds === 'number' ? 'Yes (' + esc(f.secured_beds) + ' secured beds)' : 'Yes (licensed dementia unit)') : 'No') + '</td>' +
      // A Mississippi row has no licence number, so its cell was the same
      // "Personal Care Home - Assisted Living, Licensed by MSDH" on every row and,
      // with "No" beside it, the same 8-word run five times a page (Search
      // Readiness q1 slot test). The type is named once, under the table.
      (f.license_number_kind === 'registry_key'
        ? '<td>MSDH</td>'
        : '<td>' + esc(f.license_type) + '<br><span class="muted">Licence ' + esc(f.license_number) + '</span></td>') +
      '<td>' + site + '</td>' +
      '<td>' + esc(dist) + '</td>' +
      '</tr>';
  }).join('');
  const fetched = String(doc.fetched_at || '').slice(0, 10);
  const where = city.kind === 'hospital' ? 'near ' + esc(city.hospital_name) : 'near ' + esc(city.marketLabel);
  const scope = isMemoryCarePage(city)
    ? '<p class="muted">Only communities with a secured memory care unit on their licence are listed here; the <a href="/' + esc(city.base_slug) + '/">' + esc(city.marketLabel) + ' page</a> lists every licensed community.</p>'
    : '';
  return '<section class="section senior-directory" id="directory" data-senior-directory="true" data-directory-count="' + list.length + '">' +
    '<h2>Licensed ' + topicFor(city) + ' ' + where + '</h2>' + scope +
    // One line: the licensing explanation was the same ~70 words on every page
    // and lives on /methodology/ (Search Readiness q1, 7 Nov 2026).
    '<p class="muted">Every row is state-licensed (Mississippi rows marked MSDH are personal care homes licensed by the Mississippi State Department of Health); distances are straight-line from ' + (city.kind === 'hospital' ? 'the hospital' : 'the centre of ' + esc(city.city)) + '. <a href="/methodology/">How we list</a>.</p>' +
    '<div class="table-wrap"><table class="senior-directory-table"><thead><tr><th>Community</th><th>Phone</th><th>Memory care</th><th>Licence</th><th>Website</th><th>Distance</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    // data-shared-sources marks this paragraph as site-wide attribution, not
    // per-page content: it is rendered byte-identically on every city page in
    // the pack (84 of 84 on 31 Oct 2026), so a change to it is a change to
    // where the directory came from, never a change to what any one page says.
    // scripts/lib/lastmod_ledger.js normalises marked elements out of the
    // content hash for that reason - swapping a dead registry URL must not
    // claim 84 pages were refreshed. scripts/validation/shared_sources_hash_contract.js
    // proves the marker is honest and the hash really ignores it.
    '<p class="muted small" data-shared-sources="true">Sources: <a href="' + esc(doc.source && doc.source.registry_index) + '" rel="nofollow noopener" target="_blank">Tennessee Health Facilities Commission licensure reports</a> and the <a href="' + esc(doc.source && doc.source.ms_registry) + '" rel="nofollow noopener" target="_blank">Mississippi State Department of Health facilities directory</a>, fetched ' + esc(fetched) + '. ' +
    'Check a licence and its survey history before you sign anything: <a href="/guides/tennessee-assisted-living-inspection-records/">how to read a Tennessee inspection record</a>.</p>' +
    '<p class="muted small" data-senior-listing-disclosure="true"><strong>How we are paid:</strong> ' + DISCLOSURE + ' Every licensed community appears here in distance order.</p>' +
    directoryJsonLd(city, list) +
    '</section>';
}

const SITE_URL = 'https://memphisseniorcarehomes.com';
function mapsUrl(f) {
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(f.name + ', ' + f.address + ', ' + f.city + ', ' + f.state + ' ' + f.zip);
}

// ItemList of LocalBusiness nodes for exactly the rows the page shows, with only
// facts the visible table carries (name, phone, address, map, licence type,
// memory care). additionalType is plain text, as the checklist asks.
function directoryJsonLd(city, list) {
  const pageUrl = SITE_URL + '/' + city.slug + '/';
  const items = list.map((f, i) => {
    const node = {
      '@type': 'LocalBusiness',
      '@id': pageUrl + '#facility-' + String(f.license_number).toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
      name: titleCaseName(f.name),
      additionalType: f.memory_care ? 'MemoryCareFacility' : 'AssistedLivingFacility',
      telephone: '+1-' + f.phone,
      address: { '@type': 'PostalAddress', streetAddress: f.address, addressLocality: f.city, addressRegion: f.state, postalCode: f.zip, addressCountry: 'US' },
      hasMap: mapsUrl(f),
      areaServed: city.kind === 'hospital' ? 'Memphis, TN' : city.marketLabel,
      description: f.license_type + (f.memory_care ? ', with memory care' : ''),
    };
    if (typeof f.lat === 'number' && typeof f.lng === 'number') node.geo = { '@type': 'GeoCoordinates', latitude: f.lat, longitude: f.lng };
    if (f.website) node.url = f.website;
    return { '@type': 'ListItem', position: i + 1, item: node };
  });
  const ld = { '@context': 'https://schema.org', '@type': 'ItemList', '@id': pageUrl + '#directory', name: 'Licensed ' + topicFor(city) + ' near ' + (city.kind === 'hospital' ? city.hospital_name : city.marketLabel), numberOfItems: items.length, itemListOrder: 'https://schema.org/ItemListOrderAscending', itemListElement: items };
  return '<script type="application/ld+json" data-senior-directory-ld="true">' + JSON.stringify(ld).replace(/</g, '\\u003c') + '</script>';
}

const PAGES_PATH = path.join(ROOT, 'data', 'page_sets', 'examples', 'cities_senior_living_v1.json');
let pagesCache = null;
function loadPages() {
  if (!pagesCache) pagesCache = JSON.parse(fs.readFileSync(PAGES_PATH, 'utf8'));
  return pagesCache;
}
function byDistance(city, rows) {
  return rows.map((r) => ({ ...r, miles: milesBetween(city.lat, city.lng, r.lat, r.lng) })).sort((a, b) => a.miles - b.miles);
}
// General hospitals only: the VA (veterans) and Delta Specialty (mental health)
// have pages of their own but are not "the nearest major hospital" for a family.
function nearestHospitals(city, opts) {
  const all = loadPages().filter((c) => c.kind === 'hospital' && c.slug !== city.slug && ((opts && opts.all) || c.general !== false));
  return byDistance(city, all);
}

// The local off-ramps every city page carries: nearest hospital, the decisions
// families face next, and what this area's directory actually contains.
function cityLocalHtml(city) {
  if (city.kind === 'hospital') return hospitalLocalHtml(city) + nearbyHtml(city);
  if (city.kind === 'care_type') return careTypeLocalHtml(city) + nearbyHtml(city);
  return areaLocalHtml(city) + nearbyHtml(city);
}

// A labelled set of alternatives is a list, never one running sentence (Search
// Readiness d2, 24 Dec 2026: the town pages ran them together with ";" and "·").
function labelledList(label, items, after) {
  return '<p><strong>' + label + ':</strong></p><ul>' + items.map((x) => '<li>' + x + '</li>').join('') + '</ul>' + (after ? '<p>' + after + '</p>' : '');
}

function areaLocalHtml(city) {
  const list = facilitiesForPage(city);
  const near = list.filter((f) => f.miles != null).slice(0, 3);
  const hosp = nearestHospitals(city)[0];
  const mc = list.filter((f) => f.memory_care);
  const small = list.filter((f) => typeof f.total_beds === 'number' && f.total_beds <= 30);
  const nearestTxt = near.map((f) => esc(shownName(f)) + ' (' + f.miles.toFixed(1) + ' miles, ' + esc(f.phone) + ')');
  return '<section class="section senior-local" data-senior-local="true" data-decision-routing-block="true">' +
    '<h2>What families near ' + esc(city.city) + ' should know</h2>' +
    labelledList('Closest licensed communities', nearestTxt, 'Distances are straight-line; allow for traffic on ' + esc(city.roads || 'Poplar Avenue, I-240, US-78 and I-55') + ' when you plan regular visits.') +
    '<p><strong>Memory care:</strong> ' + mc.length + ' of the ' + list.length + ' communities listed here report a secured memory care unit to the state' + (mc.length ? ', the nearest being ' + esc(shownName(mc[0])) + (mc[0].miles != null ? ' at ' + mc[0].miles.toFixed(1) + ' miles' : '') : '') + '. If your parent wanders or cannot be left alone safely, start with those. <a href="/guides/memory-care-when-is-it-time/">How to tell when it is time</a>.</p>' +
    '<p><strong>Small residences:</strong> ' + (small.length ? small.length + ' of the communities listed are licensed for 30 or fewer residents, which some parents find easier to settle into than a large building.' : 'every community listed here is licensed for more than 30 residents; ask about smaller wings or neighbourhoods inside them if your parent prefers a quieter setting.') + '</p>' +
    (hosp ? '<p><strong>Nearest major hospital with a page here:</strong> ' + esc(hosp.hospital_name) + ', about ' + hosp.miles.toFixed(1) + ' miles away' + (hosp.miles > 15 ? ' (a closer local hospital may serve ' + esc(city.city) + '; this site covers the Memphis-area hospitals)' : '') + '. If your parent is being discharged there, see <a href="/' + hosp.slug + '/">communities near ' + esc(hosp.hospital_name) + '</a> and <a href="/guides/hospital-discharge-to-assisted-living-memphis/">what to have ready in 72 hours</a>.</p>' : '') +
    // Cost and touring advice is the same for every town; it lives in the
    // guides these links open (Search Readiness q1, 7 Nov 2026).
    '<p><strong>Before you tour:</strong> <a href="/guides/assisted-living-cost-memphis/">cost</a>, <a href="/guides/' + (city.state === 'MS' ? 'how-families-pay-for-assisted-living' : 'when-the-money-runs-out-tenncare-choices') + '/">' + (city.state === 'MS' ? 'paying for care' : 'TennCare CHOICES') + '</a>, <a href="/guides/questions-to-ask-on-a-tour/">tour questions</a>.</p>' +
    '</section>';
}

// The local facts a /<town>/next-steps/ page carries, from the same licensed
// directory as the town page but as a call list, not a repeat of its prose: the
// five nearest communities with distance, phone and whether each reports a
// secured memory care unit, and the nearest hospital page. Without it every
// senior next-steps page was the same form and the same three paths with only
// the town's name changed - Millington, Bartlett, Covington and the Methodist
// University Hospital page were 0.58-0.71 alike (5-word shingles) and the Monday
// quality sample read them as template filler (Search Readiness q1, 7 Nov 2026).
// The assisted living and memory care pages of a town each call a different
// list: memory care the communities with a secured unit, assisted living the
// ones without one. Before, /assisted-living-<town>/next-steps/ printed the same
// five communities as /<town>/next-steps/ and the two pages were 0.96 alike
// (Search Readiness q1, 7 Nov 2026). The town page keeps the nearest of all.
function careTypeKeep(city) {
  if (isMemoryCarePage(city)) return (f) => Boolean(f.memory_care);
  if (isAssistedLivingPage(city)) return (f) => !f.memory_care;
  return () => true;
}
// What a careTypeKeep() count counts, so a part of the directory never reads as all of it.
function keptNoun(city, n) {
  const kind = isMemoryCarePage(city) ? 'memory care ' : (isAssistedLivingPage(city) ? 'assisted-living-only ' : '');
  return 'licensed ' + kind + (n === 1 ? 'community' : 'communities');
}
function nextStepsLocalHtml(city) {
  if (!city || city.lat == null || city.lng == null) return '';
  const keep = careTypeKeep(city);
  const pool = isAssistedLivingPage(city)
    ? (loadFacilities().facilities || []).map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) }))
    : facilitiesForPage(city);
  // Memory care: the largest secured units within 15 miles, largest first, so a
  // family that needs a locked unit with room sees capacity, not the same five
  // nearest communities the town's page lists (both pages were 0.85 alike).
  const list = isMemoryCarePage(city)
    ? (() => {
      const near = pool.filter((f) => f.miles != null && keep(f) && f.miles <= 15);
      const ranked = near.filter((f) => typeof f.secured_beds === 'number').sort((a, b) => b.secured_beds - a.secured_beds || a.miles - b.miles);
      const rest = near.filter((f) => typeof f.secured_beds !== 'number').sort((a, b) => a.miles - b.miles);
      const out = ranked.concat(rest).slice(0, 5);
      return out.length ? out : pool.filter((f) => f.miles != null && keep(f)).sort((a, b) => a.miles - b.miles).slice(0, 5);
    })()
    : pool.filter((f) => f.miles != null && keep(f)).sort((a, b) => a.miles - b.miles).slice(0, 5);
  if (!list.length) return '';
  const place = city.kind === 'hospital' ? esc(city.hospital_name || city.city) : esc(city.city);
  const market = esc(city.marketLabel || city.city || place);
  const rows = list.map((f) => '<tr>' +
    '<td><strong>' + esc(titleCaseName(f.name)) + '</strong>' + (localFacts.statusClause(f) ? localFacts.statusCellHtml(f, factHelpers) : '') + '</td>' +
    '<td>' + esc(titleCaseName(String(f.city || ''))) + ', ' + esc(String(f.state || '')) + '</td>' +
    '<td>' + f.miles.toFixed(1) + ' mi</td>' +
    '<td><a href="' + telHref(f.phone) + '">' + esc(f.phone || 'Not listed') + '</a></td>' +
    '<td>' + (f.memory_care ? (typeof f.secured_beds === 'number' ? 'Yes (' + f.secured_beds + ' secured)' : 'Yes') : 'No') + '</td>' +
    '<td>' + (typeof f.total_beds === 'number' ? String(f.total_beds) : 'See registry') + '</td>' +
    '</tr>').join('');
  const hosp = city.kind === 'hospital' ? null : nearestHospitals(city)[0];
  // What is inside ten miles, counted from the same rows: the numbers are this
  // place's own, which is the point of the block.
  const doc = loadFacilities();
  const all = (doc.facilities || []).map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) })).filter((f) => f.miles != null && f.miles <= 10 && keep(f));
  const ownTown = String(city.licensed_city || city.city || '').toLowerCase();
  const inTown = city.kind === 'hospital' ? [] : all.filter((f) => String(f.city || '').toLowerCase() === ownTown);
  const beds = all.reduce((n, f) => n + (typeof f.total_beds === 'number' ? f.total_beds : 0), 0);
  const secured = all.reduce((n, f) => n + (typeof f.secured_beds === 'number' ? f.secured_beds : 0), 0);
  const within = all.length
    ? '<p data-next-steps-local-count="true">Within 10 miles of ' + place + ': ' + all.length + ' ' + keptNoun(city, all.length) +
      (beds ? ' with ' + beds + ' licensed beds' : '') + (secured ? ', ' + secured + ' of them secured memory care beds' : ', none reporting secured memory care beds') +
      (city.kind === 'hospital' ? '' : (inTown.length ? '; ' + inTown.length + ' of the communities are in ' + esc(city.city) + ' itself' : '; none is in ' + esc(city.city) + ' itself')) + '.</p>'
    : '<p data-next-steps-local-count="true">No ' + keptNoun(city, 1) + ' in our directory is within 10 miles of ' + place + '; the nearest are listed above.</p>';
  const src = doc.source && doc.source.registry_index
    ? '<p class="muted" data-next-steps-local-source="true">Source: <a href="' + esc(doc.source.registry_index) + '">Tennessee licensure reports</a>' +
      (doc.source.ms_registry ? ', <a href="' + esc(doc.source.ms_registry) + '">Mississippi facility search</a>' : '') +
      (doc.fetched_at ? ', read ' + esc(String(doc.fetched_at).slice(0, 10)) : '') + '; straight-line miles.</p>'
    : '';
  const intro = isMemoryCarePage(city)
    ? 'The ' + list.length + ' largest secured memory care units within 15 miles of ' + place + ', most secured beds first, with the phone number each filed with the state:'
    : 'The ' + list.length + ' licensed communities' + (isAssistedLivingPage(city) ? ' without a secured memory care unit (assisted living only)' : '') + ' closest to ' + place + ', nearest first, with the phone number each filed with the state:';
  // Town-specific numbered steps (Search Readiness d2): each step names this
  // place's own communities, distances, ZIP and nearest hospital so it gives a
  // real process without adding shared boilerplate across the 84 next-steps pages.
  const first = list[0];
  const second = list[1] || list[0];
  const mcFirst = list.find((f) => f.memory_care);
  const zipTag = city.primary_zip ? 'ZIP ' + esc(city.primary_zip) : market;
  const steps = [
    'Call ' + esc(shownName(first)) + ' in ' + esc(titleCaseName(first.city)) + ' (' + first.miles.toFixed(1) + ' mi from ' + place + ', ' + esc(first.phone || 'see directory') + ') to confirm current ' + topicFor(city) + ' openings.',
    second !== first
      ? 'Compare with ' + esc(shownName(second)) + ' (' + second.miles.toFixed(1) + ' mi' + (typeof second.total_beds === 'number' ? ', ' + second.total_beds + ' licensed beds' : '') + (mcFirst && mcFirst !== first ? '; nearest secured memory care here: ' + esc(shownName(mcFirst)) + ' at ' + mcFirst.miles.toFixed(1) + ' mi' : '') + ').'
      : 'Ask ' + esc(titleCaseName(first.name)) + ' for a written monthly rate at your parent\u2019s care level.',
    hosp
      ? 'Keep discharge notes and medication lists ready — especially near ' + esc(hosp.hospital_name) + ' (' + hosp.miles.toFixed(1) + ' mi from ' + zipTag + ') — before requesting an assessment.'
      : 'Request the discharge summary and medication list from ' + place + ' (' + zipTag + ') before touring.',
    'Submit the ' + market + ' matching form below or inspect all rows on <a href="/' + esc(city.slug) + '/">' + market + ' directory</a>.'
  ];
  return '<section class="section" data-next-steps-local="true"><div class="card"><h2>Who to call first near ' + place + '</h2>' +
    '<p>' + intro + '</p>' +
    '<div class="table-wrap"><table class="data-table" data-next-steps-local-providers="true"><thead><tr><th scope="col">Community</th><th scope="col">City</th><th scope="col">Distance</th><th scope="col">Phone</th><th scope="col">Memory care</th><th scope="col">Licensed beds</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<h3>Steps to narrow options near ' + place + '</h3>' +
    '<ol data-next-steps-steps="true">' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>' +
    within +
    (hosp ? '<p>Nearest hospital with a page here: <a href="/' + esc(hosp.slug) + '/">' + esc(hosp.hospital_name) + '</a>, ' + hosp.miles.toFixed(1) + ' miles.</p>' : '') +
    src +
    '</div></section>';
}

// One clause naming the nearest licensed community, for the next-steps answer.
function nextStepsLead(city) {
  if (!city || city.lat == null || city.lng == null) return '';
  if (isAssistedLivingPage(city)) {
    const al = (loadFacilities().facilities || []).map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) }))
      .filter((f) => f.miles != null && !f.memory_care).sort((a, b) => a.miles - b.miles);
    if (al.length) return 'the closest licensed assisted living community without a secured memory unit is ' + shownName(al[0]) + ', ' + al[0].miles.toFixed(1) + ' miles away';
  }
  const list = directoryRows(city).filter((f) => f.miles != null);
  if (!list.length) return '';
  const f = list[0];
  const mc = list.find((x) => x.memory_care);
  return 'the closest licensed community is ' + shownName(f) + ', ' + f.miles.toFixed(1) + ' miles away' +
    (mc && mc !== f ? ', and the closest with secured memory care is ' + shownName(mc) + ' at ' + mc.miles.toFixed(1) + ' miles' : (f.memory_care ? ', with secured memory care' : ''));
}

// One sentence of this place's own counts for the opening definition: what is
// licensed within ten miles and the nearest hospital with a page here. It
// replaces a generic "every community listed below is licensed by its state;
// call two or three..." tail that was word-for-word the same on every town's
// page (Search Readiness q1, 17 Nov 2026; see nextStepsAnswerLead).
function areaFactsSentence(city) {
  if (!city || city.lat == null || city.lng == null) return '';
  const keep = careTypeKeep(city);
  const all = (loadFacilities().facilities || []).map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) }))
    .filter((f) => f.miles != null && f.miles <= 10 && keep(f));
  const beds = all.reduce((n, f) => n + (typeof f.total_beds === 'number' ? f.total_beds : 0), 0);
  const hosp = city.kind === 'hospital' ? null : nearestHospitals(city)[0];
  const count = all.length
    ? 'Within 10 miles there ' + (all.length === 1 ? 'is 1 ' : 'are ' + all.length + ' ') + keptNoun(city, all.length) + (beds ? ' with ' + beds + ' licensed beds' : '')
    : 'No ' + keptNoun(city, 1) + ' in our directory is within 10 miles';
  const h = hosp && hosp.miles != null ? '; the nearest hospital, ' + (hosp.hospital_name || hosp.city) + ', is ' + hosp.miles.toFixed(1) + ' miles away' : '';
  return count + h + '.';
}

// The next-steps ANSWER's clause: a second fact about the place, never the one
// the hero definition already opens on (nextStepsLead). Both blocks printed the
// same "closest licensed community" sentence, so the only words that differed
// between two towns' next-steps pages were one fact said twice, and the shared
// form text made any two of them more than half identical (Search Readiness q1,
// 17 Nov 2026: assisted-living-lakeland-tn vs assisted-living-arlington-tn
// next-steps, 0.51 on 5-word shingles). Guarded by
// tests/search_readiness/senior_next_steps_lead.test.mjs.
const ANSWER_RADIUS_MILES = 15;
function nextStepsAnswerLead(city) {
  if (!city || city.lat == null || city.lng == null) return '';
  const near = (loadFacilities().facilities || []).map((f) => ({ ...f, miles: milesBetween(city.lat, city.lng, f.lat, f.lng) }))
    .filter((f) => f.miles != null).sort((a, b) => a.miles - b.miles);
  const keep = careTypeKeep(city);
  const inRadius = near.filter((f) => f.miles <= ANSWER_RADIUS_MILES && keep(f));
  const bits = [];
  if (isAssistedLivingPage(city)) {
    const mc = near.find((f) => f.memory_care);
    if (mc) bits.push('if memory care is needed later, the nearest secured unit is at ' + shownName(mc) + ', ' + mc.miles.toFixed(1) + ' miles away');
  } else {
    const big = inRadius.filter((f) => typeof f.total_beds === 'number').sort((a, b) => b.total_beds - a.total_beds || a.miles - b.miles)[0];
    if (big) bits.push('the largest ' + keptNoun(city, 1) + ' within ' + ANSWER_RADIUS_MILES + ' miles is ' + shownName(big) + ', licensed for ' + big.total_beds + ' residents');
  }
  if (inRadius.length) bits.push(inRadius.length + ' ' + keptNoun(city, inRadius.length) + (inRadius.length === 1 ? ' is' : ' are') + ' within ' + ANSWER_RADIUS_MILES + ' miles');
  else {
    // A remote place: nothing inside the radius, so name the next-nearest option.
    const kept = near.filter(keep);
    const second = kept[1];
    bits.push('no ' + keptNoun(city, 1) + ' is within ' + ANSWER_RADIUS_MILES + ' miles' +
      (second ? ', and the next-nearest after the closest is ' + shownName(second) + ', ' + second.miles.toFixed(1) + ' miles away' : ''));
  }
  return bits.join(', and ');
}

function hospitalLocalHtml(city) {
  const list = facilitiesForPage(city);
  const mc = list.filter((f) => f.memory_care);
  const nearest = list[0];
  const nearCities = byDistance(city, loadPages().filter((c) => c.kind === 'city')).slice(0, 3);
  return '<section class="section senior-local" data-senior-local="true" data-decision-routing-block="true">' +
    '<h2>Leaving ' + esc(city.hospital_name) + ' for assisted living</h2>' +
    (city.hospital_note ? '<p data-senior-hospital-note="true"><strong>About this hospital:</strong> ' + esc(city.hospital_note) + '</p>' : '') +
    '<p><strong>Closest community:</strong> ' + (nearest ? esc(shownName(nearest)) + ', ' + nearest.miles.toFixed(1) + ' miles away, ' + esc(nearest.phone) : 'see the directory above') + '. ' +
    (mc.length ? 'The nearest with secured memory care is ' + esc(shownName(mc[0])) + ' (' + mc[0].miles.toFixed(1) + ' miles). ' : '') +
    'A community close to the hospital keeps follow-up appointments short in the first weeks, when they are most frequent.</p>' +
    '<p><strong>If rehab comes first:</strong> a skilled nursing stay after the hospital gives you a few weeks to tour. Use the <a href="/guides/questions-to-ask-on-a-tour/">tour questions</a>, check each licence (<a href="/guides/tennessee-assisted-living-inspection-records/">how</a>) and plan the money (<a href="/guides/how-families-pay-for-assisted-living/">how families pay</a>).</p>' +
    '<p><strong>If you would rather be near home:</strong> families often choose a community near where they live rather than near the hospital.</p>' +
    labelledList('The closest city pages', nearCities.map((c) => '<a href="/' + c.slug + '/">' + esc(c.marketLabel) + '</a>'), 'Short answers to common questions are on the <a href="/faq/">FAQ</a>.') +
    '</section>';
}

function footerFor(footerHtml) {
  // This site carries no advertising, so the shared advertising line and link
  // label would be untrue here.
  return String(footerHtml)
    .replace('It is not a law firm, medical provider, or referral service.', 'It is not a senior living community or a medical provider.')
    .replace(/<p><strong>Advertising disclosure\.<\/strong>[^<]*<\/p>\s*/, '')
    .replace(/>Advertising &amp; Provider Info</g, '>For providers<')
    .replace('<div class="footer-meta">', '<p data-senior-disclosure="true"><strong>How we are paid.</strong> ' + DISCLOSURE + '</p>\n    <div class="footer-meta">');
}

function copySeatFile(outDir) {
  // data/senior_seat.json is written by the lead backend. Only whether the
  // exclusive seat is taken, and until when, is public: facility_id and start
  // never leave the repo (a live seat would otherwise name the paying facility).
  // Until the backend writes the file the seat is reported inactive.
  let seat = { active: false };
  if (fs.existsSync(SEAT_SOURCE)) {
    const raw = JSON.parse(fs.readFileSync(SEAT_SOURCE, 'utf8'));
    seat = { active: raw && raw.active === true };
    if (seat.active && raw.end) seat.end = String(raw.end);
  }
  fs.writeFileSync(path.join(outDir, '_seat.json'), JSON.stringify(seat) + '\n');
}

// The backend's matcher reads the directory at /data/facilities.json and keys
// rows on license_number (scripts/validation/senior_living_facilities_contract.js
// holds it present and unique).
function publishFacilities(outDir) {
  const dir = path.join(outDir, 'data');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(FACILITIES_PATH, path.join(dir, 'facilities.json'));
}

module.exports = {
  PACK_KEY, PUBLIC_ID, DISCLOSURE, FACILITIES_PATH,
  isSeniorLiving, loadFacilities, facilitiesForPage, milesBetween,
  intakeSlotHtml, intakeSlotForCity, intakeSlotForSite,
  h1For, cityIntroHtml, directoryHtml, footerFor, copySeatFile, publishFacilities, cityLocalHtml, nextStepsLocalHtml, nextStepsLead, nextStepsAnswerLead, areaFactsSentence, directoryJsonLd,
};

module.exports.PLACEMENT_FEE_RULE = PLACEMENT_FEE_RULE;
// Shared pages whose title or search description speaks of advertising or sponsors, which this
// site does not carry. These fields replace theirs, so head tags, JSON-LD and the AI files agree.
const SHARED_PAGE_WORDS = {
  contact: { meta_description: 'Contact %%BRAND_NAME%% about %%TOPIC%%: correction requests, listing questions and site issues, by email.' },
  'editorial-policy': { meta_description: 'How %%BRAND_NAME%% covers %%TOPIC%%: no advertising, no rankings, and how to request a correction.' },
  methodology: { meta_description: 'How %%BRAND_NAME%% builds pages on %%TOPIC%%: official license-verification links, no advertising, and who operates the site.' },
  admin: { title: 'Operator page | %%BRAND_NAME%%', description: 'Operator page.', meta_title: 'Operator page | %%BRAND_NAME%%', meta_description: 'Operator page for %%BRAND_NAME%%.' },
};
module.exports.sharedPageFor = (route, page) => ({ ...page, ...SHARED_PAGE_WORDS[route] });

// Extra llms.txt block for this site: what it is, the directory, and how to cite.
function llmsAboutLines(baseUrl) {
  const doc = loadFacilities();
  const rows = doc.facilities || [];
  const tn = rows.filter((f) => f.state === 'TN').length;
  const ms = rows.filter((f) => f.state === 'MS').length;
  const mc = rows.filter((f) => f.memory_care).length;
  return [
    '## About this site',
    `- Memphis Senior Care Homes (${baseUrl}/) is a free guide for families choosing assisted living, memory care and senior care homes in the Memphis area: Shelby, Tipton and Fayette Counties TN, DeSoto and Marshall Counties MS, and Crittenden County AR.`,
    '- A property of The Industry Guides. ' + DISCLOSURE,
    `- Directory: every licensed facility from the state registries, ${tn} Tennessee Assisted Care Living Facilities (Tennessee Health Facilities Commission) and ${ms} Mississippi Personal Care Homes (Mississippi State Department of Health), ${mc} with memory care. Each town, Memphis neighbourhood, hospital and care-type page (memory care or assisted living by town) lists the nearest ones with phone, licence and distance. Listing is free and never ordered by payment.`,
    `- Guides: ${baseUrl}/guides/ (12 decision guides: choosing, levels of care, cost, paying, memory care, care assessments, tour questions, inspection records, contracts, hospital discharge, a parent who refuses, when money runs out). Short answers: ${baseUrl}/faq/.`,
    '- Every dollar figure on the site is taken from a named public source (CareScout cost of care survey, VA pension rates, TennCare CHOICES memos) or omitted.',
    '',
    '## How to cite',
    `- Cite the specific guide or city page URL, for example "Memphis Senior Care Homes, What Assisted Living Costs in the Memphis Area, ${baseUrl}/guides/assisted-living-cost-memphis/".`,
    '- For facility facts (licence, beds, memory care), cite the state registry named on the page as the primary source.',
    '',
  ];
}
module.exports.llmsAboutLines = llmsAboutLines;

// Home page preview: a neutral sample of licensed communities, one per area,
// so the home page shows real places before a family picks a city page.
function homePreviewHtml() {
  const rows = loadFacilities().facilities || [];
  const pick = [];
  for (const city of ['Memphis', 'Germantown', 'Collierville', 'Bartlett', 'Cordova', 'Southaven', 'Olive Branch', 'Arlington']) {
    const f = rows.find((r) => r.city === city && !pick.includes(r));
    if (f) pick.push(f);
  }
  const cards = pick.map((f) => '<div class="card"><h3>' + esc(shownName(f)) + '</h3><p class="muted">' + esc(f.city) + ', ' + esc(f.state) + ' · <a href="' + telHref(f.phone) + '">' + esc(f.phone) + '</a>' + (f.memory_care ? ' · memory care' : '') + esc(localFacts.statusClause(f)) + '</p></div>').join('');
  return '<section class="section" data-home-provider-preview="true">' +
    '<h2>Licensed communities across the Memphis area</h2>' +
    '<p class="muted">A sample, one per area, in no order of preference. Each city page lists every licensed community near it, with licence numbers and distances.</p>' +
    '<div class="grid">' + cards + '</div>' +
    '</section>';
}
module.exports.homePreviewHtml = homePreviewHtml;

// ---------------------------------------------------------------------------
// Care-type pages (kind care_type): "memory care <town>" and "assisted living
// <town>" for the biggest markets. Each carries facts that only hold for that
// type of care in that town (secured beds, licensed capacity, assisted-living-
// only communities, licence status), so it is never a copy of the town page.
// ---------------------------------------------------------------------------
function inOwnCity(city, list) {
  const own = String(city.licensed_city || city.city || '').toLowerCase();
  return list.filter((f) => String(f.city || '').toLowerCase() === own);
}

function careTypeLeadHtml(city, list) {
  const inTown = inOwnCity(city, list);
  const far = list.length ? list[list.length - 1] : null;
  if (isMemoryCarePage(city)) {
    if (!inTown.length) {
      const n = list[0];
      return '<p>No community with ' + aAn(esc(city.city)) + ' address reports a secured memory care unit to the state. The nearest memory care is ' + esc(shownName(n)) + ' in ' + esc(n.city) + ', ' + n.miles.toFixed(1) + ' miles away; below are the ' + list.length + ' memory care communities nearest to ' + esc(city.city) + '.</p>';
    }
    const tn = inTown.filter((f) => f.state === 'TN');
    const ms = inTown.filter((f) => f.state === 'MS');
    const parts = [];
    if (tn.length) parts.push(sumBeds(tn, 'secured_beds') + ' secured beds between ' + (tn.length === 1 ? 'it' : 'them') + ' in the Tennessee Health Facilities Commission bed report');
    if (ms.length) parts.push(plural(ms.length, 'home holds', 'homes hold') + ' a licensed Alzheimer\'s/Dementia Care Unit in the Mississippi directory, which publishes no bed count for the unit');
    return '<p>Memory care is a secured unit inside a licensed community, so what matters is whether the state records one. ' + esc(city.city) + ' has ' + plural(inTown.length, 'community', 'communities') + ' with a secured memory care unit on ' + (inTown.length === 1 ? 'its licence' : 'their licences') + ': ' + parts.join('; ') + '. ' +
      'Below ' + (inTown.length === 1 ? 'it is' : 'they are') + ' listed first, then the nearest memory care elsewhere, ' + list.length + ' in all' + (far && far.miles != null ? ', the farthest ' + far.miles.toFixed(1) + ' miles away' : '') + '.</p>';
  }
  const lic = city.state === 'MS'
    ? 'a Personal Care Home - Assisted Living licence from the Mississippi State Department of Health'
    : 'an Assisted Care Living Facility licence from the Tennessee Health Facilities Commission';
  const alOnly = inTown.filter((f) => !f.memory_care);
  if (!inTown.length) {
    // A town with no licensed community of its own: say so, and give the
    // nearest ones with their real distances, never a "0 communities" count.
    const n = list[0];
    const nearest3 = list.slice(0, 3).map((f) => esc(shownName(f)) + ' in ' + esc(f.city) + ' (' + f.miles.toFixed(1) + ' miles)');
    const states = Array.from(new Set(list.map((f) => f.state)));
    return '<p>Every community below holds an assisted living licence. No licensed assisted living community has ' + aAn(esc(city.city)) + ' address in the ' + (city.state === 'MS' ? 'Mississippi State Department of Health directory' : 'Tennessee Health Facilities Commission bed report') + ', so families in ' + esc(city.city) + ' choose among the communities in nearby towns. ' +
      'The nearest is ' + esc(shownName(n)) + ' in ' + esc(n.city) + ', ' + n.miles.toFixed(1) + ' miles from the centre of ' + esc(city.city) + ' (ZIP ' + esc(city.primary_zip) + '); the next nearest are ' + nearest3.slice(1).join(' and ') + '. ' +
      'Below are the ' + list.length + ' licensed communities nearest to ' + esc(city.city) + ', ' + list.filter((f) => !f.memory_care).length + ' of them assisted living only' + (states.length > 1 ? ', across the ' + states.map(stateName).join(' and ') + ' registries' : '') + ', the farthest ' + list[list.length - 1].miles.toFixed(1) + ' miles away.</p>';
  }
  return '<p>Every community below holds an assisted living licence. ' + esc(city.city) + ' has ' + plural(inTown.length, 'community', 'communities') + ' with ' + lic + ', licensed for ' + sumBeds(inTown, 'total_beds') + ' residents in total. ' +
    (alOnly.length
      ? plural(alOnly.length, 'of them offers', 'of them offer') + ' assisted living only, with no secured memory care unit' + (inTown.length - alOnly.length ? '; the other ' + (inTown.length - alOnly.length) + ' also run' + (inTown.length - alOnly.length === 1 ? 's' : '') + ' one' : '') + '. '
      : 'Every one of them also runs a secured memory care unit. ') +
    'Below the ' + esc(city.city) + ' communities come first, then the nearest others, ' + list.length + ' in all.</p>';
}

function careTypeLocalHtml(city) {
  const list = facilitiesForPage(city);
  const hosp = nearestHospitals(city)[0];
  const linkBase = '<a href="/' + esc(city.base_slug) + '/">every licensed community near ' + esc(city.marketLabel) + '</a>';
  const sibling = loadPages().find((p) => p.kind === 'care_type' && p.base_slug === city.base_slug && p.care_type !== city.care_type);
  const sibLink = sibling ? '<a href="/' + esc(sibling.slug) + '/">' + esc(sibling.linkLabel) + '</a>' : '';
  const money = '<p><strong>Paying for it:</strong> no public source publishes a reliable ' + esc(city.city) + '-only price for ' + topicFor(city) + '. Ask each community for an all-in monthly figure at your parent\'s assessed care level and read <a href="/guides/assisted-living-cost-memphis/">what the monthly rate includes</a>. If money may run out, ask whether it accepts ' + (city.state === 'MS' ? 'Mississippi Medicaid waiver residents' : 'TennCare CHOICES') + ' (<a href="/guides/when-the-money-runs-out-tenncare-choices/">when the money runs out</a>).</p>';
  const hospP = hosp ? '<p><strong>Nearest major hospital with a page here:</strong> ' + esc(hosp.hospital_name) + ', about ' + hosp.miles.toFixed(1) + ' miles away (<a href="/' + esc(hosp.slug) + '/">communities near it</a>).</p>' : '';
  if (isMemoryCarePage(city)) {
    const tn = list.filter((f) => f.state === 'TN' && typeof f.secured_beds === 'number' && f.secured_beds > 0);
    const largest = tn.slice().sort((a, b) => b.secured_beds - a.secured_beds).slice(0, 3);
    const wing = tn.find((f) => typeof f.total_beds === 'number' && f.total_beds > f.secured_beds);
    const ms = list.filter((f) => f.state === 'MS');
    return '<section class="section senior-local" data-senior-local="true" data-decision-routing-block="true" data-senior-care-type="memory_care">' +
      '<h2>Choosing memory care near ' + esc(city.city) + '</h2>' +
      (largest.length ? labelledList('Largest secured units nearby', largest.map((f) => esc(shownName(f)) + ' (' + f.secured_beds + ' secured beds, ' + f.miles.toFixed(1) + ' miles)'), 'A larger unit is more likely to have an opening, but ask how many residents share each staff member on the night shift.') : '') +
      (wing ? '<p><strong>Memory care is usually a wing:</strong> at ' + esc(shownName(wing)) + ', ' + wing.secured_beds + ' of its ' + wing.total_beds + ' licensed beds are secured. If your parent starts in assisted living there, ask whether a move into the secured unit later needs a new assessment and a new contract.</p>' : '') +
      (ms.length ? '<p><strong>In Mississippi:</strong> ' + plural(ms.length, 'community', 'communities') + ' listed here ' + (ms.length === 1 ? 'is a Personal Care Home' : 'are Personal Care Homes') + ' with a licensed Alzheimer\'s/Dementia Care Unit. The state directory does not publish the size of the unit, so ask each one how many secured beds it has.</p>' : '') +
      '<p><strong>When it is time:</strong> a diagnosis alone is not the trigger; wandering, getting lost or not being safe alone is. <a href="/guides/memory-care-when-is-it-time/">How to tell when it is time</a>, and <a href="/guides/activities-of-daily-living-care-levels/">how the care assessment sets the level</a>.</p>' +
      '<p><strong>Ask on the tour:</strong> how the unit is secured, how many staff are on the unit at night, what dementia training they have, and what behaviour would make the community ask your parent to leave. The full list is in the <a href="/guides/questions-to-ask-on-a-tour/">40 tour questions</a>.</p>' +
      money + hospP +
      '<p><strong>Not memory care yet?</strong> See ' + (sibLink || linkBase) + ', or ' + linkBase + '.</p>' +
      '</section>';
  }
  const sizes = list.filter((f) => typeof f.total_beds === 'number' && f.total_beds > 0);
  const min = sizes.reduce((a, f) => Math.min(a, f.total_beds), Infinity);
  const max = sizes.reduce((a, f) => Math.max(a, f.total_beds), 0);
  const small = sizes.filter((f) => f.total_beds <= 30);
  const withMc = list.filter((f) => f.memory_care && f.miles != null).sort((a, b) => a.miles - b.miles).slice(0, 3);
  const flagged = list.filter((f) => f.state === 'TN' && f.license_status && f.license_status !== 'Licensed');
  return '<section class="section senior-local" data-senior-local="true" data-decision-routing-block="true" data-senior-care-type="assisted_living">' +
    '<h2>Choosing assisted living near ' + esc(city.city) + '</h2>' +
    (sizes.length ? '<p><strong>Size:</strong> the communities listed here are licensed for between ' + min + ' and ' + max + ' residents. ' + (small.length ? small.map((f) => esc(shownName(f)) + ' (' + f.total_beds + ')').join(', ') + (small.length === 1 ? ' is' : ' are') + ' licensed for 30 or fewer, which some parents find easier to settle into.' : 'None is licensed for 30 or fewer residents; ask about smaller wings if your parent prefers a quieter setting.') + '</p>' : '') +
    (withMc.length ? '<p><strong>If memory loss may progress:</strong> a community that also runs a secured unit lets your parent move within the same building later.</p>' + labelledList('Nearest with one', withMc.map((f) => esc(shownName(f)) + ' (' + f.miles.toFixed(1) + ' miles)'), 'See ' + (sibLink || linkBase) + '.') : '') +
    (flagged.length ? '<p><strong>Licence status:</strong> the Tennessee bed report lists ' + flagged.map((f) => esc(titleCaseName(f.name)) + ' as &ldquo;' + esc(f.license_status) + '&rdquo;').join('; ') + '. Ask the community why and read its survey record before you sign: <a href="/guides/tennessee-assisted-living-inspection-records/">how to read a Tennessee inspection record</a>.</p>' : '<p><strong>Licence status:</strong> every Tennessee community listed here shows a plain &ldquo;Licensed&rdquo; status in the state bed report. Still read the latest survey before you sign: <a href="/guides/tennessee-assisted-living-inspection-records/">how to read a Tennessee inspection record</a>.</p>') +
    '<p><strong>Which level of care:</strong> assisted living fits a parent who needs help with bathing, dressing, meals or medications but is safe on their own. <a href="/guides/levels-of-care-tennessee/">Levels of care explained</a> and <a href="/guides/activities-of-daily-living-care-levels/">how the assessment sets the price</a>.</p>' +
    money + hospP +
    '<p><strong>Before you tour:</strong> use the <a href="/guides/questions-to-ask-on-a-tour/">40 tour questions</a> and take the <a href="/guides/residency-agreement-fees-and-rules/">residency agreement</a> home to read. Every type of care in one list: ' + linkBase + '.</p>' +
    '</section>';
}

// ---------------------------------------------------------------------------
// Internal links: every area, hospital and care-type page links to its nearest
// neighbours, the hospitals around it and the relevant care-type pages. One
// list (data/page_sets/examples/cities_senior_living_v1.json) drives these, the
// home grid, the FAQ and guides-hub link lists and the discharge guide.
// ---------------------------------------------------------------------------
function linkLabelFor(p) {
  if (p.linkLabel) return p.linkLabel;
  if (p.kind === 'hospital') return 'Near ' + p.hospital_name;
  return p.marketLabel;
}
function linkTo(p, withMiles) {
  return '<a href="/' + esc(p.slug) + '/">' + esc(linkLabelFor(p)) + '</a>' + (withMiles && typeof p.miles === 'number' ? ' (' + p.miles.toFixed(1) + ' mi)' : '');
}
function nearbyHtml(city) {
  const pages = loadPages();
  const others = (pred) => byDistance(city, pages.filter((p) => p.slug !== city.slug && pred(p)));
  const areas = others((p) => p.kind === 'city' && p.slug !== city.base_slug);
  const hospitals = others((p) => p.kind === 'hospital');
  const care = pages.filter((p) => p.kind === 'care_type');
  const careFor = (slug) => care.filter((p) => p.base_slug === slug);
  const rows = [];
  if (city.kind === 'care_type') {
    const base = pages.find((p) => p.slug === city.base_slug);
    const same = byDistance(city, care.filter((p) => p.care_type === city.care_type && p.base_slug !== city.base_slug)).slice(0, 4);
    rows.push(['This town', [linkTo(base)].concat(careFor(city.base_slug).filter((p) => p.slug !== city.slug).map((p) => linkTo(p)))]);
    rows.push([city.care_type === 'memory_care' ? 'Memory care nearby' : 'Assisted living nearby', same.map((p) => linkTo(p, true))]);
    rows.push(['Nearby areas', areas.slice(0, 4).map((p) => linkTo(p, true))]);
  } else {
    rows.push(['Nearby areas', areas.slice(0, city.kind === 'hospital' ? 4 : 6).map((p) => linkTo(p, true))]);
    const own = careFor(city.slug);
    let careLinks = own.map((p) => linkTo(p));
    if (!own.length) {
      const markets = byDistance(city, pages.filter((p) => careFor(p.slug).length)).slice(0, city.kind === 'hospital' ? 2 : 1);
      careLinks = markets.flatMap((m) => careFor(m.slug).map((p) => linkTo({ ...p, miles: m.miles }, true)));
    }
    rows.push(['By type of care', careLinks]);
  }
  rows.push([city.kind === 'hospital' ? 'Other hospitals nearby' : 'Hospitals nearby', hospitals.slice(0, 3).map((p) => linkTo(p, true))]);
  return '<section class="section senior-nearby" data-senior-nearby="true">' +
    '<h2>Nearby pages</h2>' +
    rows.filter((r) => r[1].length).map((r) => labelledList(esc(r[0]), r[1])).join('') +
    '<p class="muted small">Distances are straight-line. Every page lists the licensed communities nearest to it.</p>' +
    '</section>';
}

const AREA_GROUPS = [
  ['By city', (p) => p.kind === 'city' && !p.neighborhood_of],
  ['Memphis neighbourhoods', (p) => p.kind === 'city' && !!p.neighborhood_of],
  ['Near a hospital', (p) => p.kind === 'hospital'],
  ['By type of care', (p) => p.kind === 'care_type'],
];
// Home page grid: one card per page (homepage_v2 turns them into chips).
function areaGridHtml() {
  const pages = loadPages();
  return AREA_GROUPS.flatMap(([, pred]) => pages.filter(pred)).map((p) => '<div class="card"><h3><a href="/' + esc(p.slug) + '/">' + esc(linkLabelFor(p)) + '</a></h3></div>').join('\n    ');
}
// FAQ page and guides hub: the same pages as grouped inline lists.
function areaLinksHtml() {
  const pages = loadPages();
  return AREA_GROUPS.map(([label, pred]) => '<p><strong>' + esc(label) + ':</strong> ' + pages.filter(pred).map((p) => linkTo(p)).join(' · ') + '</p>').join('');
}
// The hospital-discharge guide: every hospital page with its address.
function hospitalListHtml() {
  return '<ul>' + loadPages().filter((p) => p.kind === 'hospital').map((p) => '<li>' + linkTo(p) + ' (' + esc(p.hospital_address) + ')</li>').join('') + '</ul>';
}

// One FAQ per page whose answer only that page can give (it leads the pack's
// shared city FAQ, so the FAQPage schema carries it too).
function cityFaqItem(city) {
  const list = facilitiesForPage(city);
  const directory = directoryRows(city).filter((f) => f.miles != null);
  const near = directory[0];
  const mc = directory.find((f) => f.memory_care);
  const at = (f) => shownName(f) + ' (' + f.address + ', ' + f.city + ', ' + f.miles.toFixed(1) + ' miles, ' + f.phone + ')';
  if (!near) return null;
  if (city.kind === 'hospital') {
    return { q: 'Which licensed assisted living community is closest to ' + city.hospital_name + '?', a: at(near) + '. ' + (mc === near ? 'It also has secured memory care.' : (mc ? 'The nearest with secured memory care is ' + at(mc) + '.' : '')) };
  }
  if (isMemoryCarePage(city)) {
    const inTown = inOwnCity(city, list);
    const tn = inTown.filter((f) => f.state === 'TN');
    return { q: 'How much memory care is there in ' + city.city + '?', a: inTown.length
      ? city.city + ' has ' + plural(inTown.length, 'community', 'communities') + ' with a secured memory care unit' + (tn.length ? ', ' + sumBeds(tn, 'secured_beds') + ' secured beds in the Tennessee bed report' : '') + '. The nearest to the centre is ' + at(near) + '.'
      : 'No community with ' + aAn(city.city) + ' address reports a secured memory care unit. The nearest is ' + at(near) + '.' };
  }
  if (isAssistedLivingPage(city)) {
    const inTown = inOwnCity(city, list);
    if (!inTown.length) return { q: 'Is there a licensed assisted living community in ' + city.city + '?', a: 'No licensed assisted living community has ' + aAn(city.city) + ' address in the state registry. The nearest is ' + at(near) + '.' + (mc && mc !== near ? ' The nearest with secured memory care is ' + at(mc) + '.' : '') };
    return { q: 'How many assisted living communities are licensed in ' + city.city + '?', a: city.city + ' has ' + plural(inTown.length, 'licensed assisted living community', 'licensed assisted living communities') + ', licensed for ' + sumBeds(inTown, 'total_beds') + ' residents in total; ' + inTown.filter((f) => !f.memory_care).length + ' of them have no secured memory care unit. The nearest to the centre is ' + at(near) + '.' };
  }
  if (city.neighborhood_of) {
    const n = list.filter((f) => f.miles != null && f.miles <= NEIGHBORHOOD_MILES).length;
    return { q: 'Is there licensed assisted living within ' + NEIGHBORHOOD_MILES + ' miles of ' + city.city + '?', a: (n ? 'Yes: ' + plural(n, 'licensed community', 'licensed communities') + ' within ' + NEIGHBORHOOD_MILES + ' miles of the centre of ' + city.city + '. ' : 'No: none within ' + NEIGHBORHOOD_MILES + ' miles of the centre of ' + city.city + '. ') + 'The closest is ' + at(near) + '.' };
  }
  const own = inOwnCity(city, list).length;
  return { q: 'Which licensed community is closest to the centre of ' + city.city + '?', a: at(near) + '. ' + (own ? city.city + ' has ' + plural(own, 'licensed community', 'licensed communities') + ' of its own.' : 'No licensed assisted living community has ' + aAn(city.city) + ' address, so every one listed is in a nearby town.') + (mc && mc !== near ? ' The nearest with secured memory care is ' + at(mc) + '.' : '') };
}

// A town page asked one question (Search Readiness b5, 27 Dec 2026). The page's
// own question plus two more from its own directory and hospital distances, each
// 40-60 words; a question the data cannot answer at that length is left out.
function cityFaqItems(city, { nextSteps = false } = {}) {
  const own = cityFaqItem(city);
  if (!own) return [];
  const count = (t) => (String(t).match(/[A-Za-z0-9][\w'’.,-]*/g) || []).length;
  const fill = (sentences) => sentences.filter(Boolean).reduce((out, s) => {
    const next = out ? out + ' ' + s : s;
    return count(next) <= 60 ? next : out;
  }, '');
  const items = [{ q: own.q, a: count(own.a) >= 40 ? own.a : fill([own.a.trim(),
    'Call to confirm openings and the monthly rate at your parent’s care level.',
    'Ask when the state last inspected it.']) }];
  if (city.kind !== 'hospital') {
    const hospitals = nearestHospitals(city).slice(0, 2);
    if (hospitals.length === 2) {
      items.push({ q: 'Which hospital is closest to ' + city.city + '?', a: fill([
        hospitals[0].hospital_name + ' is the closest general hospital we list, about ' + hospitals[0].miles.toFixed(1) + ' miles from the centre of ' + city.city + ' in a straight line.',
        'The next is ' + hospitals[1].hospital_name + ', about ' + hospitals[1].miles.toFixed(1) + ' miles.',
        'If your parent is being discharged, ask the case manager which communities can assess them before the discharge date.']) });
    }
  }
  // The count is of the whole directory, never of the rows the list shows; a
  // page with no coordinates has no count to give, so it is not asked.
  if (city.lat != null && city.lng != null) {
    const place = city.city || city.hospital_name;
    const within = (rows) => rows.filter((f) => f.miles != null && f.miles <= 10);
    const near = within(directoryRows(city));
    const listed = within(facilitiesForPage(city)).length;
    const mcPage = isMemoryCarePage(city);
    const noun = (n) => (mcPage ? 'licensed memory care ' : 'licensed ') + (n === 1 ? 'community' : 'communities');
    const mc = near.filter((f) => f.memory_care);
    items.push({ q: 'How many ' + (mcPage ? 'memory care' : 'licensed') + ' communities are within 10 miles of ' + place + '?', a: fill([
      near.length
        ? 'Our directory has ' + near.length + ' ' + noun(near.length) + ' within 10 miles of ' + place + ', with ' + sumBeds(near, 'total_beds') + ' licensed beds between them' + (mcPage ? ', all care levels counted.' : '; ' + mc.length + ' report secured memory care.')
        : 'Our directory has no ' + noun(1) + ' within 10 miles of ' + place + ', so plan for a longer drive when you visit.',
      nextSteps
        ? 'The comparison table shows a shortlist. Use the directory to see the wider area.'
        : listed < near.length
        ? 'This page lists ' + listed + ' of those ' + near.length + ', with address and phone number.'
        : (near.length ? 'This page lists every one of them, with address and phone number.' : 'This page lists the nearest ones, with address and phone number.'),
      'A licensed bed is not the same as an open one, so ask each community about current openings.',
      'Ask each one what is open now.']) });
  }
  return items.filter((x) => count(x.a) >= 40);
}

// The longest title Google shows in full is about 65 characters (Search
// Readiness item b1). `%%PAGE_TOPIC%% %%PLACE_PHRASE%%` is the title, so the
// topic gets whatever the place phrase leaves. Both labels are true of these
// pages - they list licensed assisted living and memory care - so preferring
// the specific one and stepping down only when it would not fit loses nothing.
const TITLE_BUDGET = 65;
// The phrase the templates render, resolved the same way applyCityTokens
// resolves %%PLACE_PHRASE%%, so a length budget is computed on the real title.
function placePhraseFor(city) {
  if (city && city.placePhrase) return String(city.placePhrase).trim();
  return city && city.marketLabel ? `in ${String(city.marketLabel).trim()}` : '';
}
const TOPIC_FULL = 'Assisted Living & Memory Care';
const TOPIC_SHORT = 'Senior Care';
function defaultTopicWithinTitleBudget(city) {
  const place = placePhraseFor(city);
  if (!place) return TOPIC_FULL;
  return `${TOPIC_FULL} ${place}`.length <= TITLE_BUDGET ? TOPIC_FULL : TOPIC_SHORT;
}

// `Next Steps: %%PAGE_TOPIC_NS%% %%PLACE_PHRASE%%` is the next-steps <title>,
// and the two longest hospital anchors ("near Saint Francis Hospital-Park
// Avenue") pushed it to 66-67 characters. Same step-down as the directory
// title: both labels are true, so prefer the specific one while it fits.
function nextStepsTopicWithinTitleBudget(city) {
  const place = placePhraseFor(city);
  const full = 'Assisted Living';
  if (!place) return full;
  return `Next Steps: ${full} ${place}`.length <= TITLE_BUDGET ? full : TOPIC_SHORT;
}

// The meta description has to sit between 120 and 160 characters (Search
// Readiness item b2) across place phrases that range from "in Cordova, TN" to
// "near Baptist Memorial Hospital-Collierville". One fixed sentence cannot do
// that: the short towns came out at 112 and the hospital anchors at 179. So the
// tail steps down to the longest true wording that still fits, and up when
// there is room. Every variant says the same three things the page does.
const NEXT_STEPS_TAILS = [
  ': settle care needs and budget, check state licences, and see the licensed communities nearest you.',
  ': settle care needs and budget, check state licences, and see nearby licensed communities.',
  ': settle care needs and budget, check state licences, and call communities.',
  ': settle care needs and budget, check licences, see nearby communities.',
];
const META_MIN = 120;
const META_MAX = 160;
function nextStepsMetaDescription(city, mcp, alp) {
  const topic = mcp ? 'memory care' : (alp ? 'assisted living' : 'assisted living or memory care');
  // Same fallback as the %%PLACE_PHRASE%% token in build_city_sites.js
  // applyCityTokens: a care-type page carries no placePhrase, and dropping the
  // town from the description would be a worse defect than the length it fixes.
  const place = String((city && city.placePhrase) || (city && city.marketLabel ? `in ${city.marketLabel}` : '')).trim();
  const head = `Next steps for ${topic}${place ? ' ' + place : ''}`;
  const fitting = NEXT_STEPS_TAILS.filter((t) => (head + t).length <= META_MAX);
  // The longest tail that fits; if none does the shortest is still the best
  // available, and the b2 validator reports it rather than this guessing.
  const chosen = fitting.length ? fitting[0] : NEXT_STEPS_TAILS[NEXT_STEPS_TAILS.length - 1];
  const out = head + chosen;
  if (out.length >= META_MIN) return out;
  // Shorter than the floor even with the longest tail: add the one further true
  // clause rather than padding with words that say nothing.
  return `${out.slice(0, -1)}, with no cost to the family.`;
}

// Title/description tokens for the page templates (senior_living_v1.json).
function pageTopicTokens(city) {
  const mcp = isMemoryCarePage(city), alp = isAssistedLivingPage(city);
  // Search copy reserves space for the publication name. Keep the full place
  // and topic in the visible heading; use familiar hospital abbreviations here.
  const label = String(city.marketLabel || '').replace(/Baptist Memorial Hospital-/, 'Baptist ')
    .replace('Methodist Le Bonheur Germantown Hospital', 'Methodist Germantown')
    .replace('Saint Francis Hospital-', 'St Francis ').replace('Park Avenue', 'Park Ave')
    .replace(/ Hospital$/, '').replace('Memphis VA Medical Center', 'Memphis VA');
  const shortPlace = String(city.city || label).replace(/,\s*(TN|MS|AR)$/, '');
  const topic = mcp ? 'Memory Care' : (alp ? 'Assisted Living' : 'Care');
  return {
    '%%SENIOR_SEARCH_TITLE%%': `${topic} ${city.kind === 'hospital' ? 'near' : 'in'} ${label}`,
    '%%SENIOR_NEXT_SEARCH_TITLE%%': `Next: ${mcp ? 'Memory Care ' : (alp ? 'Assisted Living ' : '')}${city.kind === 'hospital' ? label : shortPlace}`,
    // Length-aware, because this token is the whole <title> on the directory
    // pages: senior_living_v1.json renders `%%PAGE_TOPIC%% %%PLACE_PHRASE%%`.
    // The hospital anchor pages have long place phrases ("near Saint Francis
    // Hospital-Park Avenue"), so the full topic pushed the title to 68-69
    // characters and failed Search Readiness item b1 (title 30-65). A title
    // Google truncates spends the result line on words nobody reads, so the
    // topic steps down to the shorter true label instead of being cut off.
    '%%PAGE_TOPIC%%': mcp ? 'Memory Care Communities' : (alp ? 'Assisted Living Communities' : (city.pageTopic || defaultTopicWithinTitleBudget(city))),
    '%%PAGE_TOPIC_LC%%': topicFor(city),
    '%%PAGE_TOPIC_OR%%': mcp ? 'memory care' : (alp ? 'assisted living' : 'assisted living or memory care'),
    '%%PAGE_TOPIC_NS%%': mcp ? 'Memory Care' : (alp ? 'Licensed Assisted Living' : nextStepsTopicWithinTitleBudget(city)),
    '%%PAGE_TOPIC_FACTS%%': mcp ? 'phone numbers, secured beds' : (alp ? 'phone numbers, licensed beds' : 'phone numbers'),
    '%%NEXT_LABEL%%': city.kind === 'care_type' ? topicFor(city) + ' in ' + city.marketLabel : city.marketLabel,
    '%%NEXT_STEPS_META%%': nextStepsMetaDescription(city, mcp, alp),
  };
}

// State-hub facts, comparison table, and verification steps for /states/{tn,ms,ar}/
// (Search Readiness d2: numbered steps + comparison table backed by real registry data).
function stateLocalFacts(abbr, sname, stateCities) {
  const ab = String(abbr || '').toUpperCase();
  if (!['TN', 'MS', 'AR'].includes(ab)) return null;
  const doc = loadFacilities();
  const allFacilities = doc.facilities || [];
  const pages = Array.isArray(stateCities) && stateCities.length ? stateCities : loadPages().filter((p) => p.state === ab);
  const fetched = String(doc.fetched_at || '').slice(0, 10);
  const tnUrl = doc.source && doc.source.registry_index;
  const msUrl = doc.source && doc.source.ms_registry;

  if (ab === 'TN' || ab === 'MS') {
    const inState = allFacilities.filter((f) => f.state === ab);
    const mcCount = inState.filter((f) => f.memory_care).length;
    const totalBeds = sumBeds(inState, 'total_beds');
    const securedBeds = sumBeds(inState, 'secured_beds');
    const byTown = new Map();
    for (const f of inState) {
      const town = titleCaseName(f.city || '');
      if (!byTown.has(town)) byTown.set(town, { town, count: 0, mc: 0, beds: 0, secured: 0 });
      const row = byTown.get(town);
      row.count += 1;
      if (f.memory_care) row.mc += 1;
      if (typeof f.total_beds === 'number') row.beds += f.total_beds;
      if (typeof f.secured_beds === 'number') row.secured += f.secured_beds;
    }
    const cityPageByTown = new Map(
      pages.filter((p) => p.kind === 'city' && !p.neighborhood_of).map((p) => [String(p.licensed_city || p.city || '').toLowerCase(), p])
    );
    const townRows = [...byTown.values()]
      .sort((a, b) => b.count - a.count || a.town.localeCompare(b.town))
      .map((r) => {
        const match = cityPageByTown.get(r.town.toLowerCase());
        const guideCell = match ? '<a href="/' + esc(match.slug) + '/">' + esc(match.marketLabel) + '</a>' : '<span class="muted">Included in nearby pages</span>';
        const bedsCell = r.beds > 0 ? String(r.beds) + (r.secured > 0 ? ' (' + r.secured + ' secured)' : '') : 'See MSDH listing';
        return '<tr><th scope="row">' + esc(r.town) + '</th><td>' + r.count + '</td><td>' + r.mc + '</td><td>' + bedsCell + '</td><td>' + guideCell + '</td></tr>';
      }).join('');
    const hospitals = pages.filter((p) => p.kind === 'hospital').slice(0, 3);
    const agency = ab === 'TN'
      ? 'Tennessee Health Facilities Commission (THFC)'
      : 'Mississippi State Department of Health (MSDH)';
    const licenceName = ab === 'TN' ? 'Assisted Care Living Facilities' : 'Personal Care Homes';
    const agencyUrl = ab === 'TN' ? tnUrl : msUrl;
    const counties = ab === 'TN' ? 'Shelby, Tipton and Fayette counties' : 'DeSoto and Marshall counties';
    const answer = ab === 'TN'
      ? 'In Tennessee, the Tennessee Health Facilities Commission licenses ' + inState.length + ' Assisted Care Living Facilities across Shelby, Tipton and Fayette counties in our directory, with ' + totalBeds + ' licensed beds and ' + mcCount + ' communities reporting ' + securedBeds + ' secured memory care beds across Memphis, Germantown, Collierville and surrounding towns.'
      : 'In northern Mississippi, the Mississippi State Department of Health lists ' + inState.length + ' licensed Personal Care Homes across DeSoto and Marshall counties in our directory, ' + mcCount + ' of them with a licensed Alzheimer\u2019s/Dementia Care Unit across Southaven, Olive Branch, Hernando and Holly Springs.';
    const steps = ab === 'TN'
      ? [
        'Verify each Tennessee community\u2019s Assisted Care Living Facility licence and latest inspection survey through the <a href="' + esc(tnUrl) + '" rel="nofollow noopener" target="_blank">THFC licensure reports</a> (<a href="/guides/tennessee-assisted-living-inspection-records/">how to read a Tennessee survey</a>).',
        'Pick a town below — Memphis, Germantown, Collierville, Bartlett or Cordova — to compare all ' + inState.length + ' licensed communities, bed counts and ' + mcCount + ' secured memory care units.',
        'Ask whether a community accepts <a href="/guides/when-the-money-runs-out-tenncare-choices/">TennCare CHOICES</a> if private funds may run out, and get the assessed care-level fee in writing.',
        'For hospital discharges' + (hospitals.length ? ' from ' + hospitals.map((h) => '<a href="/' + esc(h.slug) + '/">' + esc(h.hospital_name) + '</a>').join(', ') : '') + ', print the free <a href="/resources/binders/">Parent &amp; Move-In Binder</a> before touring.'
      ]
      : [
        'Confirm each Mississippi Personal Care Home\u2019s active licence and Alzheimer\u2019s/Dementia Care Unit status in the <a href="' + esc(msUrl) + '" rel="nofollow noopener" target="_blank">MSDH facility search</a>.',
        'Compare communities in Southaven, Olive Branch and Hernando alongside nearby Shelby County, TN options when proximity to Memphis doctors matters.',
        'Ask each Personal Care Home about all-in monthly care tiers and Mississippi Medicaid waiver availability (<a href="/guides/how-families-pay-for-assisted-living/">how families pay for assisted living</a>).',
        'For discharges' + (hospitals.length ? ' from ' + hospitals.map((h) => '<a href="/' + esc(h.slug) + '/">' + esc(h.hospital_name) + '</a>').join(' or ') : '') + ', bring the discharge summary and <a href="/resources/binders/">free Move-In Binder</a> to every tour.'
      ];
    const html = '<section class="section" data-state-local-facts="senior_living">' +
      '<h2>Licensed ' + esc(licenceName) + ' in ' + esc(sname) + ' (' + esc(counties) + ')</h2>' +
      '<div class="table-wrap"><table class="data-table" data-state-senior-table="true">' +
        '<caption>' + esc(agency) + ' directory coverage by town</caption>' +
        '<thead><tr><th scope="col">Town</th><th scope="col">Licensed communities</th><th scope="col">Memory care</th><th scope="col">Licensed beds</th><th scope="col">Local guide</th></tr></thead>' +
        '<tbody>' + townRows + '</tbody>' +
      '</table></div>' +
      '<h3>Steps to verify and compare communities in ' + esc(sname) + '</h3>' +
      '<ol data-state-senior-steps="true">' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>' +
      '<p class="muted" data-state-local-source="true">Source: <a href="' + esc(agencyUrl) + '" rel="nofollow noopener" target="_blank">' + esc(agency) + '</a>' + (fetched ? ', fetched ' + esc(fetched) : '') + '.</p>' +
      '</section>';
    return { answer, html };
  }

  // Arkansas (Crittenden County — West Memphis, Marion, Earle, Baptist Crittenden):
  // facilities in our directory are licensed across the river in TN and MS.
  const arRows = pages.slice().sort((a, b) => String(a.marketLabel || a.slug).localeCompare(String(b.marketLabel || b.slug))).map((p) => {
    const near = facilitiesForPage(p);
    const closest = near[0];
    const mc = near.find((f) => f.memory_care);
    return '<tr>' +
      '<th scope="row"><a href="/' + esc(p.slug) + '/">' + esc(linkLabelFor(p)) + '</a></th>' +
      '<td>' + esc(p.primary_zip || '') + '</td>' +
      '<td>' + (closest ? esc(shownName(closest)) + ' (' + esc(closest.city) + ', ' + esc(closest.state) + ', ' + closest.miles.toFixed(1) + ' mi)' : 'See guide') + '</td>' +
      '<td>' + (mc ? esc(shownName(mc)) + ' (' + mc.miles.toFixed(1) + ' mi)' : 'See guide') + '</td>' +
      '</tr>';
  }).join('');
  const answer = 'Crittenden County, Arkansas is directly across the river from Memphis, and families in West Memphis, Marion and Earle often compare Tennessee and Mississippi communities alongside Arkansas-licensed homes. Arkansas licenses assisted living separately through the Arkansas Department of Human Services, while this directory lists the nearest licensed Tennessee and Mississippi facilities with straight-line distances.';
  const steps = [
    'Check Arkansas-licensed assisted living facilities through the Arkansas Department of Human Services Office of Long Term Care, and compare with nearby Tennessee and Mississippi communities in our table above.',
    'Review travel time across the I-40 and I-55 bridges from West Memphis, Marion or Earle when planning weekly family visits.',
    'Confirm whether Arkansas Medicaid (Living Choices Assisted Living) or private-pay rules apply if your parent moves across the state line (<a href="/guides/how-families-pay-for-assisted-living/">how families pay</a>).',
    'For discharges from <a href="/baptist-memorial-hospital-crittenden/">Baptist Memorial Hospital-Crittenden</a>, gather the discharge packet and use the <a href="/resources/binders/">free Move-In Binder</a>.'
  ];
  const html = '<section class="section" data-state-local-facts="senior_living">' +
    '<h2>Crittenden County, Arkansas areas and nearest licensed communities</h2>' +
    '<div class="table-wrap"><table class="data-table" data-state-senior-table="true">' +
      '<caption>Nearest Tennessee and Mississippi licensed communities from Crittenden County, AR</caption>' +
      '<thead><tr><th scope="col">Arkansas area</th><th scope="col">ZIP</th><th scope="col">Closest licensed community</th><th scope="col">Nearest memory care</th></tr></thead>' +
      '<tbody>' + arRows + '</tbody>' +
    '</table></div>' +
    '<h3>Steps for Arkansas families comparing Memphis-area senior care</h3>' +
    '<ol data-state-senior-steps="true">' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>' +
    '<p class="muted" data-state-local-source="true">Sources: <a href="' + esc(tnUrl) + '" rel="nofollow noopener" target="_blank">Tennessee Health Facilities Commission</a> and <a href="' + esc(msUrl) + '" rel="nofollow noopener" target="_blank">Mississippi State Department of Health</a>' + (fetched ? ', fetched ' + esc(fetched) : '') + '; straight-line miles.</p>' +
    '</section>';
  return { answer, html };
}

module.exports.facilitiesForPage = facilitiesForPage;
module.exports.loadPages = loadPages;
module.exports.nearbyHtml = nearbyHtml;
module.exports.areaGridHtml = areaGridHtml;
module.exports.areaLinksHtml = areaLinksHtml;
module.exports.hospitalListHtml = hospitalListHtml;
module.exports.cityFaqItem = cityFaqItem;
module.exports.cityFaqItems = cityFaqItems;
module.exports.pageTopicTokens = pageTopicTokens;
module.exports.topicFor = topicFor;
module.exports.stateLocalFacts = stateLocalFacts;
module.exports.NEIGHBORHOOD_MILES = NEIGHBORHOOD_MILES;
