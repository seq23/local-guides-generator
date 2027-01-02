'use strict';
/**
 * The visible FAQ of the pages that had none: state hubs and next-steps pages
 * (Search Readiness b5, d2 and q1). Three to six questions, each answer 40-60
 * words, every figure read from the research files already in this repo and each
 * answer naming where the figure came from.
 *
 * Answers that walk through steps in order, compare two or more options, or list
 * three or more items declare structured <ol>/<ul> blocks (`structuredItem`) as
 * one source of truth: both the visible HTML and the 40-60 word plain-text
 * answer (`a`, matching `page_faq_schema.js` JSON-LD extraction) derive from
 * those blocks, so multi-item checklists and sequences never render as running
 * prose (Search Readiness d2).
 *
 * A question with no data for the page is left out, and a page with fewer than
 * three answers gets no FAQ: nothing is padded with filler to reach the count.
 */
const fs = require('fs');
const path = require('path');
const senior = require('./senior_living');

const DATA = path.join(__dirname, '..', '..', 'data');
const MIN_ITEMS = 3;

const _json = new Map();
function readJson(rel) {
  if (_json.has(rel)) return _json.get(rel);
  let v = null;
  try { v = JSON.parse(fs.readFileSync(path.join(DATA, rel), 'utf8')); } catch (_) { v = null; }
  _json.set(rel, v);
  return v;
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (x) => Number(x || 0).toLocaleString('en-US');
const usd = (x) => '$' + Number(x).toFixed(2);
const words = (t) => (String(t).match(/[A-Za-z0-9$][\w'’.,$-]*/g) || []).length;
const plural = (k, one, many) => (Number(k) === 1 ? one : many);
const aOrAn = (w) => {
  const s = String(w || '').trim();
  if (/^(?:eu|uni|use|ut)/i.test(s)) return 'a ' + s;
  return (/^[aeiou]/i.test(s) ? 'an ' : 'a ') + s;
};

/** The sentences joined in order, adding the next only while the answer stays within 60 words. */
function answer(sentences) {
  let out = '';
  for (const s of sentences.filter(Boolean)) {
    const next = (out ? out + ' ' + s : s).replace(/\s+/g, ' ').trim();
    if (words(next) <= 60) out = next;
  }
  return words(out) >= 40 ? out : '';
}

function blocksToPlain(blocks) {
  const parts = [];
  for (const b of (blocks || [])) {
    if (!b) continue;
    if (typeof b === 'string') { if (b.trim()) parts.push(b.trim()); continue; }
    if (b.lead && b.lead.trim()) parts.push(b.lead.trim());
    const items = (b.ol || b.ul || []).map((x) => String(x || '').trim()).filter(Boolean);
    if (items.length) parts.push(items.join(' '));
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function blocksToHtml(blocks) {
  const out = [];
  for (const b of (blocks || [])) {
    if (!b) continue;
    if (typeof b === 'string') { if (b.trim()) out.push('<p>' + esc(b.trim()) + '</p>'); continue; }
    if (b.lead && b.lead.trim()) out.push('<p>' + esc(b.lead.trim()) + '</p>');
    const tag = Array.isArray(b.ol) ? 'ol' : (Array.isArray(b.ul) ? 'ul' : '');
    const items = (b.ol || b.ul || []).map((x) => String(x || '').trim()).filter(Boolean);
    if (tag && items.length) out.push('<' + tag + '>' + items.map((x) => '<li>' + esc(x) + '</li>').join('') + '</' + tag + '>');
  }
  return out.join('');
}

const item = (q, ...sentences) => {
  const a = answer(sentences);
  return { q, a, html: a ? '<p>' + esc(a) + '</p>' : '' };
};

/** Picks the first block-array variant whose plain text lands in 40-60 words. */
function structuredItem(q, ...variants) {
  for (const blocks of variants) {
    if (!Array.isArray(blocks)) continue;
    const a = blocksToPlain(blocks);
    const wc = words(a);
    if (wc >= 40 && wc <= 60) return { q, a, html: blocksToHtml(blocks) };
  }
  return { q, a: '', html: '' };
}

const usable = (items) => {
  const out = items.filter((x) => x && x.a);
  return out.length >= MIN_ITEMS ? out.slice(0, 6) : [];
};

// ---- personal injury (NHTSA FARS) ----------------------------------------
function fars() { return readJson('research/pi/fars_city_fatal_crashes.json') || {}; }
const FARS_LIMIT = 'These are counts of fatal crashes only, from the NHTSA Fatality Analysis Reporting System, not injury crashes or rates.';

function piYears(entry) {
  const [y1, y0] = (fars().years || []).map(String);
  return { y1, y0, now: entry && entry[y1], before: entry && y0 && entry[y0] };
}

function piStateHub(sname) {
  const f = fars();
  const { y1, y0, now: s, before: p } = piYears(f.states && f.states[sname]);
  if (!s) return [];
  const ranked = Object.entries(f.states).filter(([, v]) => v && v[y1]).sort((a, b) => b[1][y1].fatal_crashes - a[1][y1].fatal_crashes);
  const pos = ranked.findIndex(([k]) => k === sname) + 1;
  const roadList = (s.top_trafficways || []).filter((r) => r && r[1] > 1).slice(0, 3)
    .map(([name, k]) => name.replace(/\s+/g, ' ') + ' (' + n(k) + ' fatal ' + plural(k, 'crash', 'crashes') + ').');
  const peakBullet = s.top_month
    ? ['Peak month: ' + s.top_month[0] + ' (' + n(s.top_month[1]) + '); weekend fatal crashes: ' + n(s.on_weekends) + '.']
    : ['Weekend fatal crashes across ' + sname + ': ' + n(s.on_weekends) + '.'];
  return usable([
    item('How many people died in crashes in ' + sname + ' in ' + y1 + '?',
      n(s.deaths) + ' people died in ' + n(s.fatal_crashes) + ' fatal crashes in ' + sname + ' in ' + y1 + (p ? ', against ' + n(p.deaths) + ' deaths in ' + n(p.fatal_crashes) + ' crashes in ' + y0 : '') + '.',
      n(s.pedestrian_first_harmful_event) + ' of the ' + y1 + ' crashes began with a pedestrian being struck and ' + n(s.pedalcyclist_first_harmful_event) + ' with a cyclist.',
      FARS_LIMIT),
    roadList.length ? structuredItem('Which ' + sname + ' roads had the most fatal crashes in ' + y1 + '?',
      [
        { lead: 'In ' + y1 + ', NHTSA FARS recorded the highest fatal-crash counts in ' + sname + ' on:', ul: [...roadList, ...peakBullet] },
        'Counts from NHTSA FARS rank total fatal crashes across ' + sname + ' rather than danger per mile driven.',
      ],
      [
        { lead: 'NHTSA FARS recorded the highest ' + y1 + ' fatal-crash counts in ' + sname + ' on:', ul: roadList },
        'Counts from NHTSA FARS rank total fatal crashes across ' + sname + ' roads rather than danger per mile driven, with ' + n(s.on_weekends) + ' falling on weekends.',
      ]) : null,
    pos ? item('How does ' + sname + ' compare with other states for fatal crashes?',
      sname + ' ranked ' + pos + ' of ' + ranked.length + ' by number of fatal crashes in ' + y1 + ', with ' + n(s.fatal_crashes) + ' in NHTSA FARS.',
      ranked[0] ? 'The highest count was ' + ranked[0][0] + ' with ' + n(ranked[0][1][y1].fatal_crashes) + '.' : '',
      n(s.in_dark_conditions) + ' of the ' + sname + ' crashes happened in the dark.',
      'A count is not a rate: states with more people and more miles driven record more crashes.') : null,
    structuredItem('How do I check a lawyer’s licence and discipline in ' + sname + '?',
      [{
        lead: 'Use three checks before hiring an injury lawyer in ' + sname + ':',
        ol: [
          'Open the official ' + sname + ' licensing lookup linked on this page to confirm active status and public discipline.',
          'Search the individual lawyer as well as the firm, and note the date checked.',
          'Review fee terms and consultation questions in our personal injury guides.',
        ],
      }]),
  ]);
}

function piStateNextSteps(sname) {
  const { y1, y0, now: s, before: p } = piYears(fars().states && fars().states[sname]);
  if (!s) return [];
  return usable([
    structuredItem('What should I write down after a crash in ' + sname + '?',
      [{
        lead: 'Record these details after a crash in ' + sname + ', where ' + n(s.in_dark_conditions) + ' of ' + n(s.fatal_crashes) + ' fatal crashes in ' + y1 + ' happened in the dark (NHTSA FARS):',
        ul: [
          'The crash date, road, and light or weather conditions.',
          'Police report numbers, photographs, and insurance claim numbers.',
          'Every medical visit and treatment record' + (s.top_month ? ' (peak crash month: ' + s.top_month[0] + ', with ' + n(s.top_month[1]) + ').' : '.'),
        ],
      }],
      [{
        lead: 'Record these details after a ' + sname + ' crash (' + n(s.in_dark_conditions) + ' of ' + n(s.fatal_crashes) + ' fatal crashes in ' + y1 + ' happened in the dark, NHTSA FARS):',
        ul: [
          'Crash date, road, and light conditions.',
          'Police report numbers, photographs, and insurance claim numbers.',
          'Medical visits and treatment records.',
        ],
      }]),
    item('How often are pedestrians and cyclists killed on ' + sname + ' roads?',
      'In ' + y1 + ', ' + n(s.pedestrian_first_harmful_event) + ' fatal crashes in ' + sname + ' began with a pedestrian being struck and ' + n(s.pedalcyclist_first_harmful_event) + ' with a cyclist, out of ' + n(s.fatal_crashes) + ' in all.',
      p ? 'In ' + y0 + ' the figures were ' + n(p.pedestrian_first_harmful_event) + ' and ' + n(p.pedalcyclist_first_harmful_event) + '.' : '',
      'The source is the NHTSA Fatality Analysis Reporting System.'),
    structuredItem('How do I check a ' + sname + ' lawyer before I sign?',
      [{
        lead: 'Complete three checks before signing with any ' + sname + ' injury firm:',
        ol: [
          'Look the lawyer up in the official ' + sname + ' attorney licence and discipline records.',
          'Get the fee agreement in writing, including contingency percentage, trial step-ups, and expense responsibility if nothing is recovered.',
          'Confirm who handles your file day to day.',
        ],
      }]),
  ]);
}

function piCityNextSteps(city) {
  const e = fars().cities && fars().cities[city.slug];
  if (!e) return [];
  const { y1, y0, now, before } = piYears(e.years);
  const c = now && now.city; const p = before && before.city; const county = now && now.county;
  if (!c || !c.fatal_crashes) return [];
  const place = String(city.city || city.marketLabel || city.name || e.city || city.slug || '').split(',')[0].trim();
  return usable([
    item('When do fatal crashes happen in ' + place + '?',
      'Of the ' + n(c.fatal_crashes) + ' fatal crashes NHTSA FARS coded to ' + place + ' in ' + y1 + ', ' + n(c.in_dark_conditions) + ' happened in the dark and ' + n(c.on_weekends) + ' on a Saturday or Sunday.',
      c.top_month ? 'The worst month was ' + c.top_month[0] + ', with ' + n(c.top_month[1]) + '.' : '',
      p ? 'In ' + y0 + ' there were ' + n(p.fatal_crashes) + ' fatal crashes in ' + place + '.' : '',
      'These counts leave out injury-only crashes.'),
    county && e.county ? item('Are crashes just outside ' + place + ' counted separately?',
      'Yes. NHTSA FARS codes a crash to a city only when it happened inside the city limits.',
      e.county + ' as a whole recorded ' + n(county.fatal_crashes) + ' fatal crashes and ' + n(county.deaths) + ' deaths in ' + y1 + ', which includes the roads around ' + place + '.',
      'Check the location on your police report.') : null,
    structuredItem('What should I have ready before contacting a ' + place + ' injury lawyer?',
      [{
        lead: 'Complete three steps before signing with ' + aOrAn(place) + ' personal injury firm:',
        ol: [
          'Gather the crash date and location, police report number, photographs, insurance claim numbers, and medical records.',
          'Look the lawyer up in the official ' + e.state + ' attorney licence and discipline records.',
          'Request the contingency fee percentage and case-expense terms in writing.',
        ],
      }]),
  ]);
}

// ---- hormone and neuro (CMS Medicare) ------------------------------------
// Answers are figures first: two pages that share a sentence of advice and only
// swap the place name read as one page (cross_page_similarity_contract.js).
const CMS = {
  trt: { file: 'research/costs/cms_provider_city_trt_2024.json', codes: [['84403', 'total testosterone testing'], ['84402', 'free testosterone testing'], ['82670', 'estradiol testing'], ['11980', 'hormone pellet placement'], ['96372', 'injections'], ['J1071', 'testosterone cypionate']] },
  neuro: { file: 'research/costs/cms_provider_city_neuro_2024.json', codes: [['96132', 'the first hour of neuropsychological evaluation'], ['96133', 'added evaluation hours'], ['96136', 'the first half hour of testing'], ['96137', 'added testing time'], ['96130', 'psychological evaluation'], ['96116', 'neurobehavioral status exams']] },
};

function cmsGeo(code, sname) {
  const g = readJson('research/costs/cms_geography_service_2024.json');
  const c = g && g.codes && g.codes[code];
  return { state: c && c.states && c.states[sname] && c.states[sname].O, national: c && c.national && c.national.O };
}

function cmsStateQuestions(set, sname) {
  return usable(set.codes.map(([code, label]) => {
    const { state: s, national: nat } = cmsGeo(code, sname);
    if (!s || !nat) return null;
    return item('What did ' + sname + ' clinicians bill for ' + label + '?',
      sname + ', 2024, code ' + code + ': ' + n(s.rendering_providers) + ' clinicians, ' + n(s.beneficiaries) + ' Medicare patients, ' + n(s.services) + ' services.',
      sname + ' averaged ' + usd(s.avg_submitted_charge) + ' billed and ' + usd(s.avg_medicare_allowed) + ' allowed; nationally ' + usd(nat.avg_submitted_charge) + ' and ' + usd(nat.avg_medicare_allowed) + '.',
      'CMS figures for ' + sname + ' Medicare patients, not a ' + sname + ' cash price.',
      'Source: CMS Medicare Physician and Other Practitioners data.');
  }).filter(Boolean));
}

function cmsCityQuestions(set, city, sname) {
  const place = String(city.city || city.marketLabel || city.name || e.city || city.slug || '').split(',')[0].trim();
  const prov = readJson(set.file);
  const cc = prov && prov.cities && prov.cities[place.toUpperCase() + '|' + String(city.state || '').toUpperCase()];
  if (!cc || !cc.codes) return [];
  return usable(set.codes.map(([code, label]) => {
    const c = cc.codes[code];
    const { state: s, national: nat } = cmsGeo(code, sname);
    if (!c) return null;
    return item('How many ' + place + ' clinicians billed Medicare for ' + label + '?',
      place + ' practice addresses, 2024, code ' + code + ': ' + n(c.rendering_providers) + ' ' + plural(c.rendering_providers, 'clinician', 'clinicians') + ', ' + n(c.beneficiaries) + ' patients' + (c.avg_submitted_charge_service_weighted ? ', ' + usd(c.avg_submitted_charge_service_weighted) + ' billed on average in ' + place : '') + '.',
      s && nat ? place + ' compares with ' + sname + ' at ' + usd(s.avg_submitted_charge) + ' billed and the country at ' + usd(nat.avg_submitted_charge) + '.'
        : place + ' billed ' + n(c.services) + ' services under code ' + code + ' in 2024; no ' + sname + ' average is published here.',
      'CMS counts ' + place + ' Medicare patients only, so this is no ' + place + ' cash price.',
      'Source: CMS Medicare Physician and Other Practitioners data.');
  }).filter(Boolean));
}

// ---- dentistry (HRSA) -----------------------------------------------------
function dentistryStateHub(abbr, sname) {
  const doc = readJson('research/dentistry/hrsa_dental_hpsa_by_state.json');
  const h = doc && doc.states && doc.states[abbr];
  if (!h || !h.designations) return [];
  const topList = (h.top_counties || []).slice(0, 3)
    .map((c) => String(c.county).replace(/, [A-Z]{2}$/, '') + ' (score ' + c.max_score + ' of 26).');
  return usable([
    item('How short of dentists is ' + sname + '?',
      'HRSA lists ' + n(h.designations) + ' dental shortage designations in ' + sname + ', covering about ' + n(Math.round(h.people_covered / 1000) * 1000) + ' people.',
      'It estimates ' + n(Math.round(h.dentists_needed)) + ' more full-time dentists are needed to remove them.',
      n(h.rural_or_partly_rural) + ' of the designations are rural or partly rural.',
      'The source is the dental health shortage file in the HRSA Data Warehouse.'),
    topList.length ? structuredItem('Which ' + sname + ' counties have the highest dental shortage scores?',
      [
        { lead: 'HRSA touches ' + n(h.counties_with_designation) + ' ' + sname + ' counties with dental shortage designations (0 to 26, higher means greater shortage), led by:', ul: topList },
        'Each HRSA score measures area-wide dental access across the county rather than any individual dental office.',
      ],
      [
        { lead: 'HRSA touches ' + n(h.counties_with_designation) + ' ' + sname + ' counties with dental shortage designations (0 to 26, higher means greater shortage), led by:', ul: topList },
        'Each HRSA shortage score measures area-wide dental access across the county rather than any single dental practice, from the HRSA Data Warehouse.',
      ],
      [
        { lead: 'Highest HRSA dental shortage scores in ' + sname + ' (' + n(h.counties_with_designation) + ' counties touched, 0 to 26 scale):', ul: topList },
        'A score describes area-wide dental supply rather than any individual office.',
      ]) : null,
    structuredItem('Where can I find lower-cost dental care in ' + sname + '?',
      [{
        lead: 'HRSA lists ' + n(h.facilities) + ' shortage-designated clinics or facilities in ' + sname + '; check lower-cost options in three steps:',
        ol: [
          'Start with community health centres and dental school clinics that charge on a sliding scale.',
          'Search your address in HRSA’s HPSA Find tool to locate designated clinics nearby.',
          'Call the office to confirm current fees and eligibility.',
        ],
      }]),
  ]);
}

function dentistryCityNextSteps(city) {
  const cc = readJson('city_content/dentistry/' + city.slug + '.json');
  const s = cc && cc.safety_net_access;
  if (!s) return [];
  const named = (k) => (Array.isArray(s[k]) ? s[k] : []).map((x) => String((x && x.name) || '').trim()).filter(Boolean);
  const free = named('free_low_cost'); const school = named('dental_school');
  const place = String(city.marketLabel || city.slug).split(',')[0].trim();
  return usable([
    free.length ? structuredItem('Where can I get lower-cost dental care in ' + place + '?',
      [{
        lead: 'Our ' + place + ' page lists ' + free.length + ' free or low-cost dental ' + plural(free.length, 'clinic', 'clinics') + ' researched from provider pages, including ' + free.slice(0, 2).join(' and ') + '; call ahead to confirm:',
        ul: [
          'Who qualifies for sliding-scale or reduced-fee care.',
          'What the initial visit costs and which documents to bring.',
          'How soon an appointment is open.',
        ],
      }],
      [{
        lead: 'Our ' + place + ' page lists ' + free.length + ' free or low-cost dental ' + plural(free.length, 'clinic', 'clinics') + ', including ' + free[0] + '; call ahead to confirm:',
        ul: [
          'Who qualifies for sliding-scale or reduced-fee care.',
          'What the initial visit costs and which documents to bring.',
          'How soon an appointment is open.',
        ],
      }]) : null,
    school.length ? structuredItem('Is there a dental school clinic in ' + place + '?',
      [{
        lead: 'Yes — our ' + place + ' page lists ' + school.slice(0, 2).join(' and ') + ', where supervised students treat patients during longer appointments; call ahead to check:',
        ul: [
          'Current teaching-clinic fees and payment rules.',
          'Screening-visit waitlists and scheduling.',
          'Which dental procedures the clinic accepts.',
        ],
      }],
      [{
        lead: 'Yes — our ' + place + ' page lists ' + school[0] + ', where supervised students treat patients during longer visits; call ahead to confirm:',
        ul: [
          'Current teaching-clinic fees and payment rules.',
          'Screening-visit waitlists and scheduling.',
          'Which dental procedures the clinic accepts.',
        ],
      }]) : null,
    structuredItem('What should I ask a ' + place + ' dental office before booking?',
      [{
        lead: 'Verify the dentist’s active licence in the state dental board lookup before paying a deposit in ' + place + ', and ask for a written plan showing:',
        ul: [
          'Procedure codes and itemized fees for each stage.',
          'Your total out-of-pocket fee after insurance or discount-plan coverage.',
          'What any required follow-up visits cost.',
        ],
      }]),
  ]);
}

// ---- USCIS medical ---------------------------------------------------------
function uscisStateHub(abbr, sname) {
  const doc = readJson('research/uscis_medical/field_office_states.json');
  const sj = doc && doc.states && doc.states[abbr];
  const offs = (sj && sj.field_offices) || [];
  if (!offs.length) return [];
  const main = offs[0];
  const bulletsFor = (cap) => [
    ...offs.slice(0, cap).map((o) => o.office_name + ': ' + n(o.zip_codes) + ' ZIP ' + plural(o.zip_codes, 'code', 'codes') + '.'),
    ...(offs.length > cap ? [(offs.length - cap) + ' more ' + plural(offs.length - cap, 'office', 'offices') + ' (' + n(offs.slice(cap).reduce((t, o) => t + o.zip_codes, 0)) + ' ZIP codes).'] : []),
  ];
  const q1 = offs.length === 1
    ? item('Which USCIS field offices serve ' + sname + '?',
      'All ' + n(sj.zip_codes) + ' ' + sname + ' ZIP codes are assigned to the ' + main.office_name + ' field office in the official USCIS field office ZIP code list.',
      'That assignment decides where green card interviews are scheduled rather than where medical exams happen.',
      'Your own USCIS appointment notice names the exact office for your case.')
    : structuredItem('Which USCIS field offices serve ' + sname + '?',
      [
        { lead: 'By ZIP code count, USCIS assigns ' + sname + '’s ' + n(sj.zip_codes) + ' ZIP codes across these interview field offices:', ul: bulletsFor(3) },
        'Assignments come from the official USCIS field office ZIP code list, which decides where interviews are scheduled; your own appointment notice names the office for your case.',
      ],
      [
        { lead: 'USCIS assigns ' + sname + '’s ' + n(sj.zip_codes) + ' ZIP codes across interview field offices:', ul: bulletsFor(3) },
        'Assignments come from the official USCIS field office ZIP code list; check your appointment notice for your case.',
      ],
      [
        { lead: 'USCIS assigns ' + sname + '’s ' + n(sj.zip_codes) + ' ZIP codes across field offices:', ul: bulletsFor(2) },
        'Assignments come from the official USCIS field office ZIP code list; check your appointment notice for your case.',
      ]);
  return usable([
    q1,
    item('Where is the ' + main.office_name + ' field office for ' + sname + ' applicants?',
      'The ' + main.office_name + ' field office is at ' + main.street + ', ' + main.office_city + ', ' + main.office_state + ' ' + main.office_zip + ', and covers ' + n(main.zip_codes) + ' ' + sname + ' ZIP codes.',
      'It holds interviews; it does not perform the immigration medical exam.',
      'Go only with an appointment notice from USCIS.',
      'Source: official USCIS field office ZIP code assignment list.'),
    structuredItem('Can I take the immigration medical exam anywhere in ' + sname + '?',
      [{
        lead: 'Yes — your field office does not limit which ' + sname + ' clinic you use, provided you follow three steps:',
        ol: [
          'Choose a USCIS-designated civil surgeon whom you book yourself.',
          'Confirm active designation in the official USCIS Find a Civil Surgeon tool before booking.',
          'Ask upfront what the quoted fee covers, including required labs and vaccines.',
        ],
      }]),
  ]);
}

function uscisCityNextSteps(city) {
  const fo = readJson('research/uscis_medical/field_office_assignments.json');
  const r = fo && fo.cities && fo.cities[city.slug];
  const o = r && r.field_offices && r.field_offices[0];
  const cc = readJson('city_content/uscis_medical/' + city.slug + '.json') || {};
  const place = String(city.marketLabel || city.slug).split(',')[0].trim();
  const table = cc.cost_comparison_table;
  const rows = ((table && table.rows) || []).filter((x) => x && x.label && x.cells && x.cells[0]);
  const listings = (cc.civil_surgeon_locator && cc.civil_surgeon_locator.listings) || [];
  const priceBullets = (k) => rows.slice(0, k).map((x) => x.label + ' near ' + place + ': ' + x.cells[0] + '.');
  const locBullets = listings.slice(0, 2).map((x) => x.practice + ' (' + x.address + ', ' + x.miles_from_center + ' miles).');
  const splitBullets = r && r.field_offices && r.field_offices.length > 1
    ? r.field_offices.map((x, idx) => (idx > 0 && idx === r.field_offices.length - 1 ? 'and ' : '') +
        n(x.zip_codes_assigned) + ' ' + plural(x.zip_codes_assigned, 'goes', 'go') + ' to the ' + x.office_name + ' field office' +
        (idx === r.field_offices.length - 1 ? '.' : ''))
    : [];
  const fieldOfficeItem = !o ? null : (r.field_offices.length > 1
    ? structuredItem('Which USCIS field office covers ' + place + '?',
      [
        { lead: 'USCIS splits ' + place + '’s ' + n(r.zip_codes_in_city) + ' ZIP codes across interview field offices (which do not perform medical exams):', ul: splitBullets },
        'Check your USCIS appointment notice, because it names the exact office for your case.',
      ],
      [
        { lead: 'Of ' + place + '’s ' + n(r.zip_codes_in_city) + ' ZIP codes in the USCIS interview assignment file:', ul: splitBullets },
        'Field offices hold interviews rather than medical exams; check your appointment notice for your case.',
      ])
    : item('Which USCIS field office covers ' + place + '?',
      'USCIS assigns ' + place + ' ZIP codes to the ' + o.office_name + ' field office; our record counts ' + n(r.zip_codes_in_city) + ' ZIP ' + plural(r.zip_codes_in_city, 'code', 'codes') + ' for the city.',
      'The field office holds interviews and does not perform the medical exam.',
      'Check your appointment notice, because it names the office for your case.'));
  return usable([
    rows.length >= 2 ? structuredItem('What do civil surgeons near ' + place + ' advertise for the exam?',
      [{
        lead: 'Published listings near ' + place + ' advertise these figures (not personal quotes; ask each ' + place + ' office for one all-in written total):',
        ul: priceBullets(4),
      }],
      [{
        lead: 'Advertised exam figures near ' + place + ' (ask each ' + place + ' office for an all-in total):',
        ul: priceBullets(3),
      }],
      [{
        lead: 'Published listings near ' + place + ' advertise these base figures (ask each ' + place + ' office for one all-in written quote before booking):',
        ul: priceBullets(2),
      }]) : null,
    listings.length >= 2 ? structuredItem('Which civil surgeons are nearest central ' + place + '?',
      [{
        lead: 'The official USCIS locator lists these practices nearest central ' + place + ' (not a ranking; search your own ' + place + ' ZIP code before booking):',
        ul: locBullets,
      }],
      [{
        lead: 'Nearest central ' + place + ' in the USCIS locator (not a ranking; verify by your ' + place + ' ZIP code):',
        ul: locBullets,
      }]) : null,
    fieldOfficeItem,
    structuredItem('Who can do my Form I-693 exam in ' + place + '?',
      [{
        lead: 'Only a USCIS-designated civil surgeon — not an undesignated primary-care doctor — can sign Form I-693 in ' + place + ':',
        ol: [
          'Search your ' + place + ' ZIP code in the official USCIS Find a Civil Surgeon tool.',
          'Confirm the individual doctor holds an active civil surgeon designation before booking.',
          'Book your appointment directly with that designated office.',
        ],
      }]),
    structuredItem('What should I take to ' + aOrAn(place) + ' civil surgeon?',
      [{
        lead: 'Prepare for your ' + place + ' civil surgeon appointment with these required records and fee checks:',
        ul: [
          'Government-issued photo identification and your current Form I-693.',
          'Vaccination records and any past tuberculosis testing or treatment records.',
          'An itemized quote covering the exam, lab tests, missing vaccines, and sealed-envelope turnaround.',
        ],
      }]),
  ]);
}

// ---- entry points -----------------------------------------------------------
const vkey = (v) => {
  const k = String(v || '').toLowerCase();
  if (k === 'pi' || k.includes('personal')) return 'pi';
  return k.includes('uscis') ? 'uscis' : k;
};

/** A state hub's questions. */
function stateHub(verticalKey, abbr, sname) {
  const vk = vkey(verticalKey); const ab = String(abbr || '').toUpperCase();
  if (vk === 'pi') return piStateHub(sname);
  if (vk === 'dentistry') return dentistryStateHub(ab, sname);
  if (vk === 'uscis') return uscisStateHub(ab, sname);
  if (CMS[vk]) return cmsStateQuestions(CMS[vk], sname);
  return [];
}

/** A state next-steps page's questions (personal injury builds the only ones). */
function stateNextSteps(verticalKey, sname) {
  return vkey(verticalKey) === 'pi' ? piStateNextSteps(sname) : [];
}

/** A city next-steps page's questions. */
function cityNextSteps(verticalKey, city) {
  const vk = vkey(verticalKey);
  if (!city || !city.slug) return [];
  if (senior.isSeniorLiving(verticalKey)) return senior.cityFaqItems(city, { nextSteps: true });
  if (vk === 'pi') return piCityNextSteps(city);
  if (vk === 'dentistry') return dentistryCityNextSteps(city);
  if (vk === 'uscis') return uscisCityNextSteps(city);
  if (CMS[vk]) {
    const states = readJson('us_states.json') || {};
    const sname = String(city.stateName || states[String(city.state || '').toUpperCase()] || '').trim();
    return sname ? cmsCityQuestions(CMS[vk], city, sname) : [];
  }
  return [];
}

/** The section for a page: '' when there are fewer than three answers. */
function renderDataFaqHtml(items, place, tag) {
  if (!items || items.length < MIN_ITEMS) return '';
  // A next-steps page places this inside its own <section>, so it is a <div>
  // there; a state hub rebuilds <main> from sections, so it is a <section>.
  const el = tag === 'div' ? 'div' : 'section';
  return '<' + el + ' class="' + (el === 'div' ? 'card' : 'section') + '" data-page-faq="true"><h2>What do people ask about ' + esc(place) + '?</h2><div class="faq-accordion">' +
    items.map((x) => '<details class="faq-item">\n<summary>' + esc(x.q) + '</summary>\n<div class="faq-answer">' + (x.html || ('<p>' + esc(x.a) + '</p>')) + '</div>\n</details>').join('\n') +
    '</div></' + el + '>';
}

module.exports = { stateHub, stateNextSteps, cityNextSteps, renderDataFaqHtml, MIN_ITEMS };
