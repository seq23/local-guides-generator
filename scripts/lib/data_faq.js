'use strict';
/**
 * The visible FAQ of the pages that had none: state hubs and next-steps pages
 * (Search Readiness b5 and q1, 27 Dec 2026). Three to six questions, each
 * answer 40-60 words, every figure read from the research files already in this
 * repo and each answer naming where the figure came from.
 *
 * A question with no data for the page is left out, and a page with fewer than
 * three answers gets no FAQ: nothing is padded with filler to reach the count.
 * The markup is the shared .faq-item card, so page_faq_schema.js writes the
 * FAQPage and page_speakable.js marks it without either knowing about this file.
 */
const fs = require('fs');
const path = require('path');
const senior = require('./senior_living');
const { faqAnswerHtml } = require('./faq_answer');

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

/** The sentences joined in order, adding the next only while the answer stays within 60 words. */
function answer(sentences) {
  let out = '';
  for (const s of sentences.filter(Boolean)) {
    const next = out ? out + ' ' + s : s;
    if (words(next) <= 60) out = next;
  }
  return words(out) >= 40 ? out : '';
}

const item = (q, ...sentences) => ({ q, a: answer(sentences) });
function checklist(q, sentences, intro, list) {
  const end = list.join(' ');
  const a = answer([...sentences, intro + ' ' + end]);
  return { q, a: a.endsWith(end) ? a : '', list };
}
const usable = (items) => {
  const out = items.filter((x) => x && x.a);
  return out.length >= MIN_ITEMS ? out.slice(0, 6) : [];
};

// ---- personal injury (NHTSA FARS) ----------------------------------------
function fars() { return readJson('research/pi/fars_city_fatal_crashes.json') || {}; }
const lawyerCheck = (sname) => 'Before signing with any firm, look the lawyer up in the official ' + sname + ' attorney licence and discipline records.';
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
  const roads = (s.top_trafficways || []).filter((r) => r && r[1] > 1).slice(0, 3).map(([name, k]) => name.replace(/\s+/g, ' ') + ' (' + k + ')').join(', ');
  return usable([
    item('How many people died in crashes in ' + sname + ' in ' + y1 + '?',
      n(s.deaths) + ' people died in ' + n(s.fatal_crashes) + ' fatal crashes in ' + sname + ' in ' + y1 + (p ? ', against ' + n(p.deaths) + ' deaths in ' + n(p.fatal_crashes) + ' crashes in ' + y0 : '') + '.',
      n(s.pedestrian_first_harmful_event) + ' of the ' + y1 + ' crashes began with a pedestrian being struck and ' + n(s.pedalcyclist_first_harmful_event) + ' with a cyclist.',
      FARS_LIMIT),
    roads ? item('Which ' + sname + ' roads had the most fatal crashes in ' + y1 + '?',
      'The roads with the most fatal crashes in ' + sname + ' in ' + y1 + ' were ' + roads + '.',
      s.top_month ? 'The worst month was ' + s.top_month[0] + ', with ' + n(s.top_month[1]) + ' fatal crashes.' : '',
      n(s.on_weekends) + ' fatal crashes fell on a Saturday or Sunday.',
      'The count comes from NHTSA FARS and ranks crashes, not how dangerous a road is per mile driven.') : null,
    pos ? item('How does ' + sname + ' compare with other states for fatal crashes?',
      sname + ' ranked ' + pos + ' of ' + ranked.length + ' by number of fatal crashes in ' + y1 + ', with ' + n(s.fatal_crashes) + ' in NHTSA FARS.',
      ranked[0] ? 'The highest count was ' + ranked[0][0] + ' with ' + n(ranked[0][1][y1].fatal_crashes) + '.' : '',
      n(s.in_dark_conditions) + ' of the ' + sname + ' crashes happened in the dark.',
      'A count is not a rate: states with more people and more miles driven record more crashes.') : null,
    item('How do I check a lawyer’s licence and discipline in ' + sname + '?',
      'Look the lawyer up in the official ' + sname + ' licensing and discipline lookup linked on this page; it shows current status and any public discipline.',
      'Search the individual lawyer as well as the firm, and note the date you checked.',
      'Fees and questions to ask a firm are covered in the personal injury guides.'),
  ]);
}

function piStateNextSteps(sname) {
  const { y1, y0, now: s, before: p } = piYears(fars().states && fars().states[sname]);
  if (!s) return [];
  return usable([
    item('What should I write down after a crash in ' + sname + '?',
      'Write down the date, the road, the light conditions, the insurance claim numbers and every medical and police record you have.',
      'Road and time matter: ' + n(s.in_dark_conditions) + ' of ' + sname + '’s ' + n(s.fatal_crashes) + ' fatal crashes in ' + y1 + ' happened in the dark (NHTSA FARS).',
      s.top_month ? 'The worst month was ' + s.top_month[0] + ', with ' + n(s.top_month[1]) + '.' : ''),
    item('How often are pedestrians and cyclists killed on ' + sname + ' roads?',
      'In ' + y1 + ', ' + n(s.pedestrian_first_harmful_event) + ' fatal crashes in ' + sname + ' began with a pedestrian being struck and ' + n(s.pedalcyclist_first_harmful_event) + ' with a cyclist, out of ' + n(s.fatal_crashes) + ' in all.',
      p ? 'In ' + y0 + ' the figures were ' + n(p.pedestrian_first_harmful_event) + ' and ' + n(p.pedalcyclist_first_harmful_event) + '.' : '',
      'The source is the NHTSA Fatality Analysis Reporting System.'),
    item('How do I check a ' + sname + ' lawyer before I sign?',
      lawyerCheck(sname),
      'Ask for the fee agreement in writing, including the percentage, any step-up if the case goes to trial, and who pays case expenses if nothing is recovered.',
      'Ask who will handle your file day to day.'),
  ]);
}

function piCityNextSteps(city) {
  const e = fars().cities && fars().cities[city.slug];
  if (!e) return [];
  const { y1, y0, now, before } = piYears(e.years);
  const c = now && now.city; const p = before && before.city; const county = now && now.county;
  if (!c || !c.fatal_crashes) return [];
  const place = String(city.city || city.marketLabel || '').split(',')[0].trim();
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
    checklist('What should I have ready before contacting a ' + place + ' injury lawyer?', [
      lawyerCheck(e.state),
      'Ask for the contingency fee percentage and the handling of case expenses in writing.',
    ], 'Have these ready:', ['Crash date and location.', 'Police report number.', 'Photographs.', 'Insurance claim numbers.', 'Medical records.']),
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
  const place = String(city.city || city.marketLabel || '').split(',')[0].trim();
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
  const top = (h.top_counties || []).slice(0, 3).map((c) => String(c.county).replace(/, [A-Z]{2}$/, '') + ' (' + c.max_score + ')').join(', ');
  return usable([
    item('How short of dentists is ' + sname + '?',
      'HRSA lists ' + n(h.designations) + ' dental shortage designations in ' + sname + ', covering about ' + n(Math.round(h.people_covered / 1000) * 1000) + ' people.',
      'It estimates ' + n(Math.round(h.dentists_needed)) + ' more full-time dentists are needed to remove them.',
      n(h.rural_or_partly_rural) + ' of the designations are rural or partly rural.',
      'The source is the dental health shortage file in the HRSA Data Warehouse.'),
    top ? item('Which ' + sname + ' counties have the highest dental shortage scores?',
      'The highest HRSA dental shortage scores in ' + sname + ' are in ' + top + '.',
      'Scores run from 0 to 26, and a higher score means a greater shortage.',
      n(h.counties_with_designation) + ' counties are touched by at least one designation.',
      'A score describes the area, not any one dental office.') : null,
    item('Where can I find lower-cost dental care in ' + sname + '?',
      'Start with community health centres and dental school clinics, which often charge on a sliding scale.',
      'HRSA lists ' + n(h.facilities) + ' clinics or facilities in ' + sname + ' with a dental shortage designation of their own.',
      'Use HRSA’s HPSA Find tool to check your address, then call to confirm fees and eligibility.'),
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
    free.length ? item('Where can I get lower-cost dental care in ' + place + '?',
      'Our ' + place + ' page lists ' + free.length + ' free or low-cost dental ' + plural(free.length, 'clinic', 'clinics') + ', including ' + free.slice(0, 2).join(' and ') + '.',
      'Each was researched from the provider’s own pages.',
      'Call first to confirm who qualifies, what the visit costs, which documents to bring and how soon an appointment is open.') : null,
    school.length ? item('Is there a dental school clinic in ' + place + '?',
      'Yes. Our ' + place + ' page lists ' + school.slice(0, 2).join(' and ') + '.',
      'Students treat patients under faculty supervision, so visits usually take longer than at a private office.',
      'Ask about current fees, waiting lists and which procedures the clinic accepts before you plan around it.') : null,
    item('What should I ask a ' + place + ' dental office before booking?',
      'Ask for an itemized written treatment plan with procedure codes, the total fee, what your insurance or discount plan covers and what follow-up visits cost.',
      'Verify the dentist’s active licence in the state dental board lookup before you pay a deposit.'),
  ]);
}

// ---- USCIS medical ---------------------------------------------------------
const CIVIL = 'Form I-693 must be completed by a USCIS-designated civil surgeon, whom you choose and book yourself.';
const LOCATOR = 'Confirm the doctor in the official USCIS Find a Civil Surgeon tool before you book.';

function uscisStateHub(abbr, sname) {
  const doc = readJson('research/uscis_medical/field_office_states.json');
  const sj = doc && doc.states && doc.states[abbr];
  const offs = (sj && sj.field_offices) || [];
  if (!offs.length) return [];
  const list = offs.slice(0, 3).map((o) => o.office_name + ' (' + n(o.zip_codes) + ')').join(', ');
  const main = offs[0];
  return usable([
    item('Which USCIS field offices serve ' + sname + '?',
      'By ZIP code count, ' + sname + '’s ' + n(sj.zip_codes) + ' ZIP codes are assigned to ' + list + (offs.length > 3 ? ' and ' + (offs.length - 3) + ' more' : '') + '.',
      'The assignment comes from the USCIS field office ZIP code list and decides where interviews are held.',
      'Your own appointment notice names the office for your case.'),
    item('Where is the ' + main.office_name + ' field office for ' + sname + ' applicants?',
      'The ' + main.office_name + ' field office is at ' + main.street + ', ' + main.office_city + ', ' + main.office_state + ' ' + main.office_zip + ', and covers ' + n(main.zip_codes) + ' ' + sname + ' ZIP codes.',
      'It holds interviews; it does not perform the immigration medical exam.',
      'Go only with an appointment notice from USCIS.'),
    item('Can I take the immigration medical exam anywhere in ' + sname + '?',
      CIVIL, 'Your field office does not limit which ' + sname + ' civil surgeon you use.', LOCATOR,
      'Ask what the quoted fee covers, including lab work and vaccines.'),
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
  return usable([
    rows.length >= 2 ? item('What do civil surgeons near ' + place + ' advertise for the exam?',
      rows.slice(0, 4).map((x) => x.label + ' near ' + place + ': ' + x.cells[0] + '.').join(' '),
      'These are advertised ' + place + ' prices, not quotes.',
      'Ask each ' + place + ' office for one all-in figure.') : null,
    listings.length >= 2 ? item('Which civil surgeons are nearest central ' + place + '?',
      'The USCIS locator lists ' + listings.slice(0, 2).map((x) => x.practice + ' (' + x.address + ', ' + x.miles_from_center + ' miles)').join(' and ') + ' among the nearest to central ' + place + '.',
      'Designations change, so search by your own ' + place + ' ZIP code before you book.',
      'This is not a ranking.') : null,
    o ? item('Which USCIS field office covers ' + place + '?',
      r.field_offices.length > 1
        ? 'USCIS splits ' + place + ': of its ' + n(r.zip_codes_in_city) + ' ZIP codes, ' + r.field_offices.map((x) => n(x.zip_codes_assigned) + ' go to the ' + x.office_name + ' field office').join(' and ') + '.'
        : 'USCIS assigns ' + place + ' ZIP codes to the ' + o.office_name + ' field office; our record counts ' + n(r.zip_codes_in_city) + ' ZIP ' + plural(r.zip_codes_in_city, 'code', 'codes') + ' for the city.',
      'The field office holds interviews and does not perform the medical exam.',
      'Check your appointment notice, because it names the office for your case.') : null,
    item('Who can do my Form I-693 exam in ' + place + '?',
      CIVIL, 'An ordinary primary-care doctor cannot sign the form unless USCIS has designated them.', LOCATOR,
      'Search by your ' + place + ' ZIP code.'),
    checklist('What should I take to a civil surgeon in ' + place + '?', [
      'Ask the ' + place + ' office which records to bring and when the sealed envelope will be ready. Request an itemized quote for the exam, lab work and any missing vaccines.',
    ], 'Bring these documents:', ['Government photo identification.', 'Vaccination records.', 'Current Form I-693.', 'Any records of past tuberculosis testing or treatment.']),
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
    items.map((x) => '<details class="faq-item">\n<summary>' + esc(x.q) + '</summary>\n<div class="faq-answer">' + faqAnswerHtml(x.a, x.list, esc) + '</div>\n</details>').join('\n') +
    '</div></' + el + '>';
}

module.exports = { stateHub, stateNextSteps, cityNextSteps, renderDataFaqHtml, MIN_ITEMS };
