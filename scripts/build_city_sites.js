/**
 * Render the active pack into a static site under dist/.
 *
 * Purpose:
 * - Convert pack configuration, guide data, listings data, templates, ad placements,
 *   and query-routing data into static city, guide, and global pages.
 *
 * Inputs:
 * - Active pack state from data/site.json.
 * - Structured data under data/, template files under templates/, and helper modules under scripts/.
 *
 * Outputs:
 * - Static HTML and site artifacts in dist/.
 *
 * Side effects:
 * - Rewrites dist/.
 * - Emits content that downstream scripts use for sitemap, llms.txt, redirects, and validation.
 *
 * Use this when:
 * - Building a single active pack after prepare_site.js has resolved site state.
 */

const { renderNextStepsAnswerHtml } = require('./lib/next_steps_answer.js');
const { faqAnswerHtml } = require("./lib/faq_answer");
const { addSpeakable } = require('./lib/page_speakable');
const { stateRoute, stateAbbrFromRoute, normalizeStateRoute } = require('./lib/state_routes');
const fs = require("fs");
const path = require("path");
const senior = require("./lib/senior_living");
const guideContent = require("./lib/guide_content");
const { isPageSource, readPage } = require("./lib/page_content");
const { renderGuideTopModule } = require("./lib/guide_top_module");
const seniorBinders = require("./lib/senior_binders");
const seniorFanout = require("./lib/senior_fanout");


function loadGuideAnswerShapeContract() {
  const fp = path.join(__dirname, "..", "data", "contracts", "guide_answer_shape_contract.json");
  try {
    if (fs.existsSync(fp)) {
      const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (raw && Array.isArray(raw.entries)) return raw.entries;
    }
  } catch (err) {
    console.warn("[guide-answer-shape-contract] failed to load contract:", err.message);
  }
  return [];
}

function buildGuideAnswerShapeMap() {
  const out = {};
  for (const entry of loadGuideAnswerShapeContract()) {
    if (!entry || !entry.route) continue;
    out[String(entry.route).replace(/^\/+|\/+$/g, '').toLowerCase()] = entry;
  }
  return out;
}

function loadGuideEnhancementRegistry() {
  const fp = path.join(__dirname, "..", "data", "contracts", "guide_enhancement_registry.json");
  try {
    if (fs.existsSync(fp)) {
      const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    }
  } catch (err) {
    console.warn("[guide-enhancement-registry] failed to load external registry:", err.message);
  }
  return {};
}

const sponsorship = require("./helpers/sponsorship");
const buyouts = require("./helpers/buyouts");
const cityRegistry = require("./helpers/city_registry");
const fanout = require("./helpers/fanout");
const searchBlocks = require("./search_intelligence/render_blocks");
const homeV2 = require("./lib/homepage_v2");
const neuroServices = require("./lib/neuro_services");
const piOffer = require("./lib/pi_offer");
const trtAffiliates = require("./lib/trt_affiliates");
const sponsorCatalog = require("./helpers/sponsor_catalog");
const { getPackSiteConfig, getPackKeyFromPageSet, PARENT_COMPANY, CONTACT_EMAIL } = require("./lib/pack_site_config");
const siteTerms = require("./lib/site_terms");
const entityGraph = require("./lib/entity_graph");
const internalQueryPolicy = require("./lib/internal_query_policy");
const siteLeadForm = require("./lib/site_lead_form");
const { brandedTitle, fitLength, DESC_MAX } = require("./lib/search_readiness_policy");
const { seatAnswerShape, selfContainedFirst } = require("./lib/answer_shape_seat");

const REPO_ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const OUT_DIR = path.join(REPO_ROOT, "dist");
const TEMPLATES_DIR = path.join(REPO_ROOT, "templates");

const SITE_PATH = path.join(DATA_DIR, "site.json");
const STATES_PATH = path.join(DATA_DIR, "states.json");
const BASE_CITIES_PATH = path.join(DATA_DIR, "cities.json");
const ADS_PATH = path.join(DATA_DIR, "ad_placements.json");
const CITY_CONTENT_DIR = path.join(DATA_DIR, "city_content");
const templateText = require("./lib/template_text");
const cityLocalFacts = require("./lib/city_local_facts");
const { linkNamedSources } = require("./lib/guide_source_links");
const { textOf, removeElements, elementRanges } = require("./lib/html_text");
const PI_STATE_ATTORNEY_SELECTION_DEFAULTS_PATH = path.join(DATA_DIR, "pi_state_attorney_selection_defaults.json");
const PI_CITY_ATTORNEY_SELECTION_OVERRIDES_PATH = path.join(DATA_DIR, "pi_city_attorney_selection_overrides.json");
const US_STATES_PATH = path.join(DATA_DIR, "us_states.json");

function readJsonIfExists(absPath, fallback) {
  try {
    if (fs.existsSync(absPath)) return JSON.parse(fs.readFileSync(absPath, "utf8"));
  } catch (err) {
    console.warn("[json-load] failed to load " + absPath + ":", err.message);
  }
  return fallback;
}

const PI_STATE_ATTORNEY_SELECTION_DEFAULTS = readJsonIfExists(PI_STATE_ATTORNEY_SELECTION_DEFAULTS_PATH, { states: {} });
const PI_CITY_ATTORNEY_SELECTION_OVERRIDES = readJsonIfExists(PI_CITY_ATTORNEY_SELECTION_OVERRIDES_PATH, { cities: {} });
const US_STATES_LOOKUP = readJsonIfExists(US_STATES_PATH, {});

function stateNameFromAbbr(abbr) {
  const key = String(abbr || '').toUpperCase();
  return US_STATES_LOOKUP[key] || key;
}

function getPiStateAttorneyDefault(abbr) {
  const key = String(abbr || '').toUpperCase();
  return (PI_STATE_ATTORNEY_SELECTION_DEFAULTS.states || {})[key] || null;
}

function getPiCityAttorneyOverride(slug) {
  return (PI_CITY_ATTORNEY_SELECTION_OVERRIDES.cities || {})[String(slug || '')] || null;
}


const BUILD_ISO = new Date().toISOString();

const COVERAGE_TARGETS_PATH = path.join(DATA_DIR, "research", "coverage", "coverage_targets.csv");
const SHARED_CITY_REGISTRY_PATH = path.join(DATA_DIR, "research", "shared", "us_city_registry.csv");
const COVERAGE_PROMOTED_PATH = path.join(DATA_DIR, "research", "coverage", "coverage_promoted.csv");
const COVERAGE_RUNTIME_SUPPORT_PATH = path.join(DATA_DIR, "research", "coverage", "coverage_runtime_support.csv");


function readJsonSafe(fp, fallback) {
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function buildAdminStatusData(pageSet, verticalKey, cities) {
  const registry = sponsorship.loadSponsorshipsSafe(REPO_ROOT) || {};
  const liveBuyouts = buyouts.loadBuyouts(REPO_ROOT) || [];
  const stateCfg = registry.statewide_buyout || {};
  const cityReservations = registry.cities || {};
  const stateBuyouts = registry.state_buyouts || {};
  const verticalBuyouts = registry.vertical_buyouts || {};
  const activeVerticalRuntime = (liveBuyouts || []).find((b) => b && b.live === true && b.scope === 'vertical' && Array.isArray(b.targets) && b.targets.some((t) => String(t).toLowerCase() === 'all') && (!b.verticalKey || b.verticalKey === verticalKey)) || null;
  const verticalOwnership = verticalBuyouts[String(verticalKey || '')] || null;
  const reservedCitySet = new Set(Object.keys(cityReservations).map((s) => String(s).trim().toLowerCase()));
  const coveredCities = (cities || []).map((c) => ({ slug: String(c.slug || '').toLowerCase(), label: String(c.marketLabel || c.slug || ''), state: String(c.state || '').toUpperCase() }));
  const freeCities = coveredCities.filter((c) => !reservedCitySet.has(c.slug));
  const byState = new Map();
  for (const c of coveredCities) {
    const key = String(c.state || '').toUpperCase();
    if (!byState.has(key)) byState.set(key, []);
    byState.get(key).push(c);
  }
  const activeStateRows = Object.entries(stateBuyouts).map(([abbr, rec]) => {
    const baseCities = Array.isArray(rec && rec.cities_included) ? rec.cities_included : [];
    const extraCities = Array.isArray(rec && rec.extra_cities) ? rec.extra_cities : [];
    const covered = byState.get(String(abbr).toUpperCase()) || [];
    const missing = baseCities.concat(extraCities).filter((slug) => !covered.some((row) => row.slug === String(slug).toLowerCase()));
    return {
      state: String(abbr).toUpperCase(),
      sponsor: String((rec && (rec.sponsor_name || rec.sponsor_slug)) || '—'),
      baseCities,
      extraCities,
      included: baseCities.concat(extraCities),
      missing,
      leadTarget: String((rec && rec.lead_target) || ''),
      live: rec && rec.live === true
    };
  });
  const templatePath = path.join(REPO_ROOT, 'data', 'templates', 'city_request.template.json');
  let requestTemplate = { requests: [] };
  try { requestTemplate = JSON.parse(fs.readFileSync(templatePath, 'utf8')); } catch {}
  return {
    pageSetFile: String((pageSet && pageSet.pageSetFile) || ''),
    cityLimit: Number(stateCfg.base_city_limit || 10),
    extraCityPolicy: String(stateCfg.extra_city_policy || 'unlimited_with_explicit_declaration'),
    extraCityPricing: String(stateCfg.extra_city_pricing || 'contract_required'),
    coveredCities,
    freeCities,
    reservedCitySet,
    cityReservations,
    activeStateRows,
    verticalOwnership,
    activeVerticalRuntime,
    verticalKey: String(verticalKey || ''),
    requestTemplateCount: Array.isArray(requestTemplate.requests) ? requestTemplate.requests.length : 0
  };
}

function buildAdminStatusCardsHtml(admin) {
  const cards = [
    ['Active vertical buyout', admin.activeVerticalRuntime ? 'Yes' : 'No'],
    ['Vertical ownership record', admin.verticalOwnership ? 'Present' : 'None'],
    ['Reserved city count', String(admin.reservedCitySet.size)],
    ['Free city count', String(admin.freeCities.length)],
    ['Base city limit', String(admin.cityLimit)],
    ['Extra city policy', admin.extraCityPolicy || 'unlimited_with_explicit_declaration'],
    ['Template requests loaded', String(admin.requestTemplateCount || 0)]
  ];
  return '<div class="admin-grid" data-admin-status-cards="true">' + cards.map(([k,v]) => '<div class="admin-card"><p class="admin-mini">'+escapeHtml(k)+'</p><p><strong>'+escapeHtml(v)+'</strong></p></div>').join('') + '</div>';
}

function buildAdminProductSummaryHtml() {
  return '<div class="admin-grid" data-admin-product-summary="true">'
    + '<div class="admin-card"><h3>City Buyout</h3><p>One city page. Sponsor owns the CTA layer and lead routing for that city.</p><p class="admin-mini">Use data/buyouts.json to make it live.</p></div>'
    + '<div class="admin-card"><h3>State Buyout</h3><p>One state page. Sponsor owns the CTA layer and lead routing for that state.</p><p class="admin-mini">CTA above the directory becomes the sponsor feature surface when enabled.</p></div>'
    + '<div class="admin-card"><h3>Vertical Buyout</h3><p>Homepage + guides + up to 10 cities + corresponding states.</p><p class="admin-mini">Additional cities can be added as extras. PI excludes city pages.</p></div>'
    + '</div>';
}

function buildAdminInventoryTableHtml(admin) {
  const cityRows = admin.coveredCities.slice().sort((a,b)=>a.label.localeCompare(b.label)).map((c)=>{
    const rec = admin.cityReservations[c.slug] || null;
    const status = rec ? 'Taken' : 'Free';
    const sponsor = rec ? String(rec.sponsor_name || rec.sponsor_slug || 'Reserved') : '—';
    return '<tr><td>'+escapeHtml(c.label)+'</td><td>'+escapeHtml(status)+'</td><td>'+escapeHtml(sponsor)+'</td></tr>';
  }).join('');
  const stateRows = admin.activeStateRows.length ? admin.activeStateRows.map((r)=>{
    const included = (r.included || []).map((s)=>escapeHtml(String(s))).join(', ') || '—';
    return '<tr><td>'+escapeHtml(r.state)+'</td><td>'+escapeHtml(r.sponsor)+'</td><td data-admin-statewide-counter="true">'+escapeHtml(String((r.baseCities||[]).length))+' / '+escapeHtml(String(admin.cityLimit))+' base<br><span class="admin-mini">'+escapeHtml(String((r.extraCities||[]).length))+' extra</span></td><td>'+included+(r.missing && r.missing.length ? '<br><span class="admin-mini">Missing in pack: '+escapeHtml(r.missing.join(', '))+'</span>' : '')+'</td></tr>';
  }).join('') : '<tr><td colspan="4">No statewide buyouts configured.</td></tr>';
  return '<div class="admin-grid">'
    + '<div class="admin-card"><h3>City availability</h3><table class="admin-table" data-admin-city-table="true"><thead><tr><th>City</th><th>Status</th><th>Sponsor</th></tr></thead><tbody>'+cityRows+'</tbody></table></div>'
    + '<div class="admin-card" data-admin-statewide-counter="true"><h3>Statewide buyouts</h3><table class="admin-table" data-admin-state-table="true"><thead><tr><th>State</th><th>Sponsor</th><th>Base / extra</th><th>City list</th></tr></thead><tbody>'+stateRows+'</tbody></table></div>'
    + '</div>';
}

function buildAdminCtaStatusHtml(admin) {
  const verticalLead = admin.verticalOwnership ? String(admin.verticalOwnership.lead_target || '') : '';
  const state = admin.activeVerticalRuntime ? 'Live vertical buyout runtime record found.' : 'No live vertical buyout runtime record.';
  const lead = verticalLead ? ('Lead target configured: ' + verticalLead) : 'Lead target missing or not configured.';
  return '<div class="admin-grid" data-admin-cta-status="true">'
    + '<div class="admin-card"><h3>CTA ownership rule</h3><p>When bought out, the CTA layer routes to the active sponsor while public paths stay stable.</p></div>'
    + '<div class="admin-card"><h3>Runtime status</h3><p>'+escapeHtml(state)+'</p><p class="admin-mini">'+escapeHtml(lead)+'</p></div>'
    + '<div class="admin-card"><h3>Directory CTA rule</h3><p>If a page has a directory, the CTA block directly above it becomes the sponsor feature surface when directory takeover is enabled.</p></div>'
    + '</div>';
}

function buildAdminActivationChecklistHtml() {
  const items = [
    'Check /admin to confirm what is free vs taken.',
    'Choose product: City Buyout, State Buyout, or Vertical Buyout.',
    'Create or update the sponsor record under data/sponsor_intake/sponsors/<slug>/.',
    'Drop logo, hero image, and directory CTA image into the sponsor assets folder.',
    'Update data/buyouts.json only when the sponsor should be live at runtime.',
    'Rebuild and run validation.',
    'Click-audit /for-providers/, /next-steps/, /request-assistance/, and all affected pages.'
  ];
  return '<ol data-admin-activation-checklist="true">' + items.map((i)=>'<li>'+escapeHtml(i)+'</li>').join('') + '</ol><p class="admin-note">Runbooks: <a href="https://github.com/seq23/local-guides-generator/blob/main/docs/SPONSOR_ACTIVATION_RUNBOOK.md" target="_blank" rel="noopener">Sponsor Activation</a> · <a href="https://github.com/seq23/local-guides-generator/blob/main/docs/HEAD_VA_OPERATIONS_RUNBOOK.md" target="_blank" rel="noopener">Head VA Operations</a> · <a href="https://github.com/seq23/local-guides-generator/blob/main/docs/VA_QUICK_SOP.md" target="_blank" rel="noopener">VA Quick SOP</a></p>';
}

function buildAdminRedFlagsHtml(admin) {
  const items = [
    'Do not treat this page as secure authentication.',
    'Do not sell homepage or guide coverage under anything except a Vertical Buyout.',
    'Do not exceed the vertical included-city limit of ' + String(admin.cityLimit) + ' cities without explicit extras.',
    'Do not override an already reserved market silently.',
    'Do not activate CTA takeover without a sponsor record and lead email.'
  ];
  return '<ul data-admin-red-flags="true">' + items.map((i)=>'<li>'+escapeHtml(i)+'</li>').join('') + '</ul>';
}

function buildAdminCityRequestGuideHtml(admin) {
  return '<div data-admin-city-request-guide="true">'
    + '<p><strong>Missing cities?</strong> Use <code>data/templates/city_request.template.json</code> and run <code>node scripts/scaffold_city_from_request.js data/templates/city_request.template.json --apply</code>.</p>'
    + '<p class="admin-note">The scaffold script adds the city to the pack city file, creates placeholder city content, and leaves a clear marker for follow-up edits before production use.</p>'
    + '<p class="admin-note">Then update <code>data/buyouts.json</code> if the new city belongs to a live city, state, or vertical buyout.</p>'
    + '<p class="admin-note">Head VA can also use GitHub → Actions → <strong>Add City Request</strong> to generate a PR from structured inputs instead of using the local terminal path.</p>'
    + '</div>';
}

function parseCsvRows(text) {
  const lines = String(text || "").split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const headers = lines[0].split(',').map((v) => v.trim());
  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    const row = {};
    headers.forEach((header, idx) => {
      row[header] = String(parts[idx] || '').trim();
    });
    return row;
  });
}

function loadCoveragePlanningMeta() {
  const meta = {
    phase2Planning: {
      coverageTargetsPresent: fs.existsSync(COVERAGE_TARGETS_PATH),
      sharedCityRegistryPresent: fs.existsSync(SHARED_CITY_REGISTRY_PATH),
      scopedVerticals: [],
      targetRows: 0,
      sharedRegistryRows: 0
    }
  };

  if (meta.phase2Planning.coverageTargetsPresent) {
    try {
      const rows = parseCsvRows(fs.readFileSync(COVERAGE_TARGETS_PATH, 'utf8'));
      const verticals = Array.from(new Set(rows.map((row) => row.vertical).filter(Boolean))).sort();
      meta.phase2Planning.scopedVerticals = verticals;
      meta.phase2Planning.targetRows = rows.length;
    } catch (err) {
      meta.phase2Planning.coverageTargetsError = err.message;
    }
  }

  if (meta.phase2Planning.sharedCityRegistryPresent) {
    try {
      const rows = parseCsvRows(fs.readFileSync(SHARED_CITY_REGISTRY_PATH, 'utf8'));
      meta.phase2Planning.sharedRegistryRows = rows.length;
    } catch (err) {
      meta.phase2Planning.sharedCityRegistryError = err.message;
    }
  }

  return meta;
}

// Canonical city disclosure block (Appendix L — Canonical City Page Skeleton)
// Source of truth: LISTINGS-TBS-MASTER-INDEX-v2.1-corrected.pdf
function renderCityDisclosureHtml() {
  return (
    '<section class="disclaimer" data-city-disclosure="true">' +
    '<p><strong>Educational only.</strong> This site provides general information and decision-support checklists. It is not legal, medical, or professional advice.</p>' +
    '<p><strong>No endorsements.</strong> We do not recommend or rank providers. Advertising is clearly labeled and separated from editorial content.</p>' +
    '</section>'
  );
}

function ensureCityDisclosure(html) {
  const out = String(html || "");
  if (out.includes('data-city-disclosure="true"')) return out;
  if (out.includes('%%CITY_DISCLOSURE%%')) {
    return out.split('%%CITY_DISCLOSURE%%').join(renderCityDisclosureHtml());
  }
  // If template does not include the token, append the canonical disclosure at the end.
  return out + "\n\n" + renderCityDisclosureHtml() + "\n";
}

function stripCityDisclosureBlocks(html) {
  let out = String(html || "");
  // Remove canonical disclosure block if it exists in main content.
  out = out.replace(/\s*<section class=\"disclaimer\"[^>]*data-city-disclosure=\"true\"[\s\S]*?<\/section>\s*/g, '\n');
  out = out.replace(/\s*%%CITY_DISCLOSURE%%\s*/g, '\n');
  return out;
}

function loadPageContracts() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'page_contracts.json'), 'utf8'));
  } catch (_) {
    return {};
  }
}

function shouldRenderDeterministicNextSteps(pageSet, opts) {
  if (!packHasNextStepsRoute(pageSet)) return false;
  const contracts = loadPageContracts();
  const conf = contracts && contracts.next_steps_required ? contracts.next_steps_required : {};
  const pageType = String((opts && opts.pageType) || '').trim();
  const route = String((opts && opts.route) || '/').trim();
  const routeNorm = route === '/' ? '/' : ('/' + route.replace(/^\/+|\/+$/g, '') + '/');
  const pageTypes = Array.isArray(conf.page_types) ? conf.page_types : [];
  const globalRoutes = new Set(Array.isArray(conf.global_routes) ? conf.global_routes : []);
  const keywords = Array.isArray(conf.guide_route_keywords) ? conf.guide_route_keywords : [];
  if (pageTypes.includes(pageType)) return true;
  if (globalRoutes.has(routeNorm)) return true;
  if (pageType === 'global' && /^\/guides\/.+\/$/.test(routeNorm)) {
    return keywords.some((kw) => routeNorm.includes(String(kw).toLowerCase()));
  }
  return false;
}


function readJson(p) {
  // A page source loses its internal notes, comments and editing marks here (lib/page_content.js).
  return isPageSource(p) ? readPage(p) : JSON.parse(fs.readFileSync(p, "utf8"));
}
// Cloudflare's Scrape Shield "Email Address Obfuscation" rewrites every
// <a href="mailto:..."> it finds at the edge into
// /cdn-cgi/l/email-protection#<hex>, and that path answers 404. Confirmed on
// all five live domains 2026-09-03. Because the contact address sits in the
// shared footer, that put one link to a 404 on EVERY page of every pack --
// which is precisely Ahrefs' "Page has links to broken page" count:
// theaccidentguides 275 of 276 crawlable pages, uscisexam 189 of 190,
// hormonesivhair 225, neuroevalguides 206.
//
// Cloudflare skips any markup fenced by <!--email_off--> ... <!--/email_off-->.
// Applying it at the single write choke point rather than at ~600 call sites
// (footer partial, for-providers CTAs, next-steps hubs, JSON page content)
// means no rendered mailto can be added later that misses the fence.
const EMAIL_OFF_OPEN = '<!--email_off-->';
const EMAIL_OFF_CLOSE = '<!--/email_off-->';
const MAILTO_ANCHOR_RE = /<a\b[^>]*\bhref=["']mailto:[^"']*["'][^>]*>[\s\S]*?<\/a>/gi;

// Cloudflare obfuscates a bare address in page TEXT too, not only mailto
// anchors: "by email to someone@clinic.org" in a listing became
// <a href="/cdn-cgi/l/email-protection"> on dentistryguides, thedentistryguides
// and uscisexam (portfolio dead-link audit, 16 Oct 2026). So every address in a
// text node is fenced as well. <script>/<style> bodies and tag attributes are
// left alone (a comment inside JSON-LD or an attribute would corrupt it, and
// Cloudflare does not rewrite those).
const TEXT_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const RAW_BLOCK_OR_TAG_RE = /(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]*>)/i;

function fenceTextEmails(html) {
  return html
    .split(RAW_BLOCK_OR_TAG_RE)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(TEXT_EMAIL_RE, (m) => EMAIL_OFF_OPEN + m + EMAIL_OFF_CLOSE)))
    .join('');
}

function fenceMailtoAnchors(html) {
  const s = String(html || '');
  if (!s.includes('@')) return s;
  // Split on existing fences so an already-fenced anchor is never double-wrapped.
  const parts = s.split(/(<!--email_off-->[\s\S]*?<!--\/email_off-->)/i);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part;
      // Anchors first (whole <a>...</a> fenced, so its text address is inside
      // that fence), then any address left bare in text between fences.
      const segs = part.replace(MAILTO_ANCHOR_RE, (m) => EMAIL_OFF_OPEN + m + EMAIL_OFF_CLOSE)
        .split(/(<!--email_off-->[\s\S]*?<!--\/email_off-->)/i);
      return segs.map((seg, j) => (j % 2 === 1 ? seg : fenceTextEmails(seg))).join('');
    })
    .join('');
}

// Every page a pack writes must be reachable by a clean (query-free) link.
// Ahrefs (14 Oct 2026) found every /<city>/next-steps/ and PI
// /states/<ST>/next-steps/ page linked only through ?src=...&intent=...
// tracked CTAs, which a crawler treats as different URLs, so the canonical page
// had zero inbound links (theaccidentguides 50, uscisexam 36); senior-living's
// /states/<ST>/ pages had no inbound link at all. This pass runs after every
// page is written and gives each child page a plain link from its parent:
//   <dir>/next-steps/   <- <dir>/          (city, hospital and PI state pages)
//   states/<ST>/        <- <city>-<st>/     (city pages whose slug ends in -st)
// The tracked CTAs stay (attribution); this adds the crawlable path. The root
// home page is never edited here. link_audit.js fails the build on any sitemap
// page still lacking a clean inbound link.
function cleanLinksTo(html, target) {
  const esc = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('href=["\']' + esc + '(?:#[^"\']*)?["\']').test(html);
}

function pageHeading(html) {
  const m = String(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? textOf(m[1], { sep: '', decode: false }) : '';
}

function addRelatedLink(parentFile, target, label) {
  const html = fs.readFileSync(parentFile, 'utf8');
  if (cleanLinksTo(html, target)) return false;
  const item = '<p><a href="' + escapeHtml(target) + '">' + escapeHtml(label) + '</a></p>';
  const navOpen = '<nav class="related-pages" aria-label="Related pages" data-related-page-link="true">';
  const link = navOpen + item + '</nav>';
  let out;
  // One "Related pages" block per page: later links join the first one.
  const at = html.indexOf(navOpen);
  const close = at >= 0 ? html.indexOf('</nav>', at) : -1;
  if (close >= 0) out = html.slice(0, close) + item + html.slice(close);
  else if (/<\/main>/i.test(html)) out = html.replace(/<\/main>/i, link + '</main>');
  else if (/<footer\b/i.test(html)) out = html.replace(/<footer\b/i, link + '<footer');
  else return false;
  writeFileEnsured(parentFile, out);
  return true;
}

// Every page of a publication (all six are YMYL: medical, legal, care) says who
// stands behind it: a consented named reviewer from data/entity/<pack>/
// reviewers.json, or - while that ships empty - the honest "editorial desk; how
// we verify" line linking /editorial-policy/ (scripts/lib/entity_graph.js).
// Seated as the last step of the render, before </main>, because several
// renderers rewrite the page body after the base template is filled; a byline
// placed in the template did not survive on the city pages. Pages with their
// own trust line (the homepage's "Reviewed by ... Editorial Team") keep theirs.
// scripts/lib/lastmod_ledger.js strips this exact line before hashing, so
// seating it does not restamp freshness dates. Guarded by
// scripts/validation/entity_graph_contract.js.
function seatEditorialBylines(outDir) {
  const packKey = getPackKeyFromPageSet(process.env.PAGE_SET_FILE || "");
  const byline = packKey ? entityGraph.bylineHtml(packKey) : '';
  if (!byline) return 0;
  let seated = 0;
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (ent.name !== 'index.html') continue;
      const html = fs.readFileSync(p, 'utf8');
      if (!/<main id="main-content"/.test(html) || /data-page-byline=/.test(html) || /data-home-trust-line="true"/.test(html)) continue;
      const at = html.lastIndexOf('</main>');
      if (at < 0) continue;
      writeFileEnsured(p, html.slice(0, at) + byline + html.slice(at));
      seated += 1;
    }
  })(outDir);
  if (seated === 0) throw new Error('editorial byline: seated on zero pages - nothing rendered a <main id="main-content">');
  console.log(`seatEditorialBylines: ${seated} page(s)`);
  return seated;
}

function linkOrphanChildPages(outDir) {
  let added = 0;
  for (const ent of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dir = ent.name;
    const parent = path.join(outDir, dir, 'index.html');
    const ns = path.join(outDir, dir, 'next-steps', 'index.html');
    if (fs.existsSync(parent) && fs.existsSync(ns)) {
      const h = pageHeading(fs.readFileSync(ns, 'utf8')) || 'Next steps';
      if (addRelatedLink(parent, '/' + dir + '/next-steps/', h)) added += 1;
    }
    const st = (dir.match(/-([a-z]{2})$/) || [])[1];
    const stateFile = st ? path.join(outDir, stateRoute(st), 'index.html') : '';
    if (st && fs.existsSync(parent) && fs.existsSync(stateFile)) {
      const h = pageHeading(fs.readFileSync(stateFile, 'utf8')) || st.toUpperCase();
      if (addRelatedLink(parent, '/' + stateRoute(st) + '/', h)) added += 1;
    }
  }
  const statesDir = path.join(outDir, 'states');
  if (fs.existsSync(statesDir)) {
    for (const ent of fs.readdirSync(statesDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const parent = path.join(statesDir, ent.name, 'index.html');
      const ns = path.join(statesDir, ent.name, 'next-steps', 'index.html');
      if (fs.existsSync(parent) && fs.existsSync(ns)) {
        const h = pageHeading(fs.readFileSync(ns, 'utf8')) || 'Next steps';
        if (addRelatedLink(parent, '/states/' + ent.name + '/next-steps/', h)) added += 1;
      }
    }
  }
  // Second inbound link. Ahrefs (14 Oct 2026) flagged 126 uscisexam and 128
  // theaccidentguides pages with only one dofollow inbound link: each next-steps
  // page was reachable from its own parent alone, and PI city pages from their
  // state hub alone. Each gets a second contextual link from a different page:
  //   <dir>/                 <- <dir>/next-steps/      (back to the guide it continues)
  //   <city>-<st>/next-steps/ <- states/<ST>/          (the state hub lists its cities' next steps)
  //   states/<ST>/next-steps/ <- <city>-<st>/next-steps/ (city next steps up to the state's)
  //   states/<ST>/            <- <city>-<st>/next-steps/ (and up to the state hub)
  // link_audit.js fails the build on an indexable sitemap page with fewer than
  // two inbound links from different indexable pages.
  let second = 0;
  const cityDirs = fs.readdirSync(outDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(outDir, e.name, 'index.html')) && fs.existsSync(path.join(outDir, e.name, 'next-steps', 'index.html')))
    .map((e) => e.name);
  for (const dir of cityDirs) {
    const parent = path.join(outDir, dir, 'index.html');
    const ns = path.join(outDir, dir, 'next-steps', 'index.html');
    const parentHtml = fs.readFileSync(parent, 'utf8');
    const ph = pageHeading(parentHtml);
    // A template-fallback city page is noindexed after the build; never link it.
    const parentIndexable = !require('./apply_robots_policy').TEMPLATE_FALLBACK_MARKER.test(parentHtml);
    if (ph && parentIndexable && addRelatedLink(ns, '/' + dir + '/', ph)) second += 1;
    const st = (dir.match(/-([a-z]{2})$/) || [])[1];
    if (!st) continue;
    const stateFile = path.join(outDir, stateRoute(st), 'index.html');
    const nsLabel = pageHeading(fs.readFileSync(ns, 'utf8'));
    if (nsLabel && fs.existsSync(stateFile) && addRelatedLink(stateFile, '/' + dir + '/next-steps/', nsLabel)) second += 1;
    // Up to the state hub: the indexable path to a state whose city pages are
    // noindex template fallbacks (dentistry: 12 state hubs linked from the home page alone).
    const stateLabel = fs.existsSync(stateFile) && pageHeading(fs.readFileSync(stateFile, 'utf8'));
    if (stateLabel && addRelatedLink(ns, '/' + stateRoute(st) + '/', stateLabel)) second += 1;
    const stateNs = path.join(outDir, stateRoute(st, 'next-steps'), 'index.html');
    const stateNsLabel = fs.existsSync(stateNs) && pageHeading(fs.readFileSync(stateNs, 'utf8'));
    if (stateNsLabel && addRelatedLink(ns, '/' + stateRoute(st, 'next-steps') + '/', stateNsLabel)) second += 1;
  }
  if (fs.existsSync(statesDir)) {
    for (const ent of fs.readdirSync(statesDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const parent = path.join(statesDir, ent.name, 'index.html');
      const ns = path.join(statesDir, ent.name, 'next-steps', 'index.html');
      if (!fs.existsSync(parent) || !fs.existsSync(ns)) continue;
      const ph = pageHeading(fs.readFileSync(parent, 'utf8'));
      if (ph && addRelatedLink(ns, '/states/' + ent.name + '/', ph)) second += 1;
    }
  }
  // A state hub kept only as the 301 target of folded city pages has no city of
  // its own to link up to it; the site-wide next-steps hub is its second link.
  const globalNs = path.join(outDir, 'next-steps', 'index.html');
  if (fs.existsSync(statesDir) && fs.existsSync(globalNs)) {
    for (const ent of fs.readdirSync(statesDir, { withFileTypes: true })) {
      const parent = path.join(statesDir, ent.name, 'index.html');
      if (!ent.isDirectory() || !fs.existsSync(parent)) continue;
      if (cityDirs.some((d) => d.endsWith('-' + ent.name.toLowerCase()))) continue;
      const ph = pageHeading(fs.readFileSync(parent, 'utf8'));
      if (ph && addRelatedLink(globalNs, '/states/' + ent.name + '/', ph)) second += 1;
    }
  }
  // Guides: a guide reachable only from the /guides/ hub gets a second link
  // from the sibling guide whose slug shares the most topic words with it (the
  // closest related guide), never from a hub or footer list.
  second += linkThinGuidesFromClosestSibling(outDir);
  second += linkThinCityNextStepsFromSiblings(outDir);
  console.log(`linkOrphanChildPages: added ${added} clean parent->child link(s), ${second} second-inbound link(s)`);
}

const GUIDE_SLUG_STOPWORDS = new Set(['a', 'an', 'and', 'the', 'of', 'to', 'for', 'in', 'on', 'vs', 'or', 'is', 'it', 'what', 'how', 'when', 'why', 'who', 'are', 'do', 'does', 'your', 'you', 'after', 'with', 'near', 'me', 'guide', 'explained', 'overview']);
function slugWords(slug) {
  return new Set(String(slug).split('-').filter((w) => w && !GUIDE_SLUG_STOPWORDS.has(w)));
}

// Indexable pages (no meta robots noindex) that link to each page with a clean
// <a href>, keyed "/a/b/". Script bodies are skipped: a crawler does not follow them.
function cleanInboundSources(outDir) {
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name === 'index.html') files.push(p);
    }
  })(outDir);
  const sources = new Map();
  // apply_robots_policy.js runs after this build and noindexes operator routes
  // and template-fallback city pages; count those as non-indexable already.
  const robots = require('./apply_robots_policy');
  const noindexRoutes = robots.noindexRoutesForPack();
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    if (/<meta\b[^>]*name=["']robots["'][^>]*noindex/i.test(html)) continue;
    if (robots.TEMPLATE_FALLBACK_MARKER.test(html) || noindexRoutes.has(robots.routeFor(outDir, f))) continue;
    const self = '/' + path.relative(outDir, path.dirname(f)).split(path.sep).join('/') + '/';
    const body = removeElements(html, 'script');
    for (const m of body.matchAll(/<a\b[^>]*?\bhref=["'](\/(?!\/)[^"'?#]*)["']/gi)) {
      let t = m[1];
      if (!t.endsWith('/') && !/\.[a-z0-9]{2,12}$/i.test(t)) t += '/';
      if (t === self.replace(/^\/\/$/, '/')) continue;
      if (!sources.has(t)) sources.set(t, new Set());
      sources.get(t).add(self === '//' ? '/' : self);
    }
  }
  return sources;
}

// A city's next-steps page whose own city page is noindex,nofollow (a template
// fallback city: scripts/apply_robots_policy.js) is linked by its state hub
// alone (and senior-living hospital next-steps by their hospital page alone).
// Its second link comes from the next-steps page of another city in the same
// state, or another hospital (the next one alphabetically, wrapping), else from
// the /next-steps/ hub when the group has no other page.
function linkThinCityNextStepsFromSiblings(outDir) {
  const sources = cleanInboundSources(outDir);
  const byState = new Map();
  for (const e of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (!e.isDirectory() || ['states', 'guides', 'next-steps'].includes(e.name)) continue;
    // Group by state suffix; pages anchored on a place that is not a city
    // (senior-living hospital pages) form their own group.
    const st = (e.name.match(/-([a-z]{2})$/) || [])[1] || '';
    if (!fs.existsSync(path.join(outDir, e.name, 'index.html')) || !fs.existsSync(path.join(outDir, e.name, 'next-steps', 'index.html'))) continue;
    if (!byState.has(st)) byState.set(st, []);
    byState.get(st).push(e.name);
  }
  const hub = path.join(outDir, 'next-steps', 'index.html');
  let added = 0;
  for (const dirs of byState.values()) {
    dirs.sort();
    dirs.forEach((dir, i) => {
      const target = '/' + dir + '/next-steps/';
      const nsFile = path.join(outDir, dir, 'next-steps', 'index.html');
      const nsHtml = fs.readFileSync(nsFile, 'utf8');
      if (/<meta\b[^>]*name=["']robots["'][^>]*noindex/i.test(nsHtml)) return;
      if ((sources.get(target) || new Set()).size >= 2) return;
      const label = pageHeading(nsHtml);
      if (!label) return;
      const sib = dirs.length > 1 ? dirs[(i + 1) % dirs.length] : null;
      const fromFile = sib ? path.join(outDir, sib, 'next-steps', 'index.html') : (fs.existsSync(hub) ? hub : null);
      if (fromFile && addRelatedLink(fromFile, target, label)) {
        added += 1;
        if (!sources.has(target)) sources.set(target, new Set());
        sources.get(target).add(sib ? '/' + sib + '/next-steps/' : '/next-steps/');
      }
    });
  }
  return added;
}

function linkThinGuidesFromClosestSibling(outDir) {
  const guidesDir = path.join(outDir, 'guides');
  if (!fs.existsSync(guidesDir)) return 0;
  const guides = fs.readdirSync(guidesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(guidesDir, e.name, 'index.html')))
    .map((e) => e.name)
    .sort();
  if (guides.length < 2) return 0;
  const sources = cleanInboundSources(outDir);
  let added = 0;
  for (const g of guides) {
    const target = '/guides/' + g + '/';
    const from = sources.get(target) || new Set();
    if (from.size >= 2) continue;
    const words = slugWords(g);
    let best = null;
    let bestScore = -1;
    for (const other of guides) {
      if (other === g || from.has('/guides/' + other + '/')) continue;
      const ow = slugWords(other);
      let score = 0;
      for (const w of words) if (ow.has(w)) score += 1;
      if (score > bestScore) { best = other; bestScore = score; }
    }
    if (!best) continue;
    const label = pageHeading(fs.readFileSync(path.join(guidesDir, g, 'index.html'), 'utf8'));
    if (label && addRelatedLink(path.join(guidesDir, best, 'index.html'), target, label)) {
      added += 1;
      if (!sources.has(target)) sources.set(target, new Set());
      sources.get(target).add('/guides/' + best + '/');
    }
  }
  return added;
}

// Internal links carry no query string. Attribution (?src=&intent=&button=
// &vertical=&page_kind=&page_slug=&market=&pt=) moved from the href to
// data-attr-qs: each distinct query was its own crawlable URL (Ahrefs: 1,306
// uscisexam URLs/week vs a 228-URL sitemap) and starved the canonical pages of
// clean inbound links. /assets/attr-carry.js, loaded synchronously in <head>,
// restores the query on the destination page so the forms and analytics that
// read location.search see the same values. link_audit.js fails the build on
// any internal <a href> with a query that is not allow-listed.
const ATTR_CARRY_TAG = '<script src="/assets/attr-carry.js" data-attr-carry="true"></script>';
// Every lead POST (/api/request-assistance, /api/senior-lead) needs a Turnstile token;
// /assets/lead-guard.js adds it to the forms' own fetch calls (lib/lead_guard.mjs checks it).
// Deferred and head-only, so it never changes a page's <main> hash or lastmod.
const LEAD_GUARD_TAG = '<script src="/assets/lead-guard.js" defer data-lead-guard="true"></script>';
// The sending, sent and not-sent states of every form that posts a request
// (assets/form-states.js, .css). Added to the pages that have one, last in the
// head, so lead-guard (first) has wrapped fetch before it runs.
const FORM_STATES_TAG = '<link rel="stylesheet" href="/assets/form-states.css" /><script src="/assets/form-states.js" defer data-form-states="true"></script>';
function moveInternalQueryToData(html) {
  let out = String(html).replace(/<a\b[^>]*>/gi, (tag) => {
    const m = tag.match(/\bhref=(["'])(\/(?!\/)[^"'?#]*)\?([^"'#]*)(#[^"']*)?\1/i);
    if (!m || /\bdata-attr-qs=/i.test(tag)) return tag;
    // Keys the destination is allowed to carry in the href itself stay there;
    // everything else moves to data-attr-qs as before. The policy is read from
    // config/internal_query_allowlist.json through scripts/lib/
    // internal_query_policy.js, which scripts/validation/link_audit.js reads
    // too - so what is emitted and what is permitted cannot drift apart.
    //
    // This exists because the conversion CTA's attribution has to survive
    // without JavaScript: the guide pages linked to a bare /request-assistance/
    // and put vertical/page_kind/page_slug in data-attr-qs only, so a crawler
    // (and Search Readiness item j3) saw a CTA the funnel could not credit.
    const { keep, carry } = internalQueryPolicy.splitQuery(m[2], m[3], REPO_ROOT);
    const clean = 'href=' + m[1] + m[2] + (keep ? '?' + keep : '') + (m[4] || '') + m[1];
    return tag.replace(m[0], clean + (carry ? ' data-attr-qs=' + m[1] + carry + m[1] : ''));
  });
  if (/<head\b/i.test(out) && !out.includes('data-attr-carry="true"')) {
    out = out.replace(/<head\b[^>]*>/i, (h) => h + ATTR_CARRY_TAG);
  }
  if (/<head\b/i.test(out) && !out.includes('data-lead-guard="true"')) {
    out = out.replace(/<head\b[^>]*>/i, (h) => h + LEAD_GUARD_TAG);
  }
  if (out.includes('action="/api/request-assistance"') && !out.includes('data-form-states="true"')) {
    out = out.replace(/<\/head>/i, () => FORM_STATES_TAG + '</head>');
  }
  return out;
}

function writeFileEnsured(p, content) {
  const out = String(p).toLowerCase().endsWith('.html') ? addSpeakable(moveInternalQueryToData(fenceMailtoAnchors(content))) : content;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, out, "utf8");
}
function listJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".json"))
    .map((f) => path.join(dir, f));
}
function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function normalizeUrl(u) {
  if (!u) return "";
  let s = String(u).trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  return s;
}
function replaceAll(str, map) {
  let out = String(str || "");
  Object.keys(map).forEach((k) => {
    out = out.split(k).join(map[k]);
  });
  return out;
}


function isStarterTrainingPack(pageSet) {
  return !!(pageSet && String(pageSet.name || '').toLowerCase() === 'starter_v1');
}

function renderTrainingBannerHtml(message) {
  const body = message || 'Sandbox only. Not a production page.';
  return '<section class="hero training-marker" data-training-page="true" style="background:#fff3cd;border:3px solid #d97706;border-radius:18px;padding:20px;margin-bottom:20px"><p class="kicker">TRAINING PAGE</p><h1>Training page</h1><p><strong>' + escapeHtml(body) + '</strong></p></section>';
}

function loadTrainingSponsorshipState() {
  const p = path.join(DATA_DIR, 'training', 'sponsorships.json');
  if (!fs.existsSync(p)) return { training_state_buyouts: {}, training_city_sponsors: {}, training_city_buyouts: {}, training_vertical_buyouts: {} };
  return readJson(p) || { training_state_buyouts: {}, training_city_sponsors: {}, training_city_buyouts: {}, training_vertical_buyouts: {} };
}

function renderTrainingSponsorSpotlight(city) {
  const state = loadTrainingSponsorshipState();
  const byCity = state.training_city_sponsors || {};
  const rec = byCity[String(city.slug || '')] || null;
  if (!rec) return '';
  const label = String(rec.cta_label || 'Continue to demo next steps');
  const url = normalizeUrl(rec.official_site_url || 'https://example.com/');
  return '<section class="section" data-training-sponsor="true"><div class="card"><p class="kicker">Fake sponsor for training</p><h2>' + escapeHtml(String(rec.sponsor_name || 'Demo sponsor')) + '</h2><p class="muted">This fake sponsor uses the training pack so a VA can practice sponsor-owned CTA and lead-flow checks safely.</p><p><a class="button button-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + '</a></p></div></section>';
}

// Licensing/resource lookup maps (authoritative-only).
// Files live under data/licensing_lookup/<vertical>.json
const __LICENSING_LOOKUP_CACHE = {};
function loadLicensingLookup(verticalKey) {
  let key = String(verticalKey || '').trim();
  if (!key) return null;
  // Aliases: pack vertical keys don't always match lookup filenames
  if (key === 'uscis_medical') key = 'uscis';
  if (Object.prototype.hasOwnProperty.call(__LICENSING_LOOKUP_CACHE, key)) return __LICENSING_LOOKUP_CACHE[key];
  const p = path.join(DATA_DIR, 'licensing_lookup', `${key}.json`);
  if (!fs.existsSync(p)) {
    __LICENSING_LOOKUP_CACHE[key] = null;
    return null;
  }
  try {
    __LICENSING_LOOKUP_CACHE[key] = readJson(p);
    return __LICENSING_LOOKUP_CACHE[key];
  } catch (e) {
    __LICENSING_LOOKUP_CACHE[key] = null;
    return null;
  }
}

function getNonPiResourcesForState(verticalKey, stateAbbr, pageSet) {
  const ab = String(stateAbbr || '').toUpperCase();
  const lookup = loadLicensingLookup(verticalKey);
  const row = lookup && lookup[ab] ? lookup[ab] : null;
  const resources = [];

  // Official resources
  if (row && row.license) resources.push({ name: `Official ${ab} license lookup`, url: String(row.license) });
  if (row && row.discipline && String(row.discipline) !== String(row.license)) resources.push({ name: `Official ${ab} discipline / actions lookup`, url: String(row.discipline) });
  if (row && row.official_directory && String(row.official_directory) !== String(row.license)) resources.push({ name: `Official ${ab} directory / board page`, url: String(row.official_directory) });

  // USCIS special: include the federal locator as the canonical starting point
  if (verticalKey === 'uscis') {
    resources.unshift({
      name: 'USCIS Civil Surgeon Locator (official)',
      url: 'https://www.uscis.gov/tools/find-a-civil-surgeon'
    });
  }

  // Optional internal verification guide
  // (If your pack later ships a canonical internal guide URL, you can add it here.)
  if (pageSet && pageSet.schema && pageSet.schema.internalVerifyGuideUrl) {
    resources.push({ name: 'How to verify credentials (guide)', url: String(pageSet.schema.internalVerifyGuideUrl) });
  }

  return resources;
}

function nonPiAboutServiceName(verticalKey) {
  switch (String(verticalKey || '')) {
    case 'dentistry': return 'Dental care provider verification resources';
    case 'trt': return 'Clinic verification resources for TRT / weight loss / IV hydration';
    case 'neuro': return 'Neuropsych / ADHD / autism evaluation verification resources';
    case 'uscis': return 'USCIS medical exam verification resources';
    default: return 'Provider verification resources';
  }
}



function escapeOptionalHtml(value) {
  return escapeHtml(String(value || ''));
}

function normalizeLegacyCityContent(verticalKey, citySlug, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const vk = String(verticalKey || '').trim();
  const slug = String(citySlug || '').trim();
  const cityPart = slug.split('-').slice(0, -1).join(' ') || slug;
  const statePart = slug.split('-').slice(-1)[0] || '';
  const titleCity = cityPart.replace(/\b\w/g, (m) => m.toUpperCase());
  const legacyFaqs = Array.isArray(raw?.citation_velocity_insert?.faq_expansion)
    ? raw.citation_velocity_insert.faq_expansion.map((row) => `${row.q}: ${row.a}`)
    : [];
  const namedResources = [];
  if (raw?.citation_velocity_insert?.local_bar_reference) {
    namedResources.push(String(raw.citation_velocity_insert.local_bar_reference));
  }
  return {
    city_slug: String(raw.city_slug || slug),
    city: String(raw.city || titleCity),
    state: String(raw.state || statePart.toUpperCase()),
    state_abbr: String(raw.state_abbr || statePart.toUpperCase()),
    vertical: String(raw.vertical || vk),
    market_specific_notes: Array.isArray(raw.market_specific_notes) ? raw.market_specific_notes : [],
    local_vetting_points: Array.isArray(raw.local_vetting_points) ? raw.local_vetting_points : legacyFaqs,
    typical_cost_ranges: Array.isArray(raw.typical_cost_ranges) ? raw.typical_cost_ranges : [],
    // Optional. Only a research file that has real published figures supplies
    // this; every other vertical simply omits it and renders no table, which is
    // the correct outcome for a subject with nothing published to compare.
    cost_comparison_table: (raw.cost_comparison_table && typeof raw.cost_comparison_table === 'object') ? raw.cost_comparison_table : null,
    civil_surgeon_locator: (raw.civil_surgeon_locator && typeof raw.civil_surgeon_locator === 'object') ? raw.civil_surgeon_locator : null,
    // Dentistry's safety-net access axis: free/low-cost clinics and dental-school
    // clinics, each entry sourced from the clinic's own page. Rendered by
    // renderSafetyNetDentalAccessHtml() and pinned by
    // scripts/validation/dentistry_safety_net_research_contract.js.
    safety_net_access: (vk === 'dentistry' && raw.safety_net_access && typeof raw.safety_net_access === 'object') ? raw.safety_net_access : null,
    // The per-vertical sections (cityVerticalSectionConfig) used to be dropped
    // here: this object listed only the shared keys, so a research file's
    // insurance_acceptance_notes, i693_document_requirements, lab_work_notes and
    // the rest were read from disk and never reached the page. Carry them through.
    ...Object.fromEntries(cityVerticalSectionConfig(vk).map(([key]) => [key, Array.isArray(raw[key]) ? raw[key] : []])),
    payment_options: Array.isArray(raw.payment_options) ? raw.payment_options : [],
    wait_time_notes: Array.isArray(raw.wait_time_notes) ? raw.wait_time_notes : [],
    availability_notes: Array.isArray(raw.availability_notes) ? raw.availability_notes : [],
    named_resources_or_providers: Array.isArray(raw.named_resources_or_providers) ? raw.named_resources_or_providers : namedResources,
    city_intro_override: String(raw.city_intro_override || raw.heading || ''),
    primary_city_decision_block: raw.primary_city_decision_block || {
      type: 'decision_checklist',
      title: String(raw.heading || 'Local decision checklist'),
      items: Array.isArray(raw.bullets) ? raw.bullets : []
    },
    heading: raw.heading,
    body: Array.isArray(raw.body) ? raw.body : [],
    bullets: Array.isArray(raw.bullets) ? raw.bullets : []
  };
}

function renderOptionalCityStructuredSection(title, items, listType = 'ul', dataKey = '') {
  if (!Array.isArray(items) || !items.length) return '';
  const attr = dataKey ? ` data-city-intelligence-section="${escapeOptionalHtml(dataKey)}"` : '';
  const inner = items.map((item) => `<li>${escapeOptionalHtml(item)}</li>`).join('');
  return `<section class="city-supplement city-supplement-structured"${attr}><h3>${escapeOptionalHtml(title)}</h3><${listType} class="neutral-list">${inner}</${listType}></section>`;
}

// A real comparison table, rendered only when a research file supplies real
// values for it. Every cell is a published figure or an explicit statement that
// no figure is published - never blank, never estimated, and never a row of
// prose pretending to be data.
//
// This exists because the city pages carried a checklist, a direct answer and
// sourced cost prose, but no <table> at all, and a comparison table is the
// single most requested artifact across the external agent runs. Prose saying
// "clinicians billed an average of $304.26 here against $317.32 nationally" is
// harder to scan than three cells side by side, and the figures were already
// verified - this only changes their form.
//
// Shape: { columns: [..], rows: [{ label, cells: [..] }], caption, source }
// Civil surgeons from the official USCIS "Find a Civil Surgeon" locator,
// pulled by scripts/research/pull_uscis_metro_depth.js. Rendered as a neutral
// table in the locator's own distance order: no ranking, no endorsement.
function renderCivilSurgeonLocatorTable(loc) {
  if (!loc || !Array.isArray(loc.listings) || !loc.listings.length) return '';
  const cell = (v) => `<td>${escapeOptionalHtml(String(v || '').trim() || 'Not listed')}</td>`;
  const rows = loc.listings.map((r) => `<tr><th scope="row">${escapeOptionalHtml(r.practice)}${r.doctor ? `<br><span class="muted">${escapeOptionalHtml(r.doctor)}</span>` : ''}</th>${cell(r.address)}${cell(r.phone)}${cell(r.languages)}</tr>`).join('');
  const src = String(loc.source || 'https://www.uscis.gov/tools/find-a-civil-surgeon');
  return `<section class="city-supplement city-supplement-structured" data-city-civil-surgeons="true">`
    + `<h3>${escapeOptionalHtml(loc.heading || 'Civil surgeons listed in the USCIS locator')}</h3>`
    + `<p>${escapeOptionalHtml(loc.note || '')}</p>`
    + `<table class="comparison-table" data-city-civil-surgeon-table="true"><caption>${escapeOptionalHtml(`USCIS Find a Civil Surgeon, retrieved ${loc.retrieved || ''}`)}</caption>`
    + `<thead><tr><th scope="col">Practice</th><th scope="col">Address</th><th scope="col">Phone</th><th scope="col">Languages</th></tr></thead>`
    + `<tbody>${rows}</tbody></table>`
    + `<p class="muted">Source: <a href="${escapeOptionalHtml(src)}" rel="noopener">USCIS Find a Civil Surgeon</a>.</p></section>`;
}

// Safety-net dental access: two answer sections per researched metro, shaped to
// the two open query classes measured in
// data/signals/dentistry_query_class_openness_2026-08-27.json ("free dental
// clinic near me", "dental school clinic near me"). Every entry carries the URL
// it was read from and the date it was read; nothing here is estimated.
const SAFETY_NET_SECTIONS = [
  {
    key: 'free_low_cost',
    id: 'free-low-cost-dental-clinics',
    heading: (city) => `Free & low-cost dental clinics in ${city}`,
    answer: (city, n) => `${n} places in and around ${city} see patients who cannot pay a private-practice fee: community health centers that charge on a sliding scale by income, public health department dental clinics and charity clinics. Each entry links to the clinic's own page, which is where every detail below was read. Eligibility rules change, so confirm when you call.`,
  },
  {
    key: 'dental_school',
    id: 'dental-school-clinics',
    heading: (city) => `Dental school clinics in ${city}`,
    answer: (city, n) => `${n} teaching clinics in or near ${city} treat the public at reduced fees: dental schools, where supervised dental students and residents provide care, and dental hygiene programmes, where students provide cleanings, X-rays and preventive care. Expect a screening visit first, longer appointments and several visits.`,
  },
];

const SAFETY_NET_KIND_LABELS = {
  fqhc_dental: 'Community health center (sliding fee)',
  public_health_dental: 'Public health department dental clinic',
  public_health_system_dental: 'Public health system dental program',
  charitable_clinic: 'Charitable clinic',
  dental_school: 'Dental school clinic',
  dental_hygiene_school: 'Dental hygiene program clinic',
};

function safetyNetHost(url) {
  try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch (_) { return String(url || ''); }
}

function renderSafetyNetEntry(entry) {
  if (!entry || !entry.name || !entry.source_url) return '';
  const row = (label, value) => (String(value || '').trim()
    ? `<dt>${escapeOptionalHtml(label)}</dt><dd>${escapeOptionalHtml(value)}</dd>`
    : '');
  const sources = [{ url: entry.source_url, fetched_on: entry.fetched_on }]
    .concat(Array.isArray(entry.additional_sources) ? entry.additional_sources : [])
    .filter((src) => src && src.url);
  const sourceLinks = sources.map((src) => `<a href="${escapeOptionalHtml(src.url)}" rel="nofollow noopener">${escapeOptionalHtml(safetyNetHost(src.url))}</a> (checked ${escapeOptionalHtml(src.fetched_on || '')})`).join('; ');
  const official = entry.url ? `<p><a href="${escapeOptionalHtml(entry.url)}" rel="nofollow noopener">${escapeOptionalHtml(entry.name)} official page</a></p>` : '';
  return `<li data-safety-net-entry="true" data-safety-net-kind="${escapeOptionalHtml(entry.kind || '')}">`
    + `<h3>${escapeOptionalHtml(entry.name)}</h3>`
    + `<p class="muted">${escapeOptionalHtml(SAFETY_NET_KIND_LABELS[entry.kind] || 'Clinic')}</p>`
    + `<dl class="safety-net-facts">`
    + row('Address', entry.address)
    + row('Phone', entry.phone)
    + row('Who can be seen', entry.eligibility)
    + row('Services', entry.services)
    + row('How to get an appointment', entry.how_to_get_seen)
    + row('Cost', entry.cost_language)
    + `</dl>${official}`
    + `<p class="muted" data-safety-net-source="true">Source: ${sourceLinks}.</p>`
    + `</li>`;
}

function renderSafetyNetDentalAccessHtml(content) {
  if (!content || String(content.vertical || '').trim() !== 'dentistry') return '';
  const sna = content.safety_net_access;
  if (!sna || typeof sna !== 'object') return '';
  const city = String(content.city || '').trim() || 'this city';
  const present = SAFETY_NET_SECTIONS.filter((cfg) => Array.isArray(sna[cfg.key]) && sna[cfg.key].length);
  if (!present.length) return '';
  const jump = present.map((cfg) => `<a href="#${cfg.id}">${escapeOptionalHtml(cfg.heading(city))}</a>`).join(' · ');
  return present.map((cfg, i) => {
    const entries = sna[cfg.key].map(renderSafetyNetEntry).filter(Boolean);
    return `<section class="city-supplement safety-net-access answer-block" id="${cfg.id}" data-safety-net-section="${cfg.key}" data-safety-net-entries="${entries.length}">`
      + (i === 0 && present.length > 1 ? `<p class="muted">On this page: ${jump}</p>` : '')
      + `<h2>${escapeOptionalHtml(cfg.heading(city))}</h2>`
      + `<p><strong>Direct answer:</strong> ${escapeOptionalHtml(cfg.answer(city, entries.length))}</p>`
      + `<ol class="neutral-list safety-net-list">${entries.join('')}</ol>`
      + `<p class="muted">A neutral list in no ranked order, not an endorsement. Researched ${escapeOptionalHtml(sna.researched_on || '')} from each clinic's official page or the state's official directory.</p>`
      + `</section>`;
  }).join('');
}

// Datasets a cost table's source line names, linked in place so the line gains
// no words (every word added here is added to all 56 neuro next-steps pages).
// A table may also carry its own `source_links: [{ label, url }]`, appended.
const COST_TABLE_DATASET_LINKS = [
  [/by Provider and Service/, () => cityLocalFacts.CMS_PROVIDER_URL],
  [/by Geography and Service/, () => cityLocalFacts.CMS_GEO_URL],
];
function linkCostTableSource(sourceText, table) {
  let html = escapeOptionalHtml(sourceText);
  for (const [re, url] of COST_TABLE_DATASET_LINKS) {
    html = html.replace(re, (m) => `<a href="${escapeOptionalHtml(url())}" rel="nofollow noopener">${m}</a>`);
  }
  const own = Array.isArray(table && table.source_links) ? table.source_links.filter((l) => l && /^https?:\/\//.test(String(l.url || ''))) : [];
  if (own.length) html += ' ' + own.map((l) => `<a href="${escapeOptionalHtml(l.url)}" rel="nofollow noopener">${escapeOptionalHtml(l.label || l.url)}</a>`).join(' · ');
  return html;
}

function renderCityCostComparisonTable(table) {
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows) || !table.rows.length) return '';
  const cols = table.columns.filter(Boolean);
  if (!cols.length) return '';
  const head = cols.map((c) => `<th scope="col">${escapeOptionalHtml(c)}</th>`).join('');
  const bodyRows = table.rows.map((row) => {
    if (!row || !Array.isArray(row.cells)) return '';
    // Pad short rows with an explicit note rather than an empty <td>; an empty
    // cell is both a validator failure here and a worse page.
    const cells = cols.slice(1).map((_, i) => {
      const v = row.cells[i];
      const text = (v === null || v === undefined || String(v).trim() === '') ? 'Not published' : String(v);
      return `<td>${escapeOptionalHtml(text)}</td>`;
    }).join('');
    return `<tr><th scope="row">${escapeOptionalHtml(row.label || 'Not published')}</th>${cells}</tr>`;
  }).join('');
  if (!bodyRows) return '';
  const caption = table.caption ? `<caption>${escapeOptionalHtml(table.caption)}</caption>` : '';
  // The source's first sentence names the dataset; the caveats after it were the
  // same 40 words under every city's table (Search Readiness q1, 7 Nov 2026).
  const sourceText = String(table.source || '').split(/(?<=\.)\s+(?=[A-Z])/)[0];
  // The source line named the CMS datasets but linked neither, so a page of
  // 13 Medicare figures cited nothing a reader could open (Search Readiness q1
  // d3, 10 Nov 2026: neuroevalguides.com/<city>/next-steps/).
  const source = sourceText ? `<p class="muted" data-cost-table-source="true">${linkCostTableSource(sourceText, table)}</p>` : '';
  return `<section class="city-supplement city-supplement-structured" data-city-cost-comparison="true">`
    + `<h3>${escapeOptionalHtml(table.heading || 'Published cost comparison')}</h3>`
    + `<table class="comparison-table" data-city-comparison-table="true">${caption}`
    + `<thead><tr>${head}</tr></thead>`
    + `<tbody>${bodyRows}</tbody></table>${source}</section>`;
}

function cityVerticalSectionConfig(verticalKey) {
  switch (String(verticalKey || '')) {
    case 'dentistry':
      return [
        ['insurance_acceptance_notes', 'Insurance and payment reality'],
        ['sedation_options', 'Sedation and treatment options'],
        ['emergency_triage_notes', 'Emergency triage notes'],
        ['family_pediatric_fit', 'Family and pediatric fit']
      ];
    case 'neuro':
      return [
        ['testing_scope_notes', 'Testing scope notes'],
        ['insurance_reimbursement_notes', 'Insurance and reimbursement notes'],
        ['adult_vs_child_fit', 'Adult vs child fit'],
        ['report_turnaround_notes', 'Report turnaround notes']
      ];
    case 'trt':
      return [
        ['lab_work_notes', 'Lab work notes'],
        ['therapy_types_available', 'Therapy types available'],
        ['monitoring_frequency_notes', 'Monitoring and follow-up notes'],
        ['fertility_or_hair_considerations', 'Fertility or hair considerations']
      ];
    case 'uscis_medical':
      return [
        ['i693_document_requirements', 'I-693 document requirements'],
        ['vaccination_handling_notes', 'Vaccination handling notes'],
        ['bilingual_support', 'Bilingual support notes'],
        ['appointment_booking_notes', 'Appointment booking notes']
      ];
    case 'pi':
      return [
        ['case_screening_notes', 'Case screening notes'],
        ['fee_structure_notes', 'Fee structure notes'],
        ['trial_readiness_notes', 'Trial-readiness notes'],
        ['local_statute_notes', 'Timing and local caution notes']
      ];
    default:
      return [];
  }
}

function defaultArtifactCityContent(verticalKey, citySlug) {
  const vk = String(verticalKey || '').trim();
  const slug = String(citySlug || '').trim();
  if (!vk || !slug) return null;
  const cityPart = slug.split('-').slice(0, -1).join(' ') || slug;
  const statePart = slug.split('-').slice(-1)[0] || '';
  const cityName = cityPart.replace(/\b\w/g, (m) => m.toUpperCase());
  const stateAbbr = statePart.toUpperCase();
  const base = {
    city_slug: slug,
    city: cityName,
    state: stateNameFromAbbr(stateAbbr),
    state_abbr: stateAbbr,
    vertical: vk,
    market_specific_notes: [],
    local_vetting_points: [],
    typical_cost_ranges: [],
    payment_options: [],
    wait_time_notes: [],
    availability_notes: [],
    named_resources_or_providers: [],
    city_intro_override: '',
    body: [],
    bullets: []
  };
  const byVertical = {
    pi: {
      heading: `${cityName} personal injury attorney selection framework`,
      city_intro_override: `${cityName} personal injury comparisons work better when the page acts like a decision guide first and a directory second. Start by comparing case fit, fee clarity, trial readiness, reviews, and official ${stateNameFromAbbr(stateAbbr)} verification before you decide which firms deserve a call.`,
      attorney_selection_framework: {
        version: 'PI_ATTORNEY_SELECTION_FRAMEWORK_V1',
        title: `How to evaluate a personal injury lawyer in ${cityName}, ${stateNameFromAbbr(stateAbbr)}`,
        case_type_specialization: `In ${cityName}, start by matching the lawyer to the injury and liability pattern: car accident, truck accident, slip and fall, pedestrian or bicycle injury, catastrophic injury, wrongful death, or an uninsured/underinsured motorist issue. Do not treat broad advertising as proof of case-type fit.`,
        contingency_terms: (getPiStateAttorneyDefault(stateAbbr) || {}).contingency_fee_review_note || `Ask how contingency fees, case expenses, medical liens, litigation-stage changes, and no-recovery terms work in ${stateNameFromAbbr(stateAbbr)}.`,
        trial_readiness: `Ask whether the firm files suit when negotiation stalls, who handles litigation, whether trial counsel is involved, and whether a case like yours might be referred out. Trial readiness matters when fault, injury severity, or insurer valuation is disputed in ${cityName}.`,
        reviews_and_reputation: `Use reviews as process signals, not rankings. Look for patterns around communication, case updates, fee transparency, staff handoff, and whether people understood next steps. Then verify attorney status through the official ${stateNameFromAbbr(stateAbbr)} resource when available.`,
        attorney_verification: (getPiStateAttorneyDefault(stateAbbr) || {}).attorney_verification_note || `Use official ${stateNameFromAbbr(stateAbbr)} attorney verification resources before relying on any directory listing.`,
        deadline_caveat: (getPiStateAttorneyDefault(stateAbbr) || {}).deadline_caveat || `Deadlines and notice rules can vary in ${stateNameFromAbbr(stateAbbr)}; verify timing directly before waiting on records, insurer calls, or settlement discussions.`,
        directory_use_note: `Use the ${cityName} directory as a neutral starting list, not as a ranking or endorsement.`,
        educational_boundary: (getPiStateAttorneyDefault(stateAbbr) || {}).legal_advice_caveat || 'Educational only. Not legal advice. No attorney-client relationship, endorsement, ranking, or guarantee is created.',
        source_status: (getPiStateAttorneyDefault(stateAbbr) || {}).source_status || 'generalized',
        confidence: (getPiStateAttorneyDefault(stateAbbr) || {}).confidence || 'generalized',
        sources: (getPiStateAttorneyDefault(stateAbbr) || {}).sources || []
      },
      primary_city_decision_block: {
        type: 'decision_checklist',
        title: `How to evaluate a personal injury lawyer in ${cityName}, ${stateNameFromAbbr(stateAbbr)}`,
        items: [
          'Case type specialization: compare whether each firm can explain experience with claims like yours, not just personal injury generally.',
          'Contingency terms: ask for the percentage, litigation-stage changes, case expenses, medical-lien handling, and no-recovery terms in writing.',
          'Trial readiness: ask who prepares the file if negotiations stall and whether the firm can explain filing, discovery, and trial posture without rushing you to sign.',
          'Reviews and reputation: read reviews for communication, fee clarity, and case-update patterns, then verify attorney status through official state resources.',
          'Directory use: treat listed firms as a neutral starting point, not a ranking, recommendation, or endorsement.'
        ]
      },
      local_vetting_points: ['Compare case fit, fee terms, trial readiness, reviews, and official verification before firm names.', 'Treat directory listings as neutral examples, not endorsements.'],
      typical_cost_ranges: [(getPiStateAttorneyDefault(stateAbbr) || {}).contingency_fee_review_note || 'Ask how contingency fees, case expenses, lien handling, and settlement deductions are explained before signing.'],
      payment_options: ['Ask whether the fee is contingency-based, whether litigation expenses are advanced, and whether costs come out before or after the fee calculation.'],
      wait_time_notes: ['Speed matters most at the beginning because evidence, treatment records, scene photos, and insurance notices can get harder to organize later.'],
      named_resources_or_providers: [`${cityName} directory entries are neutral examples only; use them with the attorney-selection framework, not as rankings.`],
      case_screening_notes: ['Ask what facts, injuries, treatment, photos, witnesses, or insurance information make the claim consultation-ready.', 'Do not confuse aggressive marketing with an honest case screen.'],
      fee_structure_notes: [(getPiStateAttorneyDefault(stateAbbr) || {}).contingency_fee_review_note || 'Ask how contingency fees, case expenses, lien handling, and settlement deductions are explained before signing.'],
      trial_readiness_notes: ['Ask whether the firm actually prepares cases for filing and trial if liability or damages are disputed.', 'Trial posture matters more when the facts are messy, not less.'],
      local_statute_notes: [(getPiStateAttorneyDefault(stateAbbr) || {}).deadline_caveat || 'Timing still matters even when the claim seems obvious, so verify deadlines and notice rules before waiting on records or insurer calls.']
    },
    uscis_medical: {
      heading: `${cityName} USCIS medical exam comparison checklist`,
      city_intro_override: `${cityName} USCIS medical exam shoppers should compare civil-surgeon authorization, total I-693 cost, paperwork handling, vaccine workflow, and sealed-packet timing in the same order before booking.`,
      primary_city_decision_block: {
        type: 'decision_checklist',
        title: 'Local civil surgeon comparison checklist',
        items: [
          'Verify the office appears in the USCIS civil surgeon locator under the same legal/provider name.',
          'Ask for the total I-693 cost path: exam, labs, vaccines, paperwork, sealed packet, and corrections.',
          'Ask whether same-day or same-week service means exam only or sealed packet completion.',
          'Ask how vaccine records, missing vaccines, lab work, and bilingual document support are handled.',
          'Ask what usually creates a second visit, RFE risk, correction delay, or repeat-exam cost.',
          'Confirm the expected sealed-packet release timing before payment, especially if the filing deadline is close.'
        ]
      },
      local_vetting_points: [
        'Use the USCIS civil surgeon locator as the authorization check before comparing reviews or convenience.',
        'Ask whether corrections, missing signatures, or sealed-packet errors are handled without starting over.'
      ],
      typical_cost_ranges: ['Compare exam-only quotes against full-process quotes that include forms review, labs, vaccines, and follow-up.'],
      wait_time_notes: ['Packet timing can change when vaccine records are incomplete, labs are sent out, or the civil surgeon requires a follow-up.'],
      i693_document_requirements: ['Bring identity documents, vaccine records, prior medical records if relevant, and the current I-693 workflow instructions requested by the office.'],
      vaccination_handling_notes: ['Ask whether missing vaccines can be handled onsite or will require a separate appointment.'],
      bilingual_support: ['Ask whether the office can explain paperwork requirements clearly if translation or bilingual support matters.'],
      appointment_booking_notes: ['Confirm whether the booked slot is for intake only, the civil-surgeon exam, or full packet completion.']
    },
    neuro: {
      heading: `${cityName} neuro evaluation provider comparison checklist`,
      city_intro_override: `${cityName} neuro evaluation shoppers should compare testing scope, report quality, insurance path, adult/child fit, and timeline before choosing a provider.`,
      primary_city_decision_block: {
        type: 'decision_checklist',
        title: 'City-specific neuro evaluation decision checklist',
        items: [
          'Confirm whether the evaluation path fits the question: ADHD, autism, learning differences, memory, concussion, or broader neuropsych testing.',
          'Ask what the final report includes and whether it supports school, work, medical, or accommodation decisions.',
          'Compare insurance, cash-pay, prior authorization, and reimbursement expectations before booking.',
          'Ask whether the provider regularly evaluates adults, children, or the specific age group involved.',
          'Confirm testing-day length, report turnaround, feedback session timing, and what records to bring.',
          'Ask how the provider explains next steps after the evaluation, including therapy, school/work documentation, or medical follow-up.'
        ]
      },
      local_vetting_points: [
        'Prioritize providers who can explain the testing path and report deliverables before payment.',
        'Compare report usefulness, not only appointment availability.'
      ],
      typical_cost_ranges: ['Ask for a written estimate that separates intake, testing, scoring, report writing, and feedback session costs.'],
      wait_time_notes: ['Wait time often depends on age group, testing scope, and whether insurance authorization is needed.'],
      testing_scope_notes: ['Match the evaluation to the decision you need to make, not just the diagnosis named in the referral.'],
      insurance_reimbursement_notes: ['Ask what documentation is needed for prior authorization, superbills, or reimbursement.'],
      adult_vs_child_fit: ['Confirm whether the provider regularly evaluates the relevant age group and setting.'],
      report_turnaround_notes: ['Ask when the written report and feedback session will be delivered.']
    },
    trt: {
      heading: `${cityName} TRT and hormone clinic comparison checklist`,
      city_intro_override: `${cityName} TRT and hormone shoppers should compare labs, monitoring, clinician oversight, treatment fit, fertility/hair considerations, and total cost before starting care.`,
      primary_city_decision_block: {
        type: 'decision_checklist',
        title: 'Local TRT and hormone clinic authority checklist',
        items: [
          'Confirm which labs are required before treatment and how often monitoring repeats after starting.',
          'Ask who reviews the lab results and whether a licensed clinician manages dosing decisions.',
          'Compare treatment options by fit: injections, gels, pellets, hair-loss care, peptides, IV therapy, or other add-ons.',
          'Ask how fertility goals, hair-loss risk, sleep apnea, blood pressure, hematocrit, and side effects are monitored.',
          'Compare monthly program cost against labs, medication, supplies, follow-up visits, and cancellation terms.',
          'Watch for red flags like treatment without labs, guaranteed results, pressure add-ons, or vague monitoring.'
        ]
      },
      local_vetting_points: [
        'Use lab policy and follow-up cadence as the first trust screen, not ads or before/after claims.',
        'Ask whether the clinic can explain risks and alternatives before recommending treatment.'
      ],
      typical_cost_ranges: ['Compare headline monthly fees against labs, medications, supplies, consults, and follow-up monitoring.'],
      wait_time_notes: ['Fast starts are not automatically better if the clinic skips baseline labs or risk screening.'],
      lab_work_notes: ['Baseline and follow-up labs should be clearly explained before treatment begins.'],
      therapy_types_available: ['Ask why a specific treatment path is being recommended instead of assuming all options fit.'],
      monitoring_frequency_notes: ['A credible clinic should explain monitoring frequency and what would trigger a dose change.'],
      fertility_or_hair_considerations: ['Ask about fertility preservation, hair-loss risk, and side-effect management before starting.']
    },
    dentistry: {
      heading: `${cityName} dentist selection and payment comparison checklist`,
      city_intro_override: `${cityName} dental shoppers should compare payment clarity, insurance fit, specialty needs, new-patient access, treatment-plan transparency, and trust signals before booking.`,
      primary_city_decision_block: {
        type: 'decision_checklist',
        title: 'Local dentist selection and payment checklist',
        items: [
          'Ask whether the office accepts your insurance, offers payment plans, or provides written self-pay estimates before treatment.',
          'Match the office to the need: preventive care, emergency care, pediatric dentistry, implants, root canals, orthodontics, or cosmetic work.',
          'Confirm new-patient availability, emergency access, and whether the office can handle the likely treatment onsite.',
          'Ask for an itemized treatment plan before agreeing to major work or financing.',
          'Compare reviews for communication, pricing clarity, pressure tactics, and follow-up support rather than star rating alone.',
          'Use a second opinion when the recommendation is expensive, rushed, unclear, or different from what you expected.'
        ]
      },
      local_vetting_points: [
        'Compare treatment-plan clarity and payment transparency before convenience.',
        'Ask which procedures are handled by the office and which are referred to a specialist.'
      ],
      typical_cost_ranges: ['Ask for itemized pricing that separates exam, imaging, procedure, sedation, lab, and follow-up costs.'],
      payment_options: ['Ask about insurance, payment plans, CareCredit-style financing, membership plans, and low-cost clinic options where relevant.'],
      wait_time_notes: ['New-patient availability can differ sharply from emergency availability. Confirm both before choosing.'],
      insurance_acceptance_notes: ['Verify in-network status directly with the office and insurer before treatment.'],
      sedation_options: ['If anxiety or complex treatment matters, ask what sedation options exist and who monitors them.'],
      emergency_triage_notes: ['Ask whether symptoms require same-day dental care, ER care, or a scheduled evaluation.'],
      family_pediatric_fit: ['For children or families, ask about pediatric experience, sibling scheduling, and anxiety support.']
    }
  };
  const config = byVertical[vk];
  return config ? { ...base, ...config } : null;
}

function loadOptionalCityContent(verticalKey, citySlug) {
  const vk = String(verticalKey || "").trim();
  const slug = String(citySlug || "").trim();
  if (!vk || !slug) return null;
  const candidate = path.join(CITY_CONTENT_DIR, vk, `${slug}.json`);
  const found = fs.existsSync(candidate) ? candidate : null;
  // A missing research file used to fall silently through to
  // defaultArtifactCityContent(), which derives a city name and a state name
  // from the slug and interpolates them into a fixed prose template. 197 of the
  // 221 non-PI city pages render that way - the page names the city, says
  // nothing about it, and the sitemap admits it on the strength of not being
  // noindex. The fallback is kept, because removing it would delete pages, but
  // it is no longer silent and no longer indexable: a page nobody researched
  // should not compete for the query it names.
  if (!found) return { ...defaultArtifactCityContent(vk, slug), is_template_fallback: true, noindex_reason: `no research file at data/city_content/${vk}/${slug}.json` };
  try {
    const raw = readJson(found);
    // Lines every city's file carries with only the place or a number swapped
    // in are not research about this city; the page prints what is (scripts/lib/template_text.js).
    return templateText.stripTemplateLines(normalizeLegacyCityContent(vk, slug, raw), path.join(CITY_CONTENT_DIR, vk));
  } catch (e) {
    console.warn(`[build] ${vk}/${slug}: research file present but unreadable (${e.message}); falling back to the template`);
    return { ...defaultArtifactCityContent(vk, slug), is_template_fallback: true, noindex_reason: `unreadable research file: ${e.message}` };
  }
}

function renderPiAttorneySelectionFrameworkHtml(content) {
  if (!content || String(content.vertical || '').trim() !== 'pi') return '';
  const slug = String(content.city_slug || '').trim();
  const city = String(content.city || '').trim() || (slug ? slug.split('-').slice(0, -1).join(' ') : 'this city');
  const stateAbbr = String(content.state_abbr || '').trim().toUpperCase();
  const stateData = getPiStateAttorneyDefault(stateAbbr) || {};
  const override = getPiCityAttorneyOverride(slug) || {};
  const state = String(stateData.state || content.state || stateNameFromAbbr(stateAbbr) || '').trim() || 'this state';
  const framework = content.attorney_selection_framework || {};
  const title = framework.title || override.framework_title || `How to evaluate a personal injury lawyer in ${city}, ${state}`;
  const entries = [
    ['Case type specialization', framework.case_type_specialization || `Match the lawyer to the claim type in ${city}: car accident, truck accident, slip and fall, pedestrian or bicycle injury, catastrophic injury, wrongful death, or uninsured/underinsured motorist issue.`],
    ['Contingency terms', framework.contingency_terms || stateData.contingency_fee_review_note || `Ask how contingency fees, case expenses, medical liens, litigation-stage changes, and no-recovery terms work in ${state}.`],
    ['Trial record and trial readiness', framework.trial_readiness || `Ask who prepares the case if negotiations stall, whether the firm files suit when needed, and how trial counsel gets involved for ${city} claims.`],
    ['Reviews and reputation signals', framework.reviews_and_reputation || `Use reviews as process signals, not rankings. Look for communication, fee clarity, case updates, and staff handoff patterns, then verify official attorney status in ${state}.`],
    ['Official attorney verification', framework.attorney_verification || stateData.attorney_verification_note || `Use official ${state} attorney verification resources before relying on any directory listing.`],
    ['Timing and deadline caution', framework.deadline_caveat || stateData.deadline_caveat || `Deadlines and notice rules can vary in ${state}; verify timing before waiting on records or insurer calls.`],
    ['Directory use note', framework.directory_use_note || override.directory_use_note || `Use the ${city} directory as a neutral starting list, not as a ranking or endorsement.`]
  ];
  const rows = entries.map(([h, body]) => '<li><strong>' + escapeOptionalHtml(h) + ':</strong> ' + escapeOptionalHtml(body) + '</li>').join('');
  const sourceStatus = escapeOptionalHtml(framework.source_status || stateData.source_status || 'generalized');
  const confidence = escapeOptionalHtml(framework.confidence || stateData.confidence || 'generalized');
  const sources = Array.isArray(framework.sources) ? framework.sources : Array.isArray(stateData.sources) ? stateData.sources : [];
  const sourceLinks = sources.length
    ? '<ul class="neutral-list source-list">' + sources.slice(0, 3).map((src) => '<li><a href="' + escapeOptionalHtml(src.url || '#') + '" rel="nofollow noopener noreferrer">' + escapeOptionalHtml(src.label || src.url || 'Official source') + '</a> <span class="muted">(' + escapeOptionalHtml(src.supports || 'verification') + ')</span></li>').join('') + '</ul>'
    : '<p class="muted">State-specific legal facts are intentionally caveated when no official source is encoded for this state.</p>';
  return '<section class="city-supplement city-supplement-attorney-selection answer-block" data-pi-attorney-selection-framework="true" data-pi-city="' + escapeOptionalHtml(city) + '" data-pi-state="' + escapeOptionalHtml(state) + '">' +
    '<h2>' + escapeOptionalHtml(title) + '</h2>' +
    '<p><strong>Direct answer:</strong> Use the same attorney-selection framework for every firm in ' + escapeOptionalHtml(city) + ': case type specialization, contingency terms, trial readiness, reviews/reputation signals, official verification, and neutral directory use.</p>' +
    '<ol class="neutral-list">' + rows + '</ol>' +
    '<p class="muted" data-pi-directory-neutrality="true">The directory is a neutral starting list. It is not a ranking, recommendation, endorsement, or guarantee of fit.</p>' +
    '<p class="muted" data-pi-framework-boundary="true">' + escapeOptionalHtml(framework.educational_boundary || stateData.legal_advice_caveat || 'Educational only. Not legal advice. No attorney-client relationship is created.') + '</p>' +
    '<div data-pi-research-metadata="true"><p class="muted">Research status: ' + sourceStatus + ' · Confidence: ' + confidence + '</p>' + sourceLinks + '</div>' +
    '</section>';
}

function renderOptionalCityContentHtml(content) {
  if (!content) return "";
  const verticalKey = String(content.vertical || '').trim();
  const body = Array.isArray(content.body)
    ? content.body.map((p) => `<p>${escapeOptionalHtml(p)}</p>`).join("")
    : "";
  const bullets = Array.isArray(content.bullets) && content.bullets.length
    ? `<ul class="neutral-list">${content.bullets.map((item) => `<li>${escapeOptionalHtml(item)}</li>`).join("")}</ul>`
    : "";
  const intro = content.city_intro_override ? `<p>${escapeOptionalHtml(content.city_intro_override)}</p>` : "";
  const decisionItems = content.primary_city_decision_block && Array.isArray(content.primary_city_decision_block.items)
    ? content.primary_city_decision_block.items
    : [];
  // Each researched sentence is printed once per page. The lead checklist below
  // lifts its steps from the decision block, the vetting points, the wait-time
  // and the cost notes, and every one of those was then printed again in its own
  // section - so a page carried each of those sentences two or three times, and
  // with one more near-copy in the decision block the Monday quality sample read
  // it as template filler (Search Readiness q1, 7 Nov 2026:
  // neuroevalguides.com/newark-nj/ "the evaluator with the new jersey psychology
  // board" x4). The sections now print what the checklist has not.
  const decisionBlock = decisionItems.length > 4
    ? `<section class="city-supplement city-supplement-structured" data-city-decision-block="${escapeOptionalHtml(content.primary_city_decision_block.type || 'decision_checklist')}"><h3>${escapeOptionalHtml(content.primary_city_decision_block.title || 'Local decision checklist')}</h3><ul class="neutral-list">${decisionItems.slice(4).map((item) => `<li>${escapeOptionalHtml(item)}</li>`).join('')}</ul></section>`
    : "";
  const leadChecklistItems = [
    ...decisionItems.slice(0, 4),
    ...(Array.isArray(content.local_vetting_points) ? content.local_vetting_points.slice(0, 2) : []),
    ...(Array.isArray(content.wait_time_notes) ? content.wait_time_notes.slice(0, 1) : []),
    ...(Array.isArray(content.typical_cost_ranges) ? content.typical_cost_ranges.slice(0, 1) : [])
  ].filter(Boolean);
  const leadChecklist = leadChecklistItems.length
    // An ordered list, not a bullet list. Every city page's title is "... : How
    // to Compare" and this section's own intro says to compare the items "in the
    // same order", so the steps are a sequence and were marked up as though the
    // order did not matter. Search Readiness item d2 ("numbered steps for
    // processes") read that correctly: a how-to page carried no <ol> on
    // uscisexam.com, dentistryguides.com, neuroevalguides.com and
    // hormonesivhair.com, and list snippets are extracted from literal ordered
    // lists, never from prose or bullets.
    ? `<section class="city-supplement city-supplement-lead" data-city-local-checklist="true"><h2>${escapeOptionalHtml(content.primary_city_decision_block?.title || content.heading || 'How to compare providers in this city')}</h2>${intro}<ol class="neutral-list">${leadChecklistItems.map((item) => `<li>${escapeOptionalHtml(item)}</li>`).join('')}</ol></section>`
    : '';
  const inChecklist = new Set(leadChecklistItems.map((x) => String(x).trim()));
  const fresh = (items) => (Array.isArray(items) ? items.filter((x) => !inChecklist.has(String(x).trim())) : items);
  const structured = [
    renderCivilSurgeonLocatorTable(content.civil_surgeon_locator),
    renderCityCostComparisonTable(content.cost_comparison_table),
    renderOptionalCityStructuredSection('Local vetting points', fresh(content.local_vetting_points), 'ul', 'local_vetting_points'),
    renderOptionalCityStructuredSection('Typical cost ranges', fresh(content.typical_cost_ranges), 'ul', 'typical_cost_ranges'),
    renderOptionalCityStructuredSection('Payment options', fresh(content.payment_options), 'ul', 'payment_options'),
    renderOptionalCityStructuredSection('Wait-time notes', fresh(content.wait_time_notes), 'ul', 'wait_time_notes'),
    renderOptionalCityStructuredSection('Availability notes', fresh(content.availability_notes), 'ul', 'availability_notes'),
    renderOptionalCityStructuredSection('Named resources or providers', fresh(content.named_resources_or_providers), 'ul', 'named_resources_or_providers'),
    renderOptionalCityStructuredSection('Market-specific notes', fresh(content.market_specific_notes), 'ul', 'market_specific_notes'),
    ...cityVerticalSectionConfig(verticalKey).map(([key, title]) => renderOptionalCityStructuredSection(title, fresh(content[key]), 'ul', key))
  ].join('');
  const safetyNet = renderSafetyNetDentalAccessHtml(content);
  // Researched safety-net clinics render even when every template line of the
  // file was folded out (template_text.js).
  if (!(content.heading || intro || body || bullets || decisionBlock || structured || leadChecklist || safetyNet)) return '';
  // The marker that makes the fallback visible to the rest of the build.
  //
  // loadOptionalCityContent() has set is_template_fallback since the fallback was
  // written, and until now nothing read it: a repo-wide grep found the flag at its
  // two write sites and nowhere else. So the comment above it claimed these pages
  // were "no longer indexable" while all 200 of them shipped with
  // `index,follow` and sat in the public sitemap.
  //
  // Emitting it into the page is what closes that. scripts/apply_robots_policy.js
  // runs after render and flips any page carrying this attribute to
  // noindex,nofollow, and scripts/sitemap_emit.js already drops noindex pages, so
  // one marker reaches both. Putting it in the HTML rather than in a side manifest
  // means the page and the fact about the page cannot drift apart.
  //
  // The attribute goes on a real element, not a <meta> in the body. A body-level
  // <meta> is invalid HTML and this build drops it before write, which is a quiet
  // way to reintroduce exactly the bug being fixed: the flag would be set, the page
  // would look marked, and nothing downstream would ever see it.
  const fallbackAttrs = content.is_template_fallback
    ? ` data-template-fallback="true" data-template-fallback-reason="${escapeOptionalHtml(String(content.noindex_reason || 'no research file'))}"`
    : '';
  return [
    safetyNet,
    leadChecklist,
    renderPiAttorneySelectionFrameworkHtml(content),
    `<section class="city-supplement city-supplement-optional" data-city-intelligence="true"${fallbackAttrs}>`,
    content.heading ? `<h2>${escapeOptionalHtml(content.heading)}</h2>` : '',
    body,
    bullets,
    decisionBlock,
    structured,
    '</section>'
  ].join("");
}

function loadPageSet(pageSetFile) {
  // Canonical pageSetFile must be a repo-relative path under data/page_sets/.
  // Valid example: data/page_sets/examples/pi_v1.json
  // Legacy bare paths like examples/pi_v1.json are not accepted here.
  if (typeof pageSetFile !== 'string' || !pageSetFile.trim()) {
    throw new Error('pageSetFile is required');
  }

  const normalized = pageSetFile.replace(/^\.\/?/, '').trim();

  if (!normalized.startsWith('data/page_sets/')) {
    throw new Error(
      `Invalid pageSetFile: ${pageSetFile}. Expected canonical repo-relative path like data/page_sets/examples/pi_v1.json`
    );
  }

  const abs = path.join(REPO_ROOT, normalized);
  if (!fs.existsSync(abs)) {
    throw new Error(`pageSetFile not found: ${normalized}`);
  }

  return readJson(abs);
}

// Vertical flag derived from the configured pageSetFile (stable, non-fragile).
// Examples: pi_v1.json -> "pi", uscis_medical_v1.json -> "uscis_medical".
function deriveVerticalKey(pageSetFile) {
  const base = path.basename(String(pageSetFile || ""));
  return base
    .replace(/\.json$/i, "")
    .replace(/_v\d+$/i, "")
    .replace(/_v\d+_llm_optimized$/i, "")
    .replace(/_llm_optimized$/i, "")
    .trim();
}

const PI_NO_ENDORSE_LINE = "We do not guarantee outcomes. " + piOffer.PI_LISTING_DISCLOSURE;

function isPersonalInjury(verticalKey) {
  return String(verticalKey || "").toLowerCase() === "pi";
}

// Does this pack actually WRITE /states/<ST>/next-steps/index.html?
//
// Only the PI branch does (search: outPathForPiStateNextSteps). Every pack
// builds generic /states/<ST>/ hubs, but only PI builds the per-state
// next-steps page underneath them.
//
// This predicate exists so the link and the page are decided by the SAME
// condition. b3c79e3 pointed every state page's primary conversion CTA at
// /states/<ST>/next-steps/ to de-orphan the 50 PI pages, but the href branch
// keyed off pageKind alone. That shipped a CTA to a page four of five packs
// never build: 50 dead conversion links each on hormonesivhair.com,
// neuroevalguides.com and uscisexam.com, and 17 on dentistryguides.com.
// The href must never be assembled from a route pattern that the build is not
// also asked to produce.
function packBuildsStateNextStepsPages(verticalKey) {
  return isPersonalInjury(verticalKey);
}

// Routes this site has folded into a hub: generated pages the consolidation
// ledger records as 301'd away (`folded[]` with generated_route: true in
// data/search_intelligence/<host>/consolidation_candidates.json).
//
// A folded route must stop being BUILT, stop being LINKED and start being
// REDIRECTED, all from one list, for the reason the comment on
// packBuildsStateNextStepsPages() records: when the href and the page are decided
// separately the build ships CTAs to pages it never wrote. The ledger is that one
// list, the pack's legacyRedirects carries the 301, and
// scripts/validation/site_hygiene_registry_contract.js fails the build if a folded
// row has no matching redirect or is still produced in dist/.
const _foldedRoutesByHost = new Map();
function foldedGeneratedRoutes() {
  // The active pack's host, resolved the same way reviewedByForPack() resolves its
  // pack, so every caller reads one list without having to carry siteUrl.
  const cfg = getPackSiteConfig(process.env.PAGE_SET_FILE || '');
  const host = String((cfg && cfg.siteUrl) || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!host) return new Set();
  if (_foldedRoutesByHost.has(host)) return _foldedRoutesByHost.get(host);
  const out = new Set();
  const p = path.join(DATA_DIR, 'search_intelligence', host, 'consolidation_candidates.json');
  try {
    if (fs.existsSync(p)) {
      for (const row of (readJson(p).folded || [])) {
        if (row && row.generated_route === true && row.route) {
          out.add(normalizeStateRoute('/' + String(row.route).replace(/^\/+|\/+$/g, '') + '/'));
        }
      }
    }
  } catch (e) {
    throw new Error('build_city_sites: ' + host + ' consolidation ledger is unreadable, so folded routes cannot be honoured: ' + e.message);
  }
  _foldedRoutesByHost.set(host, out);
  return out;
}

function isFoldedRoute(route) {
  const r = normalizeStateRoute('/' + String(route || '').replace(/^\/+|\/+$/g, '') + '/');
  return foldedGeneratedRoutes().has(r);
}

// --- Authority-safe Connection Bubble (conversion layer) ---
// Provider type labels are contract-locked (must match request page enum exactly).
function providerTypeLabelForVertical(verticalKey) {
  const vk = String(verticalKey || '').toLowerCase();
  if (vk === 'pi') return 'Personal Injury Attorney';
  if (vk === 'dentistry') return 'Dentist (Cosmetic, Implant, or General Care)';
  if (vk === 'neuro') return neuroServices.NEURO_PROVIDER_TYPE;
  if (vk === 'trt') return 'Hormone / Wellness Clinic';
  if (vk === 'uscis_medical') return 'USCIS Medical Exam Provider';
  if (senior.isSeniorLiving(vk)) return 'Senior Living Community';
  // Training/unknown packs: keep a generic label without implying a vertical.
  return 'provider';
}

function shouldRenderConnectionBubble(opts) {
  const pageKind = String(opts?.pageKind || '');
  const route = String(opts?.route || '').replace(/^\/+|\/+$/g, '');
  // Required surfaces:
  //  - Vertical home: /
  //  - Vertical guides hub: /guides/
  //  - Guide detail: /guides/<slug>/
  //  - City hub: /<city>/
  //  - State hub: /states/<ST>/
  if (pageKind === 'global') {
    return (route === '' || route === 'guides' || /^guides\/[^/]+$/.test(route));
  }
  if (pageKind === 'city') {
    return (route === '');
  }
  if (pageKind === 'state') {
    return /^states\/[A-Za-z]{2}$/.test(route);
  }
  return false;
}

function inferPageKindFromSrc(src) {
  const clean = String(src || '').trim();
  if (!clean || clean === '/') return 'global';
  if (clean === '/guides/') return 'global';
  if (clean === '/faq/') return 'global';
  if (clean === '/methodology/') return 'global';
  if (clean === '/request-assistance/') return 'request_assistance';
  if (clean.endsWith('/next-steps/')) return 'next_steps';
  if (/^\/guides\/[^/]+\/$/.test(clean)) return 'guide';
  if (/^\/states\/[A-Za-z]{2}\/$/.test(clean)) return 'state';
  if (/^\/[a-z0-9-]+\/$/.test(clean)) return 'city';
  return 'global';
}

function inferPageSlugFromSrc(src) {
  const clean = String(src || '').trim();
  if (!clean || clean === '/') return 'home';
  return clean.replace(/^\/+|\/+$/g, '') || 'home';
}

function inferMarketSlugFromSrc(src) {
  const clean = String(src || '').trim();
  const m = clean.match(/^\/([a-z0-9-]+)\//i);
  return m ? String(m[1]).toLowerCase() : '';
}

function buildTrackedHref(basePath, params) {
  const qs = [];
  Object.entries(params || {}).forEach(([k, v]) => {
    const val = String(v || '').trim();
    if (!val) return;
    qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(val));
  });
  return String(basePath || '') + (qs.length ? ('?' + qs.join('&')) : '');
}

function buildRequestAssistanceContext(verticalKey, ctx) {
  const label = providerTypeLabelForVertical(verticalKey);
  const labelLower = (label === 'provider') ? 'a provider' : label.toLowerCase();
  const src = String(ctx?.src || '').trim();
  const pt = (label === 'provider') ? '' : label;
  const pageKind = String(ctx?.pageKind || inferPageKindFromSrc(src));
  const pageSlug = String(ctx?.pageSlug || inferPageSlugFromSrc(src));
  const marketSlug = String(ctx?.marketSlug || inferMarketSlugFromSrc(src));
  const intentType = String(ctx?.intentType || 'direct_match');
  const buttonSource = String(ctx?.buttonSource || 'primary_cta');
  const href = buildTrackedHref('/request-assistance/', {
    pt,
    src,
    intent: intentType,
    button: buttonSource,
    vertical: senior.isSeniorLiving(verticalKey) ? senior.PUBLIC_ID : verticalKey,
    page_kind: pageKind,
    page_slug: pageSlug,
    market: marketSlug
  });
  const isTrainingBuild = String(process.env.LKG_ENV || '').toLowerCase() === 'training';
  // A state page used to send its conversion CTA to the global /next-steps/,
  // even though a per-state next-steps page is built and sitemapped for all 50
  // states. Nothing linked to those 50 pages: measured on the pi pack, they were
  // 50 of the 52 orphans, and they held the pack to 81.0% of pages within three
  // clicks while every other pack sat near 99%. They are conversion pages, so an
  // unreachable one is a dead conversion path, not just a dead URL.
  //
  // City pages already do the right thing (/<city>/next-steps/), and
  // scripts/export_buyout_click_audit_urls.js already declares the state route
  // as /states/<ST>/next-steps/. This makes the state branch agree with both.
  //
  // Rewritten 2026-09-03. Two pattern assumptions in the previous form each
  // shipped a CTA to a page no pack builds:
  //
  //  1. `pageKind === 'state'` alone chose /states/<ST>/next-steps/. Only the PI
  //     branch writes those pages, so trt, neuro and uscis_medical each shipped
  //     50 dead conversion CTAs and dentistry 17 -- one on every state hub.
  //  2. The fallback `marketSlug ? '/<marketSlug>/next-steps/'` is only true for
  //     city pages. On a state page marketSlug is the literal 'states', so that
  //     branch produces /states/next-steps/, which is not a page either.
  //
  // The base path is now chosen by page kind against what the build actually
  // writes, and scripts/validation/link_audit.js hard-fails the build if any of
  // these resolve to a file the same build did not produce.
  const stateAbbrCandidate = (pageKind === 'state' && packBuildsStateNextStepsPages(verticalKey))
    ? ((String(src).match(/^\/states\/([A-Za-z]{2})\//) || [])[1] || '')
    : '';
  // A state whose next-steps page has been folded away keeps no link to it: the
  // CTA falls through to the shared /next-steps/ hub below.
  const stateAbbrForNextSteps = (stateAbbrCandidate && !isFoldedRoute(stateRoute(stateAbbrCandidate, 'next-steps')))
    ? stateAbbrCandidate
    : '';
  let nextStepsBasePath;
  if (isTrainingBuild) {
    // Sandbox packs render a single shared next-steps surface.
    nextStepsBasePath = '/next-steps/';
  } else if (stateAbbrForNextSteps) {
    // PI only: /states/<ST>/next-steps/ is written by outPathForPiStateNextSteps.
    nextStepsBasePath = '/' + stateRoute(stateAbbrForNextSteps, 'next-steps') + '/';
  } else if (pageKind === 'city' && marketSlug) {
    // Every pack writes /<city-slug>/next-steps/ for each of its cities.
    nextStepsBasePath = '/' + marketSlug + '/next-steps/';
  } else {
    // State hubs without a per-state page, guides, and global pages all route to
    // the one next-steps hub every pack builds.
    nextStepsBasePath = '/next-steps/';
  }
  const nextStepsHref = buildTrackedHref(nextStepsBasePath, {
    src,
    intent: 'decision_hub',
    button: 'next_steps_cta',
    vertical: senior.isSeniorLiving(verticalKey) ? senior.PUBLIC_ID : verticalKey,
    page_kind: pageKind,
    page_slug: pageSlug,
    market: marketSlug
  });
  return { label, labelLower, src, pt, href, nextStepsHref, pageKind, pageSlug, marketSlug, intentType, buttonSource, verticalKey };
}

// Senior-living families ask about communities, not "a provider".
function conversionCopyForContext(pageType, verticalKey, ctx) {
  const copy = conversionCopyForContextBase(pageType, verticalKey, ctx);
  if (!senior.isSeniorLiving(verticalKey) || !copy || typeof copy !== 'object') return copy;
  const swap = (v) => (typeof v === 'string' ? v.replace(/a provider\b/g, 'a community').replace(/A Provider\b/g, 'a Community').replace(/\bproviders\b/g, 'communities').replace(/\bprovider\b/g, 'community') : v);
  const out = {};
  for (const [k, v] of Object.entries(copy)) out[k] = (k === 'variant' || k === 'href') ? v : swap(v);
  return out;
}

function conversionCopyForContextBase(pageType, verticalKey, ctx) {
  const info = buildRequestAssistanceContext(verticalKey, ctx);
  const marketLabel = String(ctx?.marketLabel || '').trim();
  const marketShort = marketLabel ? marketLabel.split(',')[0].trim() : 'your area';
  const lowerProvider = info.labelLower;

  if (pageType === 'city-primary') {
    return {
      eyebrow: 'Start here',
      heading: 'View your next steps for ' + escapeHtml(marketShort),
      body: 'Use the dedicated next-steps path once you understand the basics for ' + escapeHtml(marketShort) + '.',
      button: 'View Your Next Steps',
      variant: 'primary'
    };
  }

  if (pageType === 'city-inline') {
    return {
      eyebrow: 'Need help now?',
      heading: 'Send a request about providers in ' + escapeHtml(marketShort),
      body: 'Send a request after you review the local framework, directory examples, and FAQs for ' + escapeHtml(marketShort) + '.',
      button: 'Send a Request',
      variant: 'inline'
    };
  }

  if (pageType === 'state-primary') {
    return {
      eyebrow: 'Start here',
      heading: 'View your next steps for ' + escapeHtml(marketLabel || 'this state'),
      // Short and named for the state: the 16-word routing sentence was the
      // same on every state hub (Search Readiness q1, 24 Nov 2026).
      body: 'The ' + escapeHtml(marketLabel || 'state') + ' checklist and request form, on one page.',
      button: 'View Your Next Steps',
      variant: 'primary'
    };
  }

  if (pageType === 'state-inline') {
    return {
      eyebrow: 'Need help now?',
      heading: 'Send a request about providers in ' + escapeHtml(marketLabel || 'this state'),
      body: 'Read the ' + escapeHtml(marketLabel || 'state') + ' city pages first.',
      button: 'Send a Request',
      variant: 'inline'
    };
  }

  if (pageType === 'guides-hub-primary') {
    return {
      eyebrow: 'Use the guides, then act',
      heading: 'Use the guides, then send us a request',
      body: 'When you are ready to move from research to action, send us a request about a ' + escapeHtml(lowerProvider) + '.',
      button: 'Send a Request',
      variant: 'primary'
    };
  }

  if (pageType === 'guides-hub-inline') {
    return {
      eyebrow: 'Next step',
      heading: 'View your next steps after you review the guides',
      body: 'Use the dedicated next-steps page when you want the full form, comparison path, and lookup tools in one place.',
      button: 'View Your Next Steps',
      variant: 'inline'
    };
  }

  if (pageType === 'global-primary') {
    return {
      eyebrow: 'Start here',
      heading: 'View your next steps',
      body: 'Use the dedicated next-steps path after you review the homepage short answer, provider preview, and state routing.',
      button: 'View Your Next Steps',
      variant: 'primary'
    };
  }

  if (pageType === 'global-inline') {
    return {
      eyebrow: 'Need help now?',
      heading: 'Send a request',
      body: 'This site is educational first, but you can still send a request after you narrow into the right state, city, or guide.',
      button: 'Send a Request',
      variant: 'inline'
    };
  }

  if (pageType === 'guide-primary') {
    return {
      eyebrow: 'Use the guide, then decide',
      heading: 'Use this guide, then send us a request',
      body: 'If this guide answers the basics and you want help finding a ' + escapeHtml(lowerProvider) + ', send us a request.',
      button: 'Send a Request',
      variant: 'primary'
    };
  }

  if (pageType === 'guide-inline') {
    return {
      eyebrow: 'Next step',
      heading: 'View your next steps once this guide gives you the basics',
      body: 'Use the dedicated next-steps page when you want the full form, comparison path, and lookup tools in one place.',
      button: 'View Your Next Steps',
      variant: 'inline'
    };
  }

  return {
    eyebrow: 'Need help?',
    heading: 'Send a request',
    body: 'Send us a request when you want help finding a provider.',
    button: 'Send a Request',
    variant: 'inline'
  };
}

function renderConversionCtaHtml(conversionTemplate, verticalKey, ctx) {
  if (senior.isSeniorLiving(verticalKey)) {
    const marker = ctx?.marker || 'data-inline-conversion-cta="true"';
    return seniorBinders.cta(ctx?.src || '/').replace('data-senior-binder-cta="true"', 'data-senior-binder-cta="true" ' + marker);
  }
  const info = buildRequestAssistanceContext(verticalKey, ctx);
  const copy = conversionCopyForContext(String(ctx?.pageType || ''), verticalKey, ctx);
  let html = String(conversionTemplate || '');
  html = html.replace(/%%CTA_VARIANT%%/g, escapeHtml(copy.variant || 'inline'));
  html = html.replace(/%%CTA_MARKER%%/g, String(ctx?.marker || 'data-inline-conversion-cta="true"'));
  html = html.replace(/%%CTA_EYEBROW%%/g, copy.eyebrow || 'Next step');
  html = html.replace(/%%CTA_HEADING%%/g, copy.heading || 'Use the request-assistance tool');
  html = html.replace(/%%CTA_BODY%%/g, copy.body || '');
  html = html.replace(/%%CTA_BUTTON%%/g, copy.button || 'Request assistance');
  const isNextSteps = /next steps/i.test(String(copy.button || ''));
  html = html.replace(/%%CTA_HREF%%/g, escapeHtml(isNextSteps ? info.nextStepsHref : info.href));
  html = html.replace(/%%PROVIDER_TYPE_LABEL%%/g, escapeHtml(info.pt));
  html = html.replace(/%%PAGE_SRC%%/g, escapeHtml(info.src));
  html = html.replace(/%%BUTTON_SOURCE%%/g, escapeHtml(isNextSteps ? 'next_steps_cta' : info.buttonSource));
  html = html.replace(/%%INTENT_TYPE%%/g, escapeHtml(isNextSteps ? 'decision_hub' : info.intentType));
  html = html.replace(/%%MARKET_SLUG%%/g, escapeHtml(info.marketSlug));
  html = html.replace(/%%PAGE_KIND%%/g, escapeHtml(info.pageKind));
  html = html.replace(/%%VERTICAL_KEY%%/g, escapeHtml(info.verticalKey));
  return html;
}

function injectPrimaryConversionCta(mainHtml, conversionTemplate, verticalKey, ctx) {
  const marker = 'data-primary-conversion-cta="true"';
  if (String(mainHtml || '').includes(marker)) return String(mainHtml || '');
  const html = renderConversionCtaHtml(conversionTemplate, verticalKey, { ...ctx, pageType: ctx.pageType, marker });
  const out = String(mainHtml || '');
  if (out.includes('%%PRIMARY_CTA%%')) return out.replace(/%%PRIMARY_CTA%%/g, html);
  const anchors = [
    /(<section[^>]*data-short-answer="true"[\s\S]*?<\/section>)/i,
    /(<section[^>]*data-citation-summary="true"[\s\S]*?<\/section>)/i,
    /(<section class="hero"[\s\S]*?<\/section>)/i
  ];
  for (const re of anchors) {
    if (re.test(out)) return out.replace(re, '$1\n' + html);
  }
  return out + '\n' + html;
}

function injectInlineConversionCta(mainHtml, conversionTemplate, verticalKey, ctx) {
  const marker = 'data-inline-conversion-cta="true"';
  const out = String(mainHtml || '');
  if (out.includes(marker)) return out;
  const html = renderConversionCtaHtml(conversionTemplate, verticalKey, { ...ctx, pageType: ctx.pageType, marker });
  if (out.includes('%%MID_NEXT_STEPS%%')) return out.replace(/%%MID_NEXT_STEPS%%/g, html);
  const anchors = [
    /(<section[^>]*data-citation-summary="true"[\s\S]*?<\/section>)/i,
    /(<section[^>]*data-short-answer="true"[\s\S]*?<\/section>)/i,
    /(<section class="hero"[\s\S]*?<\/section>)/i
  ];
  for (const re of anchors) {
    if (re.test(out)) return out.replace(re, '$1\n' + html);
  }
  return out + '\n' + html;
}

function renderConnectionBubbleHtml(connectionBubbleTemplate, verticalKey, ctx) {
  if (senior.isSeniorLiving(verticalKey)) return seniorBinders.cta(ctx?.src || '/').replace('<section ', '<section data-connection-bubble="true" ');
  const info = buildRequestAssistanceContext(verticalKey, ctx);

  let html = String(connectionBubbleTemplate || '');
  html = html.replace(/%%PROVIDER_TYPE_LABEL_LOWER%%/g, escapeHtml(info.labelLower));
  html = html.replace(/%%REQUEST_ASSISTANCE_HREF%%/g, escapeHtml(info.href));

  // Attach data attributes for tracking (defensive: inject into the primary button).
  if (!/data-provider-type=/.test(html)) {
    html = html.replace(
      /class="button button-primary connection-bubble__button"/,
      'class="button button-primary connection-bubble__button" data-provider-type="' + escapeHtml(info.pt) + '" data-page-slug="' + escapeHtml(info.pageSlug) + '" data-button-source="connection_bubble" data-intent-type="direct_match" data-market-slug="' + escapeHtml(info.marketSlug) + '" data-page-kind="' + escapeHtml(info.pageKind) + '" data-vertical-key="' + escapeHtml(info.verticalKey) + '"'
    );
  }

  return html;
}

// City hub feature toggles (future-proof)
// - directory: generates/keeps city directory routes & PI directory blocks
// - stateLookup: keeps the official state lookup accordion/CTA
// Hard rule: never allow BOTH directory and stateLookup on the same city page.
function getCityFeatures(pageSet, verticalKey) {
  const f = (pageSet && typeof pageSet.cityFeatures === 'object' && pageSet.cityFeatures) ? pageSet.cityFeatures : {};

  const directory = (typeof f.directory === 'boolean') ? f.directory : isPersonalInjury(verticalKey);
  const stateLookup = (typeof f.stateLookup === 'boolean') ? f.stateLookup : !isPersonalInjury(verticalKey);

  if (directory && stateLookup) {
    throw new Error('Invalid page set: cityFeatures.directory and cityFeatures.stateLookup cannot both be true.');
  }

  return { directory: !!directory, stateLookup: !!stateLookup };
}

function stripStateLookupBlocks(html) {
  let out = String(html || '');
  out = out.replace(/\n?<details class="accordion" id="state-lookup">[\s\S]*?<\/details>\n?/gi, "\n");
  out = out.replace(/\n?<section class="section">\s*%%AD:state_lookup_cta%%\s*<\/section>\n?/gi, "\n");
  out = out.replace(/\n?<a[^>]*href="#state-lookup"[^>]*>[\s\S]*?<\/a>\n?/gi, "\n");
  out = out.replace(/\n{3,}/g, "\n\n");
  return out;
}

function stripDirectoryBlocks(html) {
  let out = String(html || '');
  out = out.replace(/\n?<div class="pi-home-directory">[\s\S]*?<\/div>\n?/gi, "\n");
  // Remove stand-alone directory containers if present
  out = out.replace(/\n?<div id="verified-listings">[\s\S]*?<\/div>\n?/gi, "\n");
  out = out.replace(/\n?<div id="verified-listings"><\/div>\n?/gi, "\n");
  out = out.replace(/\n?<div id="other-listings">[\s\S]*?<\/div>\n?/gi, "\n");
  out = out.replace(/\n?<div id="other-listings"><\/div>\n?/gi, "\n");
  out = out.split('%%PI_PRIMARY_CTA%%').join('');
  // Remove any in-page links to directory routes (defensive)
  out = out.replace(/\n?<a[^>]*href="[^"]*\/directory\/?"[^>]*>[\s\S]*?<\/a>\n?/gi, "\n");
  out = out.replace(/\n{3,}/g, "\n\n");
  return out;
}

const LEGAL_ROUTES = new Set(['privacy', 'terms', 'disclaimer']);

function renderStateLookupCta(city, verticalKey) {
  // Each profession has its own board. Shared state defaults include dental
  // registries and must not override the pack-specific verification sources.
  const lookup = loadLicensingLookup(verticalKey);
  const row = lookup && lookup[String(city && city.state || "").toUpperCase()];
  const url = normalizeUrl(lookup ? (row && row.license || "") : (city && city.licenseLookupUrl));
  const stateName = escapeHtml(city && (city.stateName || city.state) || "");
  const title = stateName ? ("Verify a provider's license (" + stateName + ")") : "Verify a provider's license";
  if (!url) {
    return (
      '<div class="state-lookup-cta" data-state-lookup-cta="true">' +
      '<h3 class="lookup-title">' + title + '</h3>' +
      '<p class="muted">We have no official ' + (stateName || 'state') + ' lookup link on file yet.</p>' +
      '</div>'
    );
  }
  return (
    '<div class="state-lookup-cta" data-state-lookup-cta="true">' +
    '<h3 class="lookup-title">' + title + '</h3>' +
    // One line: the two paragraphs of lookup instructions were the same on
    // every city page (Search Readiness q1, 7 Nov 2026).
    '<p><a class="button button-secondary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">Open the official ' + stateName + ' database</a></p>' +
    '</div>'
  );
}

function stripPiOnlyDisallowedBlocks(html) {
  let out = String(html || "");
  // Remove any "Start here" CTA block (used by non-PI verticals)
  out = out.replace(/\n?<section class="section start-here">[\s\S]*?<\/section>\n?/gi, "\n");
  // Remove any state-lookup accordion/section that may have been added by mistake
  out = out.replace(/\n?<details class="accordion" id="state-lookup">[\s\S]*?<\/details>\n?/gi, "\n");
  out = out.replace(/\n?<section class="section">\s*%%AD:state_lookup_cta%%\s*<\/section>\n?/gi, "\n");
  // Remove any in-page links pointing at the removed accordion
  out = out.replace(/\n?<a[^>]*href="#state-lookup"[^>]*>[\s\S]*?<\/a>\n?/gi, "\n");
  // Normalize excess whitespace
  out = out.replace(/\n{3,}/g, "\n\n");
  return out;
}

function loadGlobalPagesDir(pageSet) {
  // pageSet.globalPagesDir can be relative (recommended) like:
  // "data/page_sets/examples/dentistry_global_pages"
  if (pageSet && pageSet.globalPagesDir) {
    const gp = path.isAbsolute(pageSet.globalPagesDir)
      ? pageSet.globalPagesDir
      : path.join(REPO_ROOT, pageSet.globalPagesDir);
    return gp;
  }
  return path.join(DATA_DIR, "global_pages");
}

function loadPromotedReadyCities(verticalKey) {
  const normalizeVertical = (value) => String(value || '').trim().toLowerCase().replace(/_/g, '-');
  const vk = normalizeVertical(verticalKey);
  if (!vk) return [];
  if (!fs.existsSync(COVERAGE_PROMOTED_PATH) || !fs.existsSync(COVERAGE_RUNTIME_SUPPORT_PATH)) return [];
  try {
    const promotedRows = parseCsvRows(fs.readFileSync(COVERAGE_PROMOTED_PATH, 'utf8'))
      .filter((row) => normalizeVertical(row.vertical || '') === vk)
      .filter((row) => String(row.publish_enabled || '').trim().toLowerCase() === 'true');
    const supportRows = parseCsvRows(fs.readFileSync(COVERAGE_RUNTIME_SUPPORT_PATH, 'utf8'))
      .filter((row) => normalizeVertical(row.vertical || '') === vk)
      .filter((row) => String(row.runtime_ready || '').trim().toLowerCase() === 'true');
    const supportBySlug = new Map(supportRows.map((row) => [String(row.city_slug || '').trim(), row]));
    return promotedRows
      .filter((row) => supportBySlug.has(String(row.city_slug || '').trim()))
      .map((row) => ({
        slug: String(row.city_slug || '').trim(),
        state: String(row.state_code || '').trim().toUpperCase(),
        status: 'live'
      }))
      .filter((row) => row.slug);
  } catch (err) {
    console.warn('WARN: failed to load promoted ready cities:', err.message);
    return [];
  }
}

function loadCities(pageSet, verticalKey) {
  const baseCities = readJson(BASE_CITIES_PATH);
  const usStates = readJson(path.join(DATA_DIR, 'us_states.json'));
  const usStatesByAbbr = new Map(
    Object.entries(usStates || {}).map(([abbr, name]) => [String(abbr).toUpperCase(), { abbr: String(abbr).toUpperCase(), name: String(name) }])
  );

  const titleCase = (s) => String(s || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.length ? (w[0].toUpperCase() + w.slice(1).toLowerCase()) : w)
    .join(' ');

  const inferCityMetaFromSlug = (slug) => {
    const parts = String(slug || '').split('-').filter(Boolean);
    const state = (parts.length ? parts[parts.length - 1] : '').toUpperCase();
    const cityRaw = parts.slice(0, -1).join(' ');
    // Very small normalizations to avoid ugly labels.
    const city = titleCase(cityRaw.replace(/\bst\b/gi, 'St').replace(/\bft\b/gi, 'Ft'));
    const st = usStatesByAbbr.get(state);
    const stateName = st ? String(st.name || st.state || '') : '';
    return {
      slug: String(slug),
      city,
      state,
      stateName,
      marketLabel: city && state ? `${city}, ${state}` : String(slug || ''),
    };
  };

  let packCities = [];
  if (pageSet && pageSet.citiesFile) {
    const cf = path.isAbsolute(pageSet.citiesFile)
      ? pageSet.citiesFile
      : path.join(REPO_ROOT, pageSet.citiesFile);
    if (!fs.existsSync(cf)) throw new Error(`citiesFile not found: ${cf}`);
    packCities = readJson(cf);
  }
  const promotedReadyCities = loadPromotedReadyCities(verticalKey);
  const bySlug = new Map();
  // Pack cities first so pack can override fields, then promoted ready cities, then base top10.
  for (const c of (packCities || [])) bySlug.set(String(c.slug), c);
  // A fenced pack (citiesExclusive) publishes exactly its own city list: the
  // senior-living site is hyperlocal to Memphis, and the shared top-10 national
  // cities would put Atlanta and Boston pages on a Memphis care-home site.
  if (!(pageSet && pageSet.citiesExclusive === true)) {
    for (const c of (promotedReadyCities || [])) if (!bySlug.has(String(c.slug))) bySlug.set(String(c.slug), c);
    for (const c of (baseCities || [])) if (!bySlug.has(String(c.slug))) bySlug.set(String(c.slug), c);
  }
  // Ensure we always have minimally usable city metadata (city/state labels).
  // Some packs provide cities files that only contain slugs.
  return Array.from(bySlug.values()).map((c) => {
    const slug = String(c.slug || '');
    const needs = !c || !c.city || !c.state;
    if (!needs) return c;
    const inferred = inferCityMetaFromSlug(slug);
    return { ...inferred, ...c };
  });
}

function applyCityTokens(str, city) {
  let out = String(str || "");
  // senior-living: what the page covers (both, or one care type) for its titles.
  //
  // The guard used to name two token prefixes, so a third senior token shipped
  // to the page unreplaced - the literal "%%NEXT_STEPS_META%%" became the meta
  // description. Ask the token map what it provides instead of restating it
  // here: one definition, and adding a token cannot miss this call site again.
  if (out.includes("%%")) {
    for (const [tok, val] of Object.entries(senior.pageTopicTokens(city))) {
      if (out.includes(tok)) out = out.split(tok).join(val);
    }
  }
  return out
    .split("{{city}}").join(city.city)
    .split("{{state}}").join(city.state)
    .split("{{stateName}}").join(city.stateName || "")
    .split("{{marketLabel}}").join(city.marketLabel || "")
    .split("%%CITY%%").join(city.city)
    .split("%%STATE%%").join(city.state)
    .split("%%STATE_NAME%%").join(city.stateName || "")
    .split("%%MARKET_LABEL%%").join(city.marketLabel || "")
    // "in Germantown, TN" for a city, "near Regional One Health" for a page
    // anchored on a place that is not a city (senior-living hospital pages).
    .split("%%PLACE_PHRASE%%").join(city.placePhrase || ("in " + (city.marketLabel || "")))
    .split("%%SLUG%%").join(city.slug);
}

function buildCanonical(siteUrl, city, route) {
  const base = String(siteUrl || "").replace(/\/+$/, "") + "/";
  const slug = city.slug;
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (!r) return base + slug + "/";
  return base + slug + "/" + r + "/";
}
function buildCanonicalGlobal(siteUrl, route) {
  const base = String(siteUrl || "").replace(/\/+$/, "") + "/";
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (!r) return base;
  return base + r + "/";
}

function buildOrganizationSchema(siteUrl, brandName) {
  // A publication's identity comes from data/entity/<pack>/entity.json, the one
  // list the renderer, scripts/validation/entity_graph_contract.js and the weekly
  // scripts/entity_backlink_watch.mjs all read (scripts/lib/entity_graph.js):
  // @id, name, logo, description, parentOrganization (The Industry Guides) and
  // sameAs = real external profiles only. The umbrella hub used to be emitted as
  // sameAs; it is the parent company, not a profile of this site (authority
  // audit, 30 Oct 2026), so it now travels as parentOrganization.
  const packKey = getPackKeyFromPageSet(process.env.PAGE_SET_FILE || "");
  const fromEntity = packKey ? entityGraph.organizationNode(packKey) : null;
  if (fromEntity) return fromEntity;
  // Not a publication (the starter training pack): name, url and logo only.
  const base = siteUrl.replace(/\/+$/, "") + "/";
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: brandName,
    url: base,
    // scripts/install_site_head_assets.js copies the active host's icon-512.png
    // to the output root for every pack, so this URL is a real file.
    logo: {
      "@type": "ImageObject",
      url: base + "icon-512.png",
      width: 512,
      height: 512
    }
  };
}
function buildWebSiteSchema(siteUrl, brandName) {
  const base = siteUrl.replace(/\/+$/, "") + "/";
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: brandName,
    url: base,
    inLanguage: "en-US",
    // correctionsPolicy, ethicsPolicy and ownershipFundingInfo are Organization
    // properties in schema.org, not WebSite ones. Set on the WebSite they were a
    // schema.org validation error on every page (Ahrefs, 14 Oct 2026: 436
    // uscisexam pages, 783 theaccidentguides pages). They belong to the
    // publisher. Guarded by scripts/validation/structured_data_vocab_contract.js.
    publisher: {
      "@type": "Organization",
      name: brandName,
      url: base,
      correctionsPolicy: base + "editorial-policy/#corrections",
      ethicsPolicy: base + "editorial-policy/",
      ownershipFundingInfo: base + "editorial-policy/#funding"
    },
    publishingPrinciples: base + "methodology/",
    // Brand capture: the spellings people search for this site by, from
    // scripts/lib/pack_site_config.js (only packs that declare them).
    ...(alternateNamesForSite(siteUrl).length ? { alternateName: alternateNamesForSite(siteUrl) } : {})
  };
}
function alternateNamesForSite(siteUrl) {
  const host = String(siteUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const { PACK_SITE_CONFIG } = require('./lib/pack_site_config');
  const cfg = Object.values(PACK_SITE_CONFIG).find((c) => String(c.siteUrl || '').includes('//' + host));
  return (cfg && Array.isArray(cfg.alternateNames)) ? cfg.alternateNames : [];
}
function buildWebPageSchema(siteUrl, brandName, city, route, title, description) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description,
    datePublished: BUILD_ISO,
    dateModified: BUILD_ISO,
    url: buildCanonical(siteUrl, city, route),
    isPartOf: { "@type": "WebSite", name: brandName, url: siteUrl.replace(/\/+$/, "") + "/" },
    ...authorForPack(siteUrl, brandName),
    ...reviewedByForPack()
  };
}

// The page's AUTHOR is the publication's editorial desk, which is exactly what
// the visible byline says ("By the <brand> editorial desk", entity_graph.bylineHtml).
// Guide and city-hub pages already declared it through their Article node, so the
// Monday quality sample scored them c6 PASS; /<city>/next-steps/ and /states/<ST>/
// pages carry only a WebPage node, which had no author at all, so the same honest
// byline read as "no named author or reviewer is visible" (Search Readiness q1,
// 3 Nov 2026, theaccidentguides + hormonesivhair + uscisexam + neuroevalguides).
//
// This names the ORGANISATION, never a person. reviewedByForPack() above is the
// only thing that may name a human, and only from data/entity/<pack>/reviewers.json
// with written consent on file - those files ship empty on purpose and a page never
// claims a credentialed reviewer who has not agreed in writing.
function authorForPack(siteUrl, brandName) {
  const name = String(brandName || '').trim();
  if (!name) return {};
  return { author: { "@type": "Organization", name, url: String(siteUrl || '').replace(/\/+$/, "") + "/" } };
}
// reviewedBy appears only for a reviewer in data/entity/<pack>/reviewers.json
// with written consent on file. That file ships empty: no person is ever
// claimed on a page until a real, credentialed one has agreed in writing.
function reviewedByForPack() {
  const packKey = getPackKeyFromPageSet(process.env.PAGE_SET_FILE || "");
  const reviewers = packKey ? entityGraph.consentedReviewers(packKey) : [];
  return reviewers.length ? { reviewedBy: reviewers.map(entityGraph.personNode) } : {};
}
function buildWebPageSchemaGlobal(siteUrl, brandName, route, title, description) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description,
    datePublished: BUILD_ISO,
    dateModified: BUILD_ISO,
    url: buildCanonicalGlobal(siteUrl, route),
    isPartOf: { "@type": "WebSite", name: brandName, url: siteUrl.replace(/\/+$/, "") + "/" },
    ...authorForPack(siteUrl, brandName),
    ...reviewedByForPack(),
    // Homepage: the definition paragraph under the H1 and the short-answer FAQ
    // are the read-aloud surface. validate:homepage-definition checks that every
    // selector here resolves on the rendered page.
    ...(String(route || "").replace(/^\/+|\/+$/g, "") === "" ? {
      speakable: { "@type": "SpeakableSpecification", cssSelector: HOME_SPEAKABLE_SELECTORS }
    } : {}),
    // A guide page's read-aloud surface is its short answer block and its FAQ -
    // the same two slots the homepage exposes. Every /guides/<slug>/ page carries
    // both, but none of them declared a speakable node, so an answer engine had
    // nothing marked to quote and the Monday sample scored every sampled guide
    // "a guide page with no speakable markup" (Search Readiness q1, 3 Nov 2026:
    // dentistryguides 4 of 5 sampled guides, plus neuroevalguides, hormonesivhair
    // and uscisexam). validate:guide-speakable resolves every selector below
    // against each rendered guide page, so this list cannot drift from the markup.
    ...(/^guides\/.+/.test(String(route || "").replace(/^\/+|\/+$/g, "")) ? {
      speakable: { "@type": "SpeakableSpecification", cssSelector: GUIDE_SPEAKABLE_SELECTORS }
    } : {})
  };
}

// Read from the registry so the selectors the page declares and the selectors
// scripts/validation/homepage_definition_contract.js resolves are one list.
const HOME_SPEAKABLE_SELECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'contracts', 'site_hygiene_registry.json'), 'utf8')).speakable_selectors;

// Same contract for guide pages: scripts/validation/guide_speakable_contract.js
// resolves every selector in this list against each rendered /guides/<slug>/ page.
const GUIDE_SPEAKABLE_SELECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'contracts', 'site_hygiene_registry.json'), 'utf8')).guide_speakable_selectors;
const GUIDES_HUB_SPEAKABLE_SELECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'contracts', 'site_hygiene_registry.json'), 'utf8')).guides_hub_speakable_selectors;

function buildCollectionPageSchemaGlobal(siteUrl, brandName, route, title, description) {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description,
    datePublished: BUILD_ISO,
    dateModified: BUILD_ISO,
    url: buildCanonicalGlobal(siteUrl, route),
    isPartOf: { "@type": "WebSite", name: brandName, url: siteUrl.replace(/\/+$/, "") + "/" },
    ...authorForPack(siteUrl, brandName),
    // The /guides/ hub is sampled as a guide page too ("a guide page with no
    // speakable markup", Search Readiness q1 17 Nov 2026: dentistryguides.com,
    // uscisexam.com, hormonesivhair.com /guides/). Its read-aloud surface is the
    // hub's citation summary; validate:guide-speakable resolves these on the hub.
    ...(String(route || "").replace(/^\/+|\/+$/g, "") === "guides" ? {
      speakable: { "@type": "SpeakableSpecification", cssSelector: GUIDES_HUB_SPEAKABLE_SELECTORS }
    } : {})
  };
}
function buildCollectionPageSchemaCity(siteUrl, brandName, city, route, title, description, verticalKey) {
  const serviceName = isPersonalInjury(verticalKey)
    ? 'Personal injury legal services'
    : (String(verticalKey || '').replace(/_/g, ' ') + ' services').trim();
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description,
    datePublished: BUILD_ISO,
    dateModified: BUILD_ISO,
    url: buildCanonical(siteUrl, city, route),
    about: {
      "@type": "Service",
      name: serviceName,
      areaServed: {
        "@type": "AdministrativeArea",
        name: String(city && (city.marketLabel || city.city || city.slug || ''))
      }
    },
    isPartOf: { "@type": "WebSite", name: brandName, url: siteUrl.replace(/\/+$/, "") + "/" },
    ...authorForPack(siteUrl, brandName)
  };
}

function buildArticleSchemaGlobal(siteUrl, brandName, route, title, description, options) {
  const opts = options || {};
  const pageUrl = buildCanonicalGlobal(siteUrl, route);
  const base = siteUrl.replace(/\/+$/, '') + '/';
  const keywords = Array.isArray(opts.keywords) ? opts.keywords.filter(Boolean).slice(0, 12) : [];
  const articleSection = String(opts.articleSection || 'Guide');
  const aboutName = String(opts.aboutName || title);
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    description,
    inLanguage: 'en-US',
    url: pageUrl,
    mainEntityOfPage: { "@type": "WebPage", "@id": pageUrl },
    articleSection,
    datePublished: BUILD_ISO,
    dateModified: BUILD_ISO,
    author: { "@type": "Organization", name: brandName, url: base },
    publisher: { "@type": "Organization", name: brandName, url: base },
    about: { "@type": "Thing", name: aboutName },
    ...(keywords.length ? { keywords } : {})
  };
}

function buildKeywords(title, description, extras) {
  const raw = []
    .concat(Array.isArray(extras) ? extras : [])
    .concat(String(title || '').split(/[^A-Za-z0-9]+/))
    .concat(String(description || '').split(/[^A-Za-z0-9]+/));
  const stop = new Set(['the','and','for','with','this','that','from','into','your','about','only','guide','city','local','what','when','after','before','into','best','page','pages','overview']);
  const seen = new Set();
  const out = [];
  for (const token of raw) {
    const clean = String(token || '').trim();
    if (!clean) continue;
    if (clean.length < 3 || clean.length > 40) continue;
    const lower = clean.toLowerCase();
    if (stop.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

function renderHeadMeta(opts) {
  const pageType = String((opts && opts.pageType) || 'other');
  const title = escapeHtml(String((opts && opts.title) || ''));
  const description = escapeHtml(String((opts && opts.description) || ''));
  const canonical = escapeHtml(String((opts && opts.canonical) || ''));
  const brandName = escapeHtml(String((opts && opts.brandName) || ''));
  const section = escapeHtml(String((opts && opts.section) || pageType));
  const ogType = pageType === 'guide-detail' ? 'article' : 'website';
  const keywords = buildKeywords(opts && opts.title, opts && opts.description, opts && opts.keywords);
  const keywordString = escapeHtml(keywords.join(', '));
  return [
    '<meta property="og:title" content="' + title + '" />',
    '<meta property="og:description" content="' + description + '" />',
    '<meta property="og:url" content="' + canonical + '" />',
    '<meta property="og:type" content="' + ogType + '" />',
    '<meta property="og:site_name" content="' + brandName + '" />',
    '<meta name="twitter:card" content="summary" />',
    '<meta name="twitter:title" content="' + title + '" />',
    '<meta name="twitter:description" content="' + description + '" />',
    '<meta name="citation_title" content="' + title + '" />',
    '<meta name="citation_public_url" content="' + canonical + '" />',
    '<meta name="citation_author" content="' + brandName + '" />',
    '<meta name="citation_publisher" content="' + brandName + '" />',
    '<meta name="citation_publication_date" content="' + BUILD_ISO + '" />',
    '<meta name="citation_modified_date" content="' + BUILD_ISO + '" />',
    '<meta name="citation_language" content="en-US" />',
    '<meta name="citation_abstract" content="' + description + '" />',
    '<meta name="citation_section" content="' + section + '" />',
    '<meta name="citation_keywords" content="' + keywordString + '" />',
    '<meta name="page-family" content="' + escapeHtml(pageType) + '" />',
    (keywordString ? '<meta name="keywords" content="' + keywordString + '" />' : ''),
    (pageType === 'guide-detail' ? '<meta property="article:published_time" content="' + BUILD_ISO + '" />' : ''),
    (pageType === 'guide-detail' ? '<meta property="article:modified_time" content="' + BUILD_ISO + '" />' : '')
  ].filter(Boolean).join('\n');
}

function buildRequestAssistanceServiceSchema(siteUrl, brandName, route, title, description) {
  const pageUrl = buildCanonicalGlobal(siteUrl, route);
  const base = siteUrl.replace(/\/+$/, '') + '/';
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: title,
    description,
    serviceType: "Local provider routing and request assistance",
    url: pageUrl,
    provider: {
      "@type": "Organization",
      name: brandName,
      url: base
    },
    areaServed: {
      "@type": "Country",
      name: "United States"
    },
    availableChannel: {
      "@type": "ServiceChannel",
      serviceUrl: pageUrl,
      availableLanguage: "en-US"
    },
    audience: {
      "@type": "Audience",
      audienceType: "People seeking help finding a relevant local provider category"
    }
  };
}
function buildBreadcrumbs(siteUrl, city, route, title) {
  const base = siteUrl.replace(/\/+$/, "") + "/";
  const items = [
    { name: "Home", item: base },
    { name: city.linkLabel || city.marketLabel || `${city.city}, ${city.state}`, item: base + city.slug + "/" }
  ];
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (r) items.push({ name: title, item: base + city.slug + "/" + r + "/" });

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((x, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: x.name,
      item: x.item
    }))
  };
}
function buildBreadcrumbsGlobal(siteUrl, route, title) {
  const base = siteUrl.replace(/\/+$/, "") + "/";
  const items = [{ name: "Home", item: base }];
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (r) items.push({ name: title, item: base + r + "/" });
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((x, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: x.name,
      item: x.item
    }))
  };
}

function buildFaqSchema(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map(({ q, a }) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a }
    }))
  };
}


// A page carries ONE FAQPage: a second one is a Search Console "Duplicate field
// FAQPage" error that voids the rich result. City homes used to emit two (the
// one-question answer FAQ and the pack's city FAQ); fold every FAQPage node into
// the first, dropping repeated questions. scripts/validation/demand_families_contract.js
// fails any rendered page with more than one.
function foldFaqPages(ld) {
  const faqs = ld.filter((n) => n && n['@type'] === 'FAQPage');
  if (faqs.length < 2) return ld;
  const seen = new Set();
  const mainEntity = [];
  for (const f of faqs) for (const q of [].concat(f.mainEntity || [])) {
    const key = String(q && q.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    mainEntity.push(q);
  }
  const first = ld.indexOf(faqs[0]);
  return ld.filter((n, i) => i === first || !(n && n['@type'] === 'FAQPage')).map((n, i) => (i === first ? { ...n, mainEntity } : n));
}

function buildAnswerFaqSchema(question, answer) {
  const q = String(question || '').trim();
  const a = String(answer || '').replace(/\s+/g, ' ').trim();
  if (!q || !a) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: q,
        acceptedAnswer: { "@type": "Answer", text: a }
      }
    ]
  };
}

function buildPiDirectoryItemListSchema(opts) {
  const areaName = opts && opts.areaName ? String(opts.areaName) : "";
  const pageName = opts && opts.pageName ? String(opts.pageName) : "";
  const pageUrl = opts && opts.pageUrl ? String(opts.pageUrl) : "";
  const listings = Array.isArray(opts && opts.listings) ? opts.listings : [];

  // Keep it intentionally minimal and non-promotional:
  // - No ratings
  // - No reviews
  // - No "best" language
  // - No competitor destination URLs in structured data
  const items = [];
  let pos = 1;
  const seen = new Set();
  for (const it of listings) {
    if (!it) continue;
    const name = String((it.firm_name || it.name || "")).trim();
    const key = name.toLowerCase();
    if (!name) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      "@type": "ListItem",
      position: pos++,
      item: {
        "@type": "Organization",
        name: name
      }
    });
    if (items.length >= 60) break;
  }

  if (items.length === 0) return null;

  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: pageName,
    ...(pageUrl ? { url: pageUrl } : {}),
    about: {
      "@type": "Service",
      name: "Personal injury legal services",
      areaServed: {
        "@type": "AdministrativeArea",
        name: areaName
      }
    },
    mainEntity: {
      "@type": "ItemList",
      itemListOrder: "https://schema.org/ItemListUnordered",
      numberOfItems: items.length,
      itemListElement: items
    }
  };
}

// Non-PI: Resource ItemList schema (authoritative resources only)
// This intentionally lists ONLY official resources (boards, official locators, internal verification guides),
// not businesses. No ratings, no reviews, no rankings.
function buildResourceItemListSchema(opts) {
  const areaName = opts && opts.areaName ? String(opts.areaName) : "";
  const pageName = opts && opts.pageName ? String(opts.pageName) : "";
  const pageUrl = opts && opts.pageUrl ? String(opts.pageUrl) : "";
  const aboutServiceName = opts && opts.aboutServiceName ? String(opts.aboutServiceName) : "Provider verification resources";
  const resources = Array.isArray(opts && opts.resources) ? opts.resources : [];

  const items = [];
  let pos = 1;
  const seen = new Set();
  for (const it of resources) {
    if (!it) continue;
    const name = String(it.name || "").trim();
    const url = String(it.url || "").trim();
    if (!name || !url) continue;
    const key = (name + "|" + url).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      "@type": "ListItem",
      position: pos++,
      item: {
        "@type": "CreativeWork",
        name,
        url: normalizeUrl(url)
      }
    });
    if (items.length >= 25) break;
  }

  if (items.length === 0) return null;

  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: pageName,
    ...(pageUrl ? { url: pageUrl } : {}),
    about: {
      "@type": "Service",
      name: aboutServiceName,
      areaServed: {
        "@type": "AdministrativeArea",
        name: areaName
      }
    },
    mainEntity: {
      "@type": "ItemList",
      itemListOrder: "https://schema.org/ItemListUnordered",
      numberOfItems: items.length,
      itemListElement: items
    }
  };
}

function renderHeadJsonLd(siteUrl, brandName, city, route, title, description, pageSet, verticalKey, listings) {
  const cleanRoute = (route || "").replace(/^\/+|\/+$/g, "");
  const ld = [
    buildOrganizationSchema(siteUrl, brandName),
    buildWebSiteSchema(siteUrl, brandName),
    buildWebPageSchema(siteUrl, brandName, city, route, title, description),
    buildBreadcrumbs(siteUrl, city, route, title)
  ];

  if (cleanRoute === '' && city) {
    ld.push(buildCollectionPageSchemaCity(siteUrl, brandName, city, route, title, description, verticalKey));
    // A city market page is an article as well as a collection. It runs 1,700
    // to 2,100 words of written editorial - the local comparison checklist, the
    // evaluation framework, the tradeoffs, the localized conclusion - published
    // by a named publisher with a modified date. CollectionPage describes the
    // links on it; Article describes the body, which is the part an answer
    // engine quotes. Both are true of the page, so both are declared.
    //
    // It is deliberately NOT declared on the state hubs (435 words, a routing
    // layer), the next-steps hubs (a conversion form), the guides index (a
    // collection), or the legal and contact pages. Article there would be a
    // claim about what the page is that the page does not support.
    ld.push(buildArticleSchemaGlobal(siteUrl, brandName, `${city.slug}`, title, description, {
      articleSection: 'Local market guide',
      aboutName: String(city.marketLabel || city.slug || title),
      keywords: buildKeywords(title, description, [String(city.marketLabel || ''), String(verticalKey || ''), 'local comparison'])
    }));
  }

  // PI: Add a non-promotional directory ItemList schema to help LLM and search engines
  // answer neutral queries like "list of firms in [city/state]" without implying rankings.
  if (isPersonalInjury(verticalKey) && cleanRoute === "" && city && Array.isArray(listings)) {
    const areaName = String(city.stateName || city.state || "").trim();
    const pageUrl = buildCanonical(siteUrl, city, cleanRoute);
    const schema = buildPiDirectoryItemListSchema({
      areaName: areaName,
      pageName: title,
      pageUrl: pageUrl,
      listings: listings
    });
    if (schema) ld.push(schema);
  const answerSchema = buildAnswerFaqSchema(title, `${title}. ${description}`.trim());
  if (answerSchema) ld.push(answerSchema);
  }

  // Non-PI: Resource ItemList + FAQPage schema on city home pages (pack-controlled)
  const schemaCfg = (pageSet && pageSet.schema) ? pageSet.schema : {};
  const itemListEnabled = schemaCfg && schemaCfg.itemListEnabled === true;
  const faqEnabled = schemaCfg && schemaCfg.faqEnabled === true;

  if (cleanRoute === "" && city) {
    const answerQuestion = title;
    const answerText = `${title}. ${description}`.trim();
    const answerSchema = buildAnswerFaqSchema(answerQuestion, answerText);
    if (answerSchema) ld.push(answerSchema);
  }

  if (!isPersonalInjury(verticalKey) && cleanRoute === "" && city) {
    if (itemListEnabled) {
      const resources = getNonPiResourcesForState(verticalKey, city.state, pageSet);
      const areaName = String(city.marketLabel || city.slug || "") || (String(city.stateName || city.state || "") || "");
      const pageUrl = buildCanonical(siteUrl, city, cleanRoute);
      const schema = buildResourceItemListSchema({
        areaName,
        pageName: title,
        pageUrl,
        aboutServiceName: nonPiAboutServiceName(verticalKey),
        resources
      });
      if (schema) ld.push(schema);
    }
    if (faqEnabled) {
      const faq = getCityFaqItems(pageSet, city);
      const faqSchema = buildFaqSchema(faq);
      if (faqSchema) ld.push(faqSchema);
    }
  }

  if (faqEnabled && (route || "").replace(/^\/+|\/+$/g, "") === "faq") {
    const faq = getCityFaqItems(pageSet, city);
    const faqSchema = buildFaqSchema(faq);
    if (faqSchema) ld.push(faqSchema);
  }
  return `<script type="application/ld+json">\n${JSON.stringify(foldFaqPages(ld), null, 2)}\n</script>`;
}

function renderHeadJsonLdPiStateDirectory(siteUrl, brandName, stateAbbr, stateName, title, description, pageSet, listingsAgg, faqItems) {
  const route = stateRoute(stateAbbr);
  const ld = [
    buildOrganizationSchema(siteUrl, brandName),
    buildWebSiteSchema(siteUrl, brandName),
    // PI state pages are collection hubs (not generic WebPage)
    buildCollectionPageSchemaGlobal(siteUrl, brandName, route, title, description),
    buildBreadcrumbsGlobal(siteUrl, route, title)
  ];

  const pageUrl = buildCanonicalGlobal(siteUrl, route);
  const schema = buildPiDirectoryItemListSchema({
    areaName: String(stateName || stateAbbr),
    pageName: title,
    pageUrl: pageUrl,
    listings: listingsAgg
  });
  if (schema) ld.push(schema);

  // PI state pages: FAQPage JSON-LD (pack-controlled, validator enforced when enabled)
  const schemaCfg = (pageSet && pageSet.schema) ? pageSet.schema : {};
  const faqEnabled = schemaCfg && schemaCfg.faqEnabled === true;
  // The visible state FAQ, passed in: the schema kept its own copy of the
  // questions and had drifted from the page's answers.
  if (faqEnabled && Array.isArray(faqItems) && faqItems.length) {
    const faqSchema = buildFaqSchema(faqItems);
    if (faqSchema) ld.push(faqSchema);
  }

  return `<script type="application/ld+json">\n${JSON.stringify(foldFaqPages(ld), null, 2)}\n</script>`;
}

function buildGuideHowToSchema(siteUrl, route, title, description) {
  const cleanRoute = String(route || '').replace(/^\/+|\/+$/g, '');
  if (!/^guides\/.+/.test(cleanRoute)) return null;
  const url = buildCanonicalGlobal(siteUrl, cleanRoute);
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: title,
    description: description,
    url,
    step: [
      { '@type': 'HowToStep', name: 'Clarify the real decision', text: 'Use the guide to identify what matters most in the decision before comparing providers or programs.' },
      { '@type': 'HowToStep', name: 'Compare the tradeoff', text: 'Use the comparison and caution sections to understand what is easy to miss.' },
      { '@type': 'HowToStep', name: 'Verify the next step', text: 'Move into methodology, FAQ, or local pages only after the decision path is clearer.' }
    ]
  };
}

function renderHeadJsonLdGlobal(siteUrl, brandName, route, title, description, pageSet, verticalKey) {
  const cleanRoute = (route || "").replace(/^\/+|\/+$/g, "");
  const primaryPageSchema = (cleanRoute === 'guides' || cleanRoute === 'faq')
    ? buildCollectionPageSchemaGlobal(siteUrl, brandName, route, title, description)
    : buildWebPageSchemaGlobal(siteUrl, brandName, route, title, description);
  const ld = [
    buildOrganizationSchema(siteUrl, brandName),
    buildWebSiteSchema(siteUrl, brandName),
    primaryPageSchema,
    buildBreadcrumbsGlobal(siteUrl, route, title)
  ];
  // The homepage's FAQPage carries the six questions its "questions people ask
  // first" section shows (homeV2.selectHomeFaq, the same selection the page
  // renders); every other global page keeps its one-question answer FAQ.
  const homeFaq = (cleanRoute === '' && homeV2.siteFor(verticalKey) && !isStarterTrainingPack(pageSet))
    ? homeV2.selectHomeFaq(verticalKey, getGlobalFaqItems(pageSet)) : null;
  const answerSchema = homeFaq ? buildFaqSchema(homeFaq) : buildAnswerFaqSchema(title, `${title}. ${description}`.trim());
  if (answerSchema) ld.push(answerSchema);

  if (/^guides\/.+/.test(cleanRoute)) {
    ld.push(buildArticleSchemaGlobal(siteUrl, brandName, route, title, description, {
      articleSection: 'Guide',
      aboutName: title,
      keywords: buildKeywords(title, description, ['guide', 'short answer', 'decision support'])
    }));
    const howToSchema = buildGuideHowToSchema(siteUrl, route, title, description);
    if (howToSchema) ld.push(howToSchema);
  }

  if (cleanRoute === 'guides') {
    const guideSchemaDir = loadGlobalPagesDir(pageSet);
    const guideItems = selectPriorityGuideSummaries(guideSchemaDir, 8).map((g, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      url: normalizeUrl(siteUrl.replace(/\/+$/, '') + g.route),
      name: g.title
    }));
    if (guideItems.length) {
      ld.push({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListOrder: 'https://schema.org/ItemListUnordered',
        numberOfItems: guideItems.length,
        itemListElement: guideItems
      });
    }
  }
  const schemaCfg = (pageSet && pageSet.schema) ? pageSet.schema : {};
  const faqEnabled = schemaCfg && schemaCfg.faqEnabled === true;

  if (cleanRoute === "request-assistance") {
    ld.push(buildRequestAssistanceServiceSchema(siteUrl, brandName, route, title, description));
  }

  if (faqEnabled && cleanRoute === "faq") {
    const faq = getGlobalFaqItems(pageSet);
    const faqSchema = buildFaqSchema(faq);
    if (faqSchema) ld.push(faqSchema);
  }
  return `<script type="application/ld+json">
${JSON.stringify(foldFaqPages(ld), null, 2)}
</script>`;
}

function ensureMinFaqItems(items, minCount, opts) {
  // HARD LAW (Batch D):
  // - 10–12 FAQs only
  // - no auto-generated filler
  // - no duplicates on the same page (question or answer)
  const kind = opts && opts.kind ? opts.kind : "global";
  const city = opts && opts.city ? opts.city : null;

  const out = [];
  const seenQ = new Set();
  const seenA = new Set();

  const pushIfUnique = (q, a, list) => {
    const qq = String(q || "").trim();
    const aa = String(a || "").trim();
    if (!qq || !aa) return;
    const kq = qq.toLowerCase();
    const ka = aa.toLowerCase();
    if (seenQ.has(kq) || seenA.has(ka)) return;
    seenQ.add(kq);
    seenA.add(ka);
    out.push(list ? { q: qq, a: aa, list } : { q: qq, a: aa });
  };

  // Keep order, de-dupe
  for (const item of (items || [])) {
    if (!item) continue;
    pushIfUnique(item.q, item.a, item.list);
  }

  // Apply city tokens at the end (for city FAQs)
  if (kind === "city" && city) {
    return out.map((x) => ({ ...x, q: applyCityTokens(String(x.q), city), a: applyCityTokens(String(x.a), city) }));
  }
  return out;
}

function getGlobalFaqItems(pageSet) {
  const items = pageSet && pageSet.faq && Array.isArray(pageSet.faq.global) ? pageSet.faq.global : [];
  const clean = items.map((x) => ({ q: String(x.q || ""), a: String(x.a || ""), list: x.list })).filter((x) => x.q && x.a);
  // HARD LAW: 10–12 only
  return ensureMinFaqItems(clean, 10, { kind: "global" }).slice(0, 12);
}

// The citation-summary answer for a city page: its own figures first
// (city_local_facts.js), then - USCIS - the city's researched lead when it is
// not template text. '' keeps the generic comparison answer.
function cityLocalAnswer(verticalKey, city) {
  const local = cityLocalFacts.forCity(verticalKey, city);
  if (local && local.answer) return local.answer;
  const vk = String(verticalKey || '').toLowerCase();
  if (senior.isSeniorLiving(vk)) {
    const lead = senior.nextStepsLead(city);
    if (lead) {
      // The place's own counts come before the generic advice, so two towns'
      // openings share the advice only when the counts leave room for it.
      const facts = escapeHtml(senior.areaFactsSentence(city));
      const a = cityLocalFacts.fit([
        'Near ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. ' + facts + ' Call two or three and tour before you sign.',
        'Near ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. ' + facts,
        'Near ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. Every community listed below is licensed by its state, with its phone number, secured memory care beds and distance; call two or three, ask for an all-in monthly figure at your parent\'s care level, and tour before you sign.',
        'Near ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. Every community listed below is licensed by its state; call two or three, ask for an all-in monthly figure at your parent\'s care level, and tour before you sign.',
        'Near ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. Every community listed below is licensed by its state; call two or three and tour before you sign.',
      ]);
      if (a) return a;
    }
    return '';
  }
  if (vk.includes('uscis')) {
    const cc = loadOptionalCityContent(verticalKey, city.slug);
    const intro = cc && !cc.is_template_fallback ? String(cc.city_intro_override || '') : '';
    const w = cityLocalFacts.words(intro);
    if (w >= 42 && w <= 58) return escapeHtml(intro);
    const lead = nextStepsLocalLead(verticalKey, city);
    if (lead) {
      const a = cityLocalFacts.fit([
        'In ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. Any civil surgeon is a USCIS-designated doctor; confirm the designation in the USCIS locator before you book, and ask what the quoted fee covers.',
        'In ' + escapeHtml(city.marketLabel) + ', ' + escapeHtml(lead) + '. Confirm any civil surgeon in the USCIS locator before you book, and ask what the quoted fee covers.',
      ]);
      if (a) return a;
    }
  }
  return '';
}

// The citation key points for a city page: the answers its own figures give
// (city_local_facts.js FAQ), else the local lead (USCIS) or the nearest
// community (senior). [] keeps the old generic list.
function cityKeyPoints(verticalKey, city) {
  const local = cityLocalFacts.forCity(verticalKey, city);
  if (local && local.faq && local.faq.length) return local.faq.slice(0, 3).map((x) => escapeHtml(x.a));
  const vk = String(verticalKey || '').toLowerCase();
  // Senior: the nearest-community FAQ answer, except on hospital pages, where
  // the answer above already names the nearest secured unit and the key point
  // made it the same sentence four times.
  if (senior.isSeniorLiving(vk)) { const f = city.kind === 'hospital' ? null : senior.cityFaqItem(city); return f ? [escapeHtml(f.a)] : []; }
  // Listed names are their own bullets (d2), and keep two cities' pages apart.
  const names = firstListedNames(verticalKey, city);
  if (names.length >= 2) return names.map((n) => 'On our list here: ' + escapeHtml(n));
  const lead = nextStepsLocalLead(verticalKey, city);
  // Not when the answer above already opens with the same lead.
  if (!lead || cityLocalAnswer(verticalKey, city).includes(escapeHtml(lead))) return [];
  return [escapeHtml(lead.charAt(0).toUpperCase() + lead.slice(1)) + '.'];
}

// Generic questions every city page of a site asks with only the city swapped in
// are capped at three; a city with local figures leads with the questions they
// answer (Search Readiness q1, 7 Nov 2026: ten generic Q&As were ~450 of the
// words two city pages shared).
const CITY_FAQ_GENERIC_WITH_LOCAL = 3;

function getCityFaqItems(pageSet, city) {
  let items = pageSet && pageSet.faq && Array.isArray(pageSet.faq.city) ? pageSet.faq.city : [];
  const local = cityLocalFacts.forCity(pageSet && (pageSet.vertical || pageSet.__verticalKey), city);
  // Senior city pages ask only their own local question; the general ones are on /faq/.
  const generic = senior.isSeniorLiving(pageSet && pageSet.vertical) && senior.cityFaqItem(city) ? 0 : CITY_FAQ_GENERIC_WITH_LOCAL;
  items = [...((local && local.faq) || []), ...items.slice(0, generic)];
  const clean = items
    .map((x) => ({
      q: applyCityTokens(String(x.q || ""), city),
      a: applyCityTokens(String(x.a || ""), city),
      list: x.list
    }))
    .filter((x) => x.q && x.a);
  // senior-living: the page's own fact-bearing question leads (nearest community,
  // secured beds, licensed capacity), so no two pages share an FAQ set.
  if (senior.isSeniorLiving(pageSet && pageSet.vertical)) {
    const own = senior.cityFaqItem(city);
    if (own) clean.unshift(own);
  }
  // HARD LAW: 10–12 only
  return ensureMinFaqItems(clean, 10, { kind: "city", city }).slice(0, 12);
}

function renderFaqCardsHtml(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  // Accordion (closed by default): <details> without open attribute
  return items.map((item) => {
    const q = item && item.q ? String(item.q) : "";
    const a = item && item.a ? String(item.a) : "";
    return `
<details class="faq-item">
  <summary>${escapeHtml(q)}</summary>
  <div class="faq-answer">${faqAnswerHtml(a, item.list, escapeHtml)}</div>
</details>`.trim();
  }).join("\n");
}


function buildMarketsStatusListHtml(cities) {
  return cities
    .slice()
    .sort((a, b) => String(a.marketLabel).localeCompare(String(b.marketLabel)))
    .map((c) => {
      const statusRaw = (c.status || "live").toLowerCase();
      const maybeLink = statusRaw === "live" ? `<a href="/${c.slug}/">${escapeHtml(c.marketLabel)}</a>` : escapeHtml(c.marketLabel);
      // Per lock-in: do not label "Live" markets.
      if (statusRaw === "live") return `<li><strong>${maybeLink}</strong></li>`;
      const statusLabel = statusRaw === "coming_soon" ? "Coming soon" : statusRaw === "launching" ? "Launching" : statusRaw;
      return `<li><strong>${maybeLink}</strong> — ${escapeHtml(statusLabel)}</li>`;
    })
    .join("\n");
}

function marketNavHtml(city, pageSet) {
  const items = pageSet && Array.isArray(pageSet.cityNav) ? pageSet.cityNav : [];
  if (!city || !city.slug || items.length === 0) return "";
  const slug = city.slug;
  const links = items
    .map((it) => {
      const label = String(it.label || "").trim();
      const route = String(it.route || "").replace(/^\/+|\/+$/g, "");
      if (!label) return "";
      const href = route ? `/${slug}/${route}/` : `/${slug}/`;
      return `<li><a href="${href}">${escapeHtml(label)}</a></li>`;
    })
    .filter(Boolean)
    .join("\n");
  return `<ul class="market-nav" aria-label="Market">\n  <li class="market-label">Market</li>\n  ${links}\n</ul>`;
}

// Ads
function renderAdPlacement(key, opts) {
  return '';
}

function loadBuyoutsSafe(repoRoot) {
  try {
    return buyouts.loadBuyouts(repoRoot || process.cwd());
  } catch (e) {
    return [];
  }
}


function getSponsorRoutingForContext(ctx, now = new Date()) {
  const verticalKey = ctx && ctx.verticalKey ? String(ctx.verticalKey) : '';
  if (!verticalKey) return null;
  try {
    const all = loadBuyoutsSafe(REPO_ROOT);
    const pageKind = ctx && ctx.pageKind ? String(ctx.pageKind) : '';
    const route = ctx && typeof ctx.route === 'string' ? ctx.route : '';
    const citySlug = ctx && ctx.citySlug ? String(ctx.citySlug) : '';
    const stateAbbr = ctx && ctx.stateAbbr ? String(ctx.stateAbbr) : '';
    const winner = buyouts.resolveWinner(all, {
      verticalKey,
      city: citySlug || null,
      state: stateAbbr || null,
      guideRoute: route || null
    }, now);
    if (!winner || winner.cta_takeover === false) return null;
    const sponsor = winner.sponsor_slug ? sponsorCatalog.getSponsorBySlug(REPO_ROOT, winner.sponsor_slug) : null;
    return {
      winner,
      sponsor,
      sponsor_slug: String((winner && winner.sponsor_slug) || ''),
      sponsor_name: String((sponsor && sponsor.display_name) || (winner && winner.sponsor_slug) || 'Featured sponsor'),
      sponsor_phone: String((sponsor && sponsor.phone) || ''),
      sponsor_website: String((sponsor && sponsor.website_url) || '/next-steps/'),
      lead_target: String((winner && winner.lead_target) || (sponsor && sponsor.lead_email) || ''),
      sponsor_scope: String((winner && winner.scope) || ''),
      campaign_slug: String((winner && (winner.campaign_slug || winner.id)) || ''),
      assets: (sponsor && sponsor.assets) || {},
      pageKind,
      route,
      citySlug,
      stateAbbr,
      verticalKey
    };
  } catch (e) {
    return null;
  }
}

function getSurfaceAsset(sponsorRouting, surfaceKey) {
  const assets = (sponsorRouting && sponsorRouting.assets) || {};
  if (surfaceKey === 'directory') return assets.directory_cta_image || assets.top_cta_image || '';
  if (surfaceKey === 'mid') return assets.mid_cta_image || assets.top_cta_image || '';
  if (surfaceKey === 'bottom') return assets.bottom_cta_image || assets.mid_cta_image || assets.top_cta_image || '';
  return assets.top_cta_image || '';
}

function buildSponsorDisclosureLine() {
  return 'Sponsored placement • fixed inventory • disclosed';
}

function renderCtaSpacerBlock() {
  return '<section class="section cta-spacer-block" data-cta-spacer="true"><p class="muted">Before choosing, review the context below so the next step is grounded in the right page and provider fit.</p></section>';
}

function normalizeSponsorSurfaceLayout(html) {
  let out = String(html || '');
  const heroRe = /\s*<section class="hero runtime-next-steps-hero sponsored-cta-surface"[\s\S]*?<\/section>\s*/i;
  const heroMatch = out.match(heroRe);
  if (heroMatch) {
    const hero = heroMatch[0].trim();
    out = out.replace(heroRe, '\n');
    const answerRe = /(<section[^>]*data-(?:citation-summary|home-answer|guides-answer|state-short-answer|short-answer)="true"[^>]*>[\s\S]*?<\/section>)/i;
    if (answerRe.test(out)) out = out.replace(answerRe, '$1\n\n' + hero + '\n');
    else if (/(<section class="hero"[\s\S]*?<\/section>)/i.test(out)) out = out.replace(/(<section class="hero"[\s\S]*?<\/section>)/i, '$1\n\n' + hero + '\n');
    else out = hero + '\n' + out;
  }
  out = out.replace(/(<\/section>)\s*(<section class="section conversion-cta[^"]*sponsored-cta-surface[\s\S]*?<\/section>)/i, '$1\n\n' + renderCtaSpacerBlock() + '\n\n$2');
  out = out.replace(/(<section class="section conversion-cta[^"]*sponsored-cta-surface[\s\S]*?<\/section>)\s*(<section class="connection-bubble[^"]*sponsored-cta-surface[\s\S]*?<\/section>)/i, '$1\n\n' + renderCtaSpacerBlock() + '\n\n$2');
  return out;
}

function resolveRuntimeBuyoutCtaMode(ctx, now = new Date()) {
  const sponsorRouting = getSponsorRoutingForContext(ctx, now);
  if (!sponsorRouting) return null;
  return {
    trigger: sponsorRouting.sponsor_scope + '_buyout',
    mode: 'hero',
    sponsorRouting
  };
}

function renderRuntimeNextStepsCtaHtml(opts) {
  const mode = opts && opts.mode === 'hero' ? 'hero' : 'inline';
  const trigger = opts && opts.trigger ? String(opts.trigger) : 'vertical_buyout';
  const sponsorRouting = opts && opts.sponsorRouting ? opts.sponsorRouting : null;
  const sponsorName = sponsorRouting && sponsorRouting.sponsor_name ? String(sponsorRouting.sponsor_name) : 'Featured sponsor';
  const sponsorPhone = sponsorRouting && sponsorRouting.sponsor_phone ? String(sponsorRouting.sponsor_phone) : '';
  const sponsorWebsite = sponsorRouting && sponsorRouting.sponsor_website ? String(sponsorRouting.sponsor_website) : '/next-steps/';
  const disclosure = buildSponsorDisclosureLine();
  const topImage = getSurfaceAsset(sponsorRouting, 'top');
  const imgHtml = topImage ? '<p class="runtime-next-steps-media"><img src="/' + escapeHtml(String(topImage).replace(/^data\//,'')) + '" alt="' + escapeHtml(sponsorName) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '';
  const phoneHtml = sponsorPhone ? '<p class="muted runtime-next-steps-phone">Call ' + escapeHtml(sponsorPhone) + '</p>' : '';
  const buttonLabel = 'Contact ' + sponsorName;
  if (mode === 'hero') {
    return (
      '<section class="hero runtime-next-steps-hero sponsored-cta-surface" data-primary-conversion-cta="true" data-runtime-next-steps-cta="true" data-runtime-next-steps-mode="hero" data-runtime-next-steps-trigger="' + escapeHtml(trigger) + '" data-vertical-buyout-hero="true" data-sponsored-surface="top-cta">' +
      '<p class="kicker">' + escapeHtml(disclosure) + '</p>' +
      '<h2>' + escapeHtml(sponsorName) + '</h2>' +
      '<p class="muted">This top CTA surface is currently contracted to the active sponsor for this page.</p>' +
      imgHtml + phoneHtml +
      '<p class="actions"><a class="button button-primary" data-runtime-next-steps-button="true" data-sponsored-cta="true" href="' + escapeHtml(sponsorWebsite) + '">' + escapeHtml(buttonLabel) + '</a></p>' +
      '</section>'
    );
  }
  const midImage = getSurfaceAsset(sponsorRouting, 'mid');
  const inlineImg = midImage ? '<p class="conversion-cta__media"><img src="/' + escapeHtml(String(midImage).replace(/^data\//,'')) + '" alt="' + escapeHtml(sponsorName) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '';
  return (
    '<section class="section conversion-cta conversion-cta--primary conversion-cta--buyout sponsored-cta-surface" data-primary-conversion-cta="true" data-runtime-next-steps-cta="true" data-runtime-next-steps-mode="inline" data-runtime-next-steps-trigger="' + escapeHtml(trigger) + '" data-sponsored-surface="mid-cta">' +
    '<div class="conversion-cta__panel conversion-cta__panel--primary">' +
    '<p class="conversion-cta__eyebrow">' + escapeHtml(disclosure) + '</p>' +
    '<h2 class="conversion-cta__heading">' + escapeHtml(sponsorName) + '</h2>' +
    '<p class="conversion-cta__body">This sponsor-owned CTA is active for the contracted page coverage.</p>' + inlineImg + phoneHtml +
    '<p class="conversion-cta__actions"><a class="button button-primary conversion-cta__button" data-runtime-next-steps-button="true" data-sponsored-cta="true" href="' + escapeHtml(sponsorWebsite) + '">' + escapeHtml(buttonLabel) + '</a></p>' +
    '</div>' +
    '</section>'
  );
}

function applyRuntimeBuyoutCtaContract(html, ctx) {
  const mode = resolveRuntimeBuyoutCtaMode(ctx);
  if (!mode) return html;
  const ctaHtml = renderRuntimeNextStepsCtaHtml(mode);
  if (mode.mode === 'hero') {
    if (/data-vertical-buyout-hero="true"/.test(html) || /data-sponsored-surface="top-cta"/.test(html)) return html;
    if (/<section class="section conversion-cta conversion-cta--primary"[\s\S]*?<\/section>/i.test(html)) {
      return html.replace(/<section class="section conversion-cta conversion-cta--primary"[\s\S]*?<\/section>/i, ctaHtml);
    }
    if (/(<section class="hero"[\s\S]*?<\/section>)/i.test(html)) {
      return html.replace(/(<section class="hero"[\s\S]*?<\/section>)/i, '$1\n\n' + ctaHtml);
    }
    return ctaHtml + '\n' + html;
  }
  if (/data-runtime-next-steps-cta="true"/.test(html)) return html;
  if (/<section class="section conversion-cta conversion-cta--primary"[\s\S]*?<\/section>/i.test(html)) {
    return html.replace(/<section class="section conversion-cta conversion-cta--primary"[\s\S]*?<\/section>/i, ctaHtml);
  }
  if (/(<section class="hero"[\s\S]*?<\/section>)/i.test(html)) {
    return html.replace(/(<section class="hero"[\s\S]*?<\/section>)/i, '$1\n\n' + ctaHtml);
  }
  return ctaHtml + '\n' + html;
}


function renderSponsorInlineSurface(sponsorRouting, surfaceKey, sectionType) {
  const sponsorName = sponsorRouting && sponsorRouting.sponsor_name ? String(sponsorRouting.sponsor_name) : 'Featured sponsor';
  const sponsorPhone = sponsorRouting && sponsorRouting.sponsor_phone ? String(sponsorRouting.sponsor_phone) : '';
  const sponsorWebsite = sponsorRouting && sponsorRouting.sponsor_website ? String(sponsorRouting.sponsor_website) : '/next-steps/';
  const disclosure = buildSponsorDisclosureLine();
  const img = getSurfaceAsset(sponsorRouting, surfaceKey);
  const imgHtml = img ? '<p class="conversion-cta__media"><img src="/' + escapeHtml(String(img).replace(/^data\//,'').replace(/^\/+/, '')) + '" alt="' + escapeHtml(sponsorName) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '';
  const phoneHtml = sponsorPhone ? '<p class="muted runtime-next-steps-phone">Call ' + escapeHtml(sponsorPhone) + '</p>' : '';
  return '<section class="section conversion-cta conversion-cta--' + escapeHtml(sectionType || 'inline') + ' conversion-cta--buyout sponsored-cta-surface" ' +
    (sectionType === 'primary' ? 'data-primary-conversion-cta="true" ' : 'data-inline-conversion-cta="true" ') +
    'data-sponsored-surface="' + escapeHtml(surfaceKey + '-cta') + '">' +
    '<div class="conversion-cta__panel conversion-cta__panel--' + escapeHtml(sectionType || 'inline') + '">' +
    '<p class="conversion-cta__eyebrow">' + escapeHtml(disclosure) + '</p>' +
    '<h2 class="conversion-cta__heading">' + escapeHtml(sponsorName) + '</h2>' +
    '<p class="conversion-cta__body">This sponsor-owned CTA is active for the contracted page coverage.</p>' + imgHtml + phoneHtml +
    '<p class="conversion-cta__actions"><a class="button button-primary conversion-cta__button" data-sponsored-cta="true" href="' + escapeHtml(sponsorWebsite) + '">Contact ' + escapeHtml(sponsorName) + '</a></p>' +
    '</div></section>';
}

function renderSponsorConnectionBubble(sponsorRouting) {
  const sponsorName = sponsorRouting && sponsorRouting.sponsor_name ? String(sponsorRouting.sponsor_name) : 'Featured sponsor';
  const sponsorPhone = sponsorRouting && sponsorRouting.sponsor_phone ? String(sponsorRouting.sponsor_phone) : '';
  const sponsorWebsite = sponsorRouting && sponsorRouting.sponsor_website ? String(sponsorRouting.sponsor_website) : '/request-assistance/';
  const disclosure = buildSponsorDisclosureLine();
  const img = getSurfaceAsset(sponsorRouting, 'bottom');
  const imgHtml = img ? '<p class="connection-bubble__media"><img src="/' + escapeHtml(String(img).replace(/^data\//,'').replace(/^\/+/, '')) + '" alt="' + escapeHtml(sponsorName) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '';
  const phoneHtml = sponsorPhone ? '<p class="connection-bubble__subtext">Call ' + escapeHtml(sponsorPhone) + '</p>' : '';
  return '<section class="connection-bubble sponsored-cta-surface" data-connection-bubble="true" data-sponsored-surface="bottom-cta">' +
    '<div class="connection-bubble__inner">' +
    '<div class="connection-bubble__copy">' +
    '<p class="connection-bubble__eyebrow">' + escapeHtml(disclosure) + '</p>' +
    '<h2 class="connection-bubble__title">' + escapeHtml(sponsorName) + '</h2>' +
    '<p class="connection-bubble__subtext">This CTA surface is currently contracted to the active sponsor for this page.</p>' + imgHtml + phoneHtml +
    '</div>' +
    '<div class="connection-bubble__actions">' +
    '<a class="button button-primary connection-bubble__button" data-sponsored-cta="true" href="' + escapeHtml(sponsorWebsite) + '">Contact ' + escapeHtml(sponsorName) + '</a>' +
    '</div></div></section>';
}

function applyExplicitSponsorSurfaceOverrides(html, ctx) {
  const sponsorRouting = getSponsorRoutingForContext(ctx);
  if (!sponsorRouting) return html;
  let out = String(html || '');
  out = applyRuntimeBuyoutCtaContract(out, ctx);
  if (/<section class="section conversion-cta conversion-cta--inline"[\s\S]*?<\/section>/i.test(out)) {
    out = out.replace(/<section class="section conversion-cta conversion-cta--inline"[\s\S]*?<\/section>/i, renderSponsorInlineSurface(sponsorRouting, 'mid', 'inline'));
  }
  if (/<section class="connection-bubble"[\s\S]*?<\/section>/i.test(out)) {
    out = out.replace(/<section class="connection-bubble"[\s\S]*?<\/section>/i, renderSponsorConnectionBubble(sponsorRouting));
  }
  if (ctx && ctx.route === 'request-assistance') {
    out = applyVerticalLeadRoutingToRequestAssistanceHtml(out, sponsorRouting);
  }
  out = normalizeSponsorSurfaceLayout(out);
  return out;
}



function injectAdPlacements(html, ads, ctx) {
  if (!ads || typeof ads !== "object") return html;
  const city = ctx && ctx.city ? ctx.city : null;
  const verticalKey = ctx && ctx.verticalKey ? ctx.verticalKey : "";

  // BUYOUT HERO RENDERING (authoritative):
  // - Non-buyout pages MUST NOT render hero sponsor blocks.
  // - If a LIVE page-scope buyout wins for this page (guide/city/state), the TOP placement renders hero-style.
  // - Under LIVE buyouts, conversion surfaces like /for-providers/ must be removed from sponsor blocks.
  // - Placements remain fixed inventory surfaces; do not remove slots that are sold (sales parity + golden contract).
  let topIsHero = false;
  let suppressMid = false;
  let suppressBottom = false;
  let allowForProvidersLink = true;
  try {
    const all = loadBuyoutsSafe(REPO_ROOT);
    const pageType = (ctx && ctx.pageType) ? String(ctx.pageType) : (ctx && ctx.guideRoute ? 'guide' : (city ? 'city' : ''));
    const bctx = {
      city: city && city.slug ? String(city.slug) : undefined,
      state: city && city.state ? String(city.state) : (ctx && (ctx.stateCode || ctx.stateAbbr) ? String(ctx.stateCode || ctx.stateAbbr) : undefined),
      guideRoute: (ctx && ctx.guideRoute) ? String(ctx.guideRoute) : undefined,
      verticalKey: verticalKey
    };
    const winner = buyouts.resolveWinner(all, bctx, new Date());
    if (winner && winner.buyout === true) {
      // Under LIVE buyouts, remove the generic /for-providers link from sponsor stacks.
      allowForProvidersLink = false;

      if (winner.scope === 'vertical') {
        // Vertical buyout: runtime CTA is enabled elsewhere.
        // Keep fixed inventory placements intact (golden contract + sales parity).
        topIsHero = false;
      } else if (winner.scope === 'category' || winner.scope === 'guide' || winner.scope === 'city' || winner.scope === 'state') {
        // Page-scope buyout: Top becomes hero, and other placements are suppressed (exclusive surface).
        const scopeMatches = (winner.scope === pageType) || (pageType === 'guide' && winner.scope === 'category');
        if (scopeMatches) {
          topIsHero = true;
        }
      }
    }
  } catch (e) {
    // noop — absence/invalid buyouts.json should not break builds.
  }

  return html.replace(/%%AD:([a-zA-Z0-9_\-]+)%%/g, (m, key) => {
    const pageTypeLocal = (ctx && ctx.pageType) ? String(ctx.pageType) : (ctx && ctx.guideRoute ? 'guide' : (city ? 'city' : ''));
    const cfg = ads && ads[key] ? ads[key] : null;
    if (pageTypeLocal === 'guide') {
      const allGuideBuyouts = loadBuyoutsSafe(REPO_ROOT);
      const guideWinner = buyouts.resolveWinner(allGuideBuyouts, { verticalKey, guideRoute: (ctx && ctx.guideRoute) ? String(ctx.guideRoute) : undefined }, new Date());
      if (!(guideWinner && guideWinner.scope === 'vertical' && guideWinner.buyout === true)) return '';
    }
    // state_lookup_cta is not an ad — it's a functional utility CTA.
    if (key === 'state_lookup_cta') {
      if (!cfg || cfg.enabled !== true) return '';
      const features = ctx && ctx.cityFeatures ? ctx.cityFeatures : null;
      if (features && features.stateLookup === false) return '';
      // Legacy: PI is directory-only; state lookup is stripped earlier.
      if (isPersonalInjury(verticalKey)) return '';
      return renderStateLookupCta(city || {}, verticalKey);
    }
    if (!cfg || cfg.enabled !== true) return '';
    const k = String(key);
    const isTop = k.endsWith('_top');
    const isMid = k.endsWith('_mid');
    const isBottom = k.endsWith('_bottom');

    if (isMid && suppressMid) return '';
    if (isBottom && suppressBottom) return '';

    return renderAdPlacement(key, {
      hero: Boolean(isTop && topIsHero),
      allowForProvidersLink,
    });
  });
}

// Sponsors (from data/sponsors.json if present)
function sponsorCardHtml(item) {
  const name = (item && item.name) ? String(item.name) : "Sponsor";
  const label = (item && item.label) ? String(item.label) : "Advertising";
  const url = normalizeUrl(item && item.url);
  const nameHtml = url ? `<a href="${url}" rel="sponsored noopener noreferrer" target="_blank">${escapeHtml(name)}</a>` : escapeHtml(name);
  return `
<div class="sponsor-card">
  <p class="sponsor-name">${nameHtml}</p>
  <p class="sponsor-meta">${escapeHtml(label)}</p>
</div>`.trim();
}

function injectSponsors(html, sponsorsByStack) {
  const re = /(<section[^>]*class="sponsor-stack"[^>]*data-sponsor-stack="([^"]+)"[^>]*>[\s\S]*?<div class="sponsor-items">)([\s\S]*?)(<\/div>)/g;
  return html.replace(re, (match, pre, key, inner, post) => {
    const items = sponsorsByStack && sponsorsByStack[key] ? sponsorsByStack[key] : [];
    if (!items || items.length === 0) return `${pre}${inner}${post}`;
    const cards = items.map(sponsorCardHtml).join("\n");
    return `${pre}\n${cards}\n${post}`;
  });
}

// Directory listings (PI-overhauled)
// - Data-driven sponsored behavior via listings sponsor object
// - Professional table styling (no ranking, no comparison)
function isSponsorLive(sponsor) {
  return sponsorship.isSponsorLive(sponsor);
}

function renderPiDisclosureHtml() {
  // Deterministic marker for validator
  return (
    '<div class="sponsored-disclosure" data-sponsored-disclosure="true">' +
    '<p><strong>Disclosure:</strong> This placement is paid. This site is an independent educational publisher. No outcome guarantees.</p>' +
    '</div>'
  );
}

function renderPiPrimaryCtaHtml(city) {
  // Deterministic marker for validator
  return (
    '<div class="pi-primary-cta" data-pi-primary-cta="true">' +
    '<a class="button button-primary" href="/' + escapeHtml(city.slug) + '/next-steps/">Next steps: send an inquiry to a real ' + escapeHtml(city.marketLabel) + ' personal injury firm</a>' +
    '</div>'
  );
}

function renderPiSponsoredModuleHtml(city, sponsor) {
  var firm = escapeHtml(String(sponsor.firm_name || ''));
  var official = normalizeUrl(sponsor.official_site_url);
  var intake = normalizeUrl(sponsor.intake_url);
  var officialText = official ? escapeHtml(official) : '';
  // Deterministic markers for validator
  return (
    renderPiDisclosureHtml() +
    '<section class="sponsored-placement" data-sponsored-placement="true">' +
    '<div class="sponsored-firm" data-sponsored-firm="true">' +
    '<p class="kicker">Sponsored placement</p>' +
    '<h3>' + firm + '</h3>' +
    '<p class="muted">For privacy, we route inquiries directly to the firm’s intake form.</p>' +
    '<div class="sponsored-actions">' +
    '<a class="button button-primary" data-sponsored-cta="true" href="/' + escapeHtml(city.slug) + '/next-steps/">Go to next steps</a>' +
    (official ? ('<a class="button button-secondary" href="' + official + '" rel="sponsored noopener noreferrer" target="_blank">Visit official site</a>') : '') +
    '</div>' +
    '<p class="sponsor-meta">Official site: <span class="mono">' + officialText + '</span></p>' +
    '</div>' +
    '</section>'
  );
}

// R-LEAD-11 (legal-ethics counsel, 12 Dec 2026): one label above every PI directory covers NY, MI and CA rules.
const PI_ATTORNEY_ADVERTISING = 'Attorney advertising';

function renderPiDirectoryTableHtml(listings, sponsorUiEnabled) {
  // Always alphabetize directory listings by firm name (case-insensitive)
  const listingsSorted = (Array.isArray(listings) ? listings.slice() : []).sort((a, b) => {
    const an = String((a && (a.firm_name || a.name)) || '').toLowerCase();
    const bn = String((b && (b.firm_name || b.name)) || '').toLowerCase();
    return an.localeCompare(bn);
  });
  var cards = listingsSorted.filter(function(x){ return x && x.display !== false; }).map(function(l){
    var name = (l.firm_name || l.name) ? String(l.firm_name || l.name) : 'Firm';
    var compare = String(
      l.practice_focus ||
      l.notes ||
      (Array.isArray(l.practice_areas) ? l.practice_areas.join(', ') : '') ||
      ''
    ).trim();
    // Only what is specific to this firm. "personal-injury", "City listing
    // example" and "Use the questions and evidence guides ..." sat on every card,
    // so the same 8-word run repeated card after card (Search Readiness q1 slot
    // test, 35 of 64 city pages); the shared advice is said once above the grid.
    var generic = /^(personal[- ]injury( law)?|imported from existing repo listings)$/i;
    // R-LEAD-11 (legal-ethics counsel, 12 Dec 2026): each card shows the firm's office address when its listing has one.
    var office = String(l.office_address || l.address || '').trim();
    var attrs = (compare && !generic.test(compare)) ? '<li>' + escapeHtml(compare) + '</li>' : '';
    return '<article class="provider-card" data-provider-card="true">' +
      '<h3 class="provider-card__name">' + escapeHtml(name) + '</h3>' +
      '<p class="provider-card__meta" data-provider-card-meta="true">Personal injury law firm</p>' +
      (attrs ? '<ul class="provider-card__attributes" data-provider-card-attributes="true">' + attrs + '</ul>' : '') +
      (office ? '<p class="provider-card__address" data-provider-card-address="true">' + escapeHtml(office) + '</p>' : '') +
      '</article>';
  }).join('');

  if (!cards) {
    return '<div class="listings-empty">' +
      '<p><strong>No firms are listed for this market yet.</strong> This directory is informational only; we do not rate, rank, or endorse providers.</p>' +
      '</div>';
  }

  if (sponsorUiEnabled) {
    return '<p class="pi-dir-label" data-attorney-advertising="true"><strong>' + PI_ATTORNEY_ADVERTISING + '</strong></p>' + '<details class="pi-dir-collapsed" data-pi-dir-collapsed="true">' +
      '<summary>Other firms in this market (neutral list)</summary>' +
      '<div class="provider-directory-grid">' + cards + '</div>' +
      '</details>';
  }

  return '<p class="pi-dir-label" data-attorney-advertising="true"><strong>' + PI_ATTORNEY_ADVERTISING + '</strong></p>' + '<div class="provider-directory-grid">' + cards + '</div>';
}

// The accident site's directory lists law firms only. data/listings/<city>.json
// is shared across sites, and 13 of its city files hold the USCIS site's clinics
// ("uscis-medical"), which the accident site printed as "Personal injury law
// firm" - AFC Urgent Care and Passport Health on /denver-co/ (found 7 Nov 2026).
// Entries tagged for another vertical are dropped; a city left with none lists
// the firms the state directory files under it (data/pi_state_firms/<st>.json).
function piFirmListings(listings, city) {
  const isPi = (l) => {
    const areas = Array.isArray(l && l.practice_areas) ? l.practice_areas.map(String) : [];
    return !areas.length || areas.some((a) => /injur|accident|personal/i.test(a));
  };
  const own = (Array.isArray(listings) ? listings : []).filter((l) => l && isPi(l));
  if (own.length) return own;
  const st = String((city && city.state) || '').toLowerCase();
  const sf = readJsonIfExistsSafe(path.join(DATA_DIR, 'pi_state_firms', st + '.json'));
  return ((sf && sf.firms) || []).filter((f) => f && f.name && f.source_city_slug === (city && city.slug))
    .map((f) => ({ firm_name: f.name, practice_focus: f.practice_focus || '' }));
}

function injectListings(html, listings, city, sponsor, pageSet) {
  var sponsorLive = sponsorship.isSponsorLive(sponsor);

  // Pack-gate sponsor UI + next-steps CTAs
  var sponsorUiEnabled = (sponsorship.shouldRenderNextSteps(pageSet) && sponsorLive);

  // Replace PI primary CTA placeholder (only when sponsor is live)
  if (html.includes('%%PI_PRIMARY_CTA%%')) {
    html = html.split('%%PI_PRIMARY_CTA%%').join(sponsorUiEnabled ? renderPiPrimaryCtaHtml(city) : '');
  }

  // Render directory into verified-listings container
  var directoryHtml = '';
  if (sponsorUiEnabled) {
    directoryHtml += renderPiSponsoredModuleHtml(city, sponsor);
  }
  directoryHtml += renderPiDirectoryTableHtml(piFirmListings(listings, city), sponsorUiEnabled);

  html = html.replace('<div id="verified-listings"></div>', '<div id="verified-listings">' + directoryHtml + '</div>');
  return html;
}


function packHasNextStepsRoute(pageSet) {
  return !!(pageSet && Array.isArray(pageSet.pages) && pageSet.pages.some(function(p){
    var r = String((p && p.route) ? p.route : '').replace(/^\/+|\/+$/g, '');
    return r === 'next-steps';
  }));
}

function renderNextStepsZoneHtml(opts) {
  var href = opts && opts.href ? String(opts.href) : '';
  if (!href) return '';
  return (
    '<section class="section next-steps-zone" data-next-steps-zone="true">' +
    '<div class="card">' +
    '<h2>Next steps</h2>' +
    '<p class="muted" data-next-steps-teaser="true">Use the dedicated next-steps page when you want the full request form, comparison path, and lookup tools in one place.</p>' +
    '<div class="actions"><a class="button button-primary" data-next-steps-cta="true" href="' + escapeHtml(href) + '">View Next Steps</a></div>' +
    '</div>' +
    '</section>'
  );
}

function loadGlobalPageByRoute(pageSet, wantedRoute) {
  var globalPagesDir = loadGlobalPagesDir(pageSet);
  if (!globalPagesDir || !fs.existsSync(globalPagesDir)) return null;
  var target = String(wantedRoute || '').replace(/\/+$/g, '') || '/';
  for (const fp of listJsonFiles(globalPagesDir)) {
    try {
      const raw = readJson(fp);
      const routeRaw = String(raw.route || '').trim();
      const route = routeRaw ? (routeRaw.startsWith('/') ? routeRaw : ('/' + routeRaw.replace(/^\/+/, ''))) : '/';
      const normalized = route.replace(/\/+$/g, '') || '/';
      if (normalized === target) return raw;
    } catch (_) {}
  }
  return null;
}

function extractRequestAssistanceHtml(pageSet, verticalKey) {
  var page = loadGlobalPageByRoute(pageSet, '/request-assistance');
  if (!page || !page.main_html) {
    try {
      var fallbackPath = path.join(DATA_DIR, 'global_pages', 'request-assistance.json');
      if (fs.existsSync(fallbackPath)) {
        page = readJson(fallbackPath);
      }
    } catch (_) {}
  }
  if (!page || !page.main_html) return '';
  // The embedded form carries the one public contact address as a token, the
  // same %%CONTACT_EMAIL%% the standalone /request-assistance/ page resolves,
  // so every /next-steps/ hub shows CONTACT_EMAIL and nothing else.
  return applyVerticalRequestAssistanceForm(String(page.main_html || '').split('%%CONTACT_EMAIL%%').join(escapeHtml(CONTACT_EMAIL)), verticalKey);
}

// The neuro site's request form asks evaluation / therapy / both first and
// carries the evaluation-or-therapy provider label (scripts/lib/neuro_services.js).
// Every other site serves the shared page unchanged.
// The hormone site's adds a "Menopause / women's HRT clinic" option (owner, 16 Oct 2026;
// scripts/lib/trt_affiliates.js).
// Then, on every guide site, its own service goes first and pre-selected, the
// other services stay listed below, and the hidden vertical_key carries the site
// (owner, 25 Oct 2026; scripts/lib/site_lead_form.js).
function applyVerticalRequestAssistanceForm(html, verticalKey) {
  const vk = String(verticalKey || '').toLowerCase();
  let out = html;
  if (vk === 'neuro') out = neuroServices.applyToRequestAssistanceHtml(out);
  if (vk === 'trt') out = trtAffiliates.applyToRequestAssistanceHtml(out);
  return siteLeadForm.requireZip(siteLeadForm.applyOwnVerticalFirst(out, vk), vk);
}

function stripRequestAssistanceHero(requestAssistanceHtml) {
  return String(requestAssistanceHtml || '').replace(/<section class="hero ra-hero"[\s\S]*?<\/section>/i, '');
}

// The two explanatory sections of /request-assistance/ that the next-steps hubs
// used to embed verbatim: "What this tool does / Who this is for / What this tool
// is not" and "What happens after submission / What to submit / Important limits".
//
// 344 words of them shipped byte-for-byte on all 57 next-steps pages of every
// pack, which is why two city next-steps pages picked at random came back 77%
// identical and the Monday sample scored them template filler (Search Readiness
// q1, 3 Nov 2026: uscisexam des-moines-ia / portland-or / columbia-sc, plus
// theaccidentguides, neuroevalguides and hormonesivhair). It also pointed 57
// near-copies of that copy at the canonical /request-assistance/ page, which is
// the page that actually owns it.
//
// What stays is the form itself (data-request-assistance-form-primary), and with
// it every compliance line a visitor needs before submitting: the consent
// checkbox and its "educational only and does not provide professional advice"
// wording, "We do not rank providers, and we do not guarantee outcomes,
// availability, or response time", "Do not submit sensitive case facts, health
// history, or legal details on this page", and the fallback contact address.
// Nothing load-bearing is dropped; the longer explanation now lives once, on the
// page it belongs to, one click away.
// Guarded by scripts/validation/next_steps_embed_dedupe_contract.js.
const REQUEST_ASSISTANCE_PROSE_SECTIONS = ['who-its-for', 'what-happens-next'];

function stripRequestAssistanceDuplicateProse(requestAssistanceHtml) {
  let out = String(requestAssistanceHtml || '');

  for (const marker of REQUEST_ASSISTANCE_PROSE_SECTIONS) {
    out = out.replace(
      new RegExp('<section\\b[^>]*data-request-assistance-' + marker + '="true"[\\s\\S]*?<\\/section>', 'i'),
      ''
    );
  }
  return out;
}

// The one link that replaces them, so the copy is still reachable from the hub.
// Wrapped in a section on purpose: reorderMainSections() rebuilds <main> from its
// <section> elements, so a loose paragraph appended after the embedded form was
// dropped from all 48 /states/<ST>/next-steps/ pages while surviving on the city
// ones (caught by next_steps_embed_dedupe_contract.js, 3 Nov 2026).
function renderRequestAssistanceDetailLinkHtml() {
  return '<section class="section" data-request-assistance-detail="true">' +
    '<p class="muted" data-request-assistance-detail-link="true">' +
    'What happens after you send a request, and the limits that apply, are on ' +
    '<a href="/request-assistance/">the request page</a>.</p></section>';
}

// The definition paragraph under the next-steps H1.
//
// It used to be a 22-word label ("Use this page when you want everything in one
// place: ...") that defined nothing, so every /<city>/next-steps/ and
// /states/<ST>/next-steps/ page failed the page-shape definition check: the one
// paragraph an answer engine is most likely to lift said what the page was *for*
// but never what it *is* (Search Readiness q1, 3 Nov 2026 - uscisexam,
// theaccidentguides, neuroevalguides and hormonesivhair all scored
// "opening paragraph is 22 words and defines nothing (needs 40-60, 'X is ...')").
//
// The replacement is a real "X is ..." definition, sized to the 40-60 word window
// the checklist asks for so it stays quotable whole, and it names the market -
// the only thing that genuinely differs between these pages.
// Guarded by scripts/validation/next_steps_definition_contract.js, which counts the
// words and requires the copula on every rendered next-steps page.
function renderNextStepsDefinitionHtml(marketScoped, marketLabel, seniorLiving, localDefinition) {
  // A market with its own figures opens on them: the same 45-word definition of
  // "the decision hub" on every city's next-steps page was most of what two of
  // them shared after the form (Search Readiness q1, 7 Nov 2026,
  // uscisexam portland-or / columbia-sc). Still 40-60 words with a copula.
  const own = String(localDefinition || '').trim();
  const ownWords = cityLocalFacts.words(own);
  if (marketScoped && own && ownWords >= 42 && ownWords <= 58 && /\b(is|are)\b/.test(own.replace(/<[^>]+>/g, ' '))) {
    return '<p class="muted" data-next-steps-definition="true">' + own + '</p>';
  }
  const subject = marketScoped
    ? 'This next-steps page for ' + escapeHtml(marketLabel)
    : 'This next-steps page';
  // Senior living: the page is about finding a care home for a parent, and its
  // title is "Next: <place> | Memphis Senior Care Homes". The generic wording
  // never said what the page was about, so its first 100 words answered nothing
  // in the title (Search Readiness q1 d1, 5 Nov 2026: millington-tn,
  // bartlett-tn, methodist-university-hospital next steps).
  if (seniorLiving) {
    return '<p class="muted" data-next-steps-definition="true">' + subject +
      ' is where a family choosing senior care homes for a parent takes the next step:' +
      ' a short care-needs request so licensed assisted living or memory care communities can be asked about,' +
      ' the guides on cost and TennCare, and the licensed communities listed for ' +
      (marketScoped ? escapeHtml(marketLabel) : 'the Memphis area') + '.</p>';
  }
  return '<p class="muted" data-next-steps-definition="true">' + subject +
    ' is where you take the next step after reading:' +
    ' the request form, the guides on cost and timing, and the self-serve' +
    ' lookup tools, so you can send us a request, keep comparing, or check' +
    ' the details yourself.</p>';
}

function renderGlobalNextStepsProcessHtml(verticalKey, compareHref, toolsHref) {
  const vk = String(verticalKey || '').toLowerCase();
  const byVertical = {
    dentistry: {
      heading: 'How to move from research to a confirmed dental visit',
      steps: [
        'Write down the procedure or symptom and note whether you need a general dentist, an oral surgeon or specialist, or an urgent appointment.',
        'Ask each office for an itemized written treatment plan showing procedure codes, total fee, insurance or discount-plan coverage, and what follow-up visits cost.',
        'Verify the dentist’s active license and any public board actions in your state dental board lookup before paying a deposit.',
        'Send us a request with the form below, or call two offices directly to compare availability and written estimates.'
      ],
      compareLabel: 'Dental cost, insurance, and treatment guides',
      toolsLabel: 'Dental FAQ and license-check links'
    },
    pi: {
      heading: 'How to move from research to choosing a personal injury lawyer',
      steps: [
        'Write down the incident date, injury timeline, insurance claim numbers, and any medical or police records you already have.',
        'Verify any attorney’s active license and public discipline history in your state bar lookup before scheduling a consultation.',
        'Ask for the written contingency fee percentage, any trial step-up, and how case expenses are handled if the claim does not recover.',
        'Send us a request with the form below, or contact two firms from your state directory to compare who handles the file day to day.'
      ],
      compareLabel: 'Fee, timeline, and lawyer-comparison guides',
      toolsLabel: 'Personal injury FAQ and bar lookup tools'
    },
    uscis_medical: {
      heading: 'How to move from research to booking your Form I-693 exam',
      steps: [
        'Confirm your vaccination records, government photo ID, and current Form I-693 edition before calling any clinic.',
        'Verify the doctor is listed on the official USCIS Find a Civil Surgeon tool — regular primary-care doctors cannot sign Form I-693.',
        'Ask for an itemized quote covering the exam fee, required blood/urine lab tests, any missing vaccines, and sealed-envelope turnaround time.',
        'Send us a request with the form below, or call two civil surgeons in your area to confirm openings and total turnaround.'
      ],
      compareLabel: 'I-693 cost, checklist, and timing guides',
      toolsLabel: 'USCIS medical exam FAQ and civil-surgeon lookup'
    },
    neuro: {
      heading: 'How to move from research to booking a neuro evaluation',
      steps: [
        'Define the referral question — ADHD, autism, learning profile, or cognitive testing — and gather prior school or medical records.',
        'Ask each clinic for an itemized hours estimate, the CPT billing codes used, and whether feedback and a written report are included.',
        'Verify the clinician’s state license and whether the practice accepts your insurance or provides an out-of-network superbill.',
        'Send us a request with the form below, or contact two local practices to compare waitlists, telehealth rules, and report turnaround.'
      ],
      compareLabel: 'Evaluation pricing, insurance, and report guides',
      toolsLabel: 'Neuro evaluation FAQ and verification tools'
    },
    trt: {
      heading: 'How to move from research to comparing hormone and wellness clinics',
      steps: [
        'Confirm which baseline blood panels you need (such as total and free testosterone, estradiol, hematocrit, or thyroid markers) before signing a plan.',
        'Ask for the full monthly cost in writing, including lab work, follow-up visits, medication, and cancellation terms.',
        'Verify the prescribing clinician’s state medical license and confirm whether an in-person or telehealth exam is required in your state.',
        'Send us a request with the form below, or contact two clinics directly to compare lab protocols and transparent pricing.'
      ],
      compareLabel: 'TRT pricing, lab-work, and clinic comparison guides',
      toolsLabel: 'Hormone clinic FAQ and lookup tools'
    },
    senior_living: {
      heading: 'How to move from research to touring licensed senior care homes',
      steps: [
        'Write down the daily help your parent needs (bathing, dressing, medications, or secured memory care) and your realistic monthly budget.',
        'Check each community’s state license and recent inspection record in the Tennessee or Mississippi registry before touring.',
        'Compare all-in monthly pricing by care level, staffing ratios at night, and whether the community accepts TennCare CHOICES or Medicaid waivers.',
        'Send us your request below and a person on our team writes back, or call communities directly from your town directory.'
      ],
      compareLabel: 'Senior care cost, tour-questions, and Medicaid guides',
      toolsLabel: 'Senior care FAQ and state inspection guides'
    }
  };
  const cfg = byVertical[vk] || {
    heading: 'How to move from research to a confirmed choice',
    steps: [
      'Write down the specific service you need, your timing, and your main constraints.',
      'Check licensing, scope, and written pricing before sharing sensitive personal details.',
      'Compare at least two providers using the same checklist of questions.',
      'Send us a request with the form below, or contact providers directly once your criteria are clear.'
    ],
    compareLabel: 'Education-first comparison guides',
    toolsLabel: 'Self-serve FAQ and verification tools'
  };
  return (
    '<div class="card" data-next-steps-process="true">' +
      '<h2>' + escapeHtml(cfg.heading) + '</h2>' +
      '<ol data-next-steps-steps="true">' +
        cfg.steps.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') +
      '</ol>' +
      '<h3>Compare your three paths</h3>' +
      '<div class="table-wrap"><table class="data-table" data-next-steps-compare-table="true">' +
        '<thead><tr><th scope="col">Path</th><th scope="col">Best when</th><th scope="col">What you get</th><th scope="col">Where to go</th></tr></thead>' +
        '<tbody>' +
          '<tr><th scope="row">Send us a request</th><td>You know what you need and want help with the next step.</td><td>A way to ask us for help, with no obligation.</td><td><a href="#request-assistance-form">Jump to the full form</a></td></tr>' +
          '<tr><th scope="row">Compare options first</th><td>Cost, timing, or questions to ask are still unsettled.</td><td>' + escapeHtml(cfg.compareLabel) + '.</td><td><a href="' + escapeHtml(compareHref) + '">Compare Options</a></td></tr>' +
          '<tr><th scope="row">Use lookup tools</th><td>You want to verify licenses or quick answers yourself.</td><td>' + escapeHtml(cfg.toolsLabel) + '.</td><td><a href="' + escapeHtml(toolsHref) + '">Use Lookup Tools</a></td></tr>' +
        '</tbody>' +
      '</table></div>' +
    '</div>'
  );
}

function renderDedicatedNextStepsHubHtml(opts) {
  var compareHref = String(opts && opts.compareHref ? opts.compareHref : '/guides/');
  var trainingBanner = (String(process.env.LKG_ENV || '').toLowerCase() === 'training' && String(process.env.PAGE_SET_FILE || '').endsWith('starter_v1.json'))
    ? renderTrainingBannerHtml('Sandbox next-steps page. Use this to practice conversion-flow audits.')
    : '';
  var toolsHref = String(opts && opts.toolsHref ? opts.toolsHref : '/faq/');
  var sponsorRouting = opts && opts.sponsorRouting ? opts.sponsorRouting : null;
  var requestAssistanceHtml = stripRequestAssistanceHero(String(opts && opts.requestAssistanceHtml ? opts.requestAssistanceHtml : ''));
  requestAssistanceHtml = stripRequestAssistanceDuplicateProse(requestAssistanceHtml);
  if (requestAssistanceHtml.trim()) requestAssistanceHtml += renderRequestAssistanceDetailLinkHtml();
  requestAssistanceHtml = applyVerticalLeadRoutingToRequestAssistanceHtml(requestAssistanceHtml, sponsorRouting);
  // The form's styles are scoped to the request page's wrapper <div>, which
  // reorderMainSections does not keep: each section carries the class itself.
  requestAssistanceHtml = requestAssistanceHtml.replace(/<section class="section"/g, '<section class="section request-assistance-shell"');
  var marketLabel = String(opts && opts.marketLabel ? opts.marketLabel : 'this market');
  // The global /next-steps/ page is not scoped to a market - it passes the brand
  // name as a stand-in - and "In USCIS Exam Guides, three paths lead out" is not
  // a sentence anyone would write. Callers that really are market-scoped say so.
  var marketScoped = !(opts && opts.marketScoped === false);
  var pageTitle = String(opts && opts.pageTitle ? opts.pageTitle : 'Next steps');
  var globalProcessHtml = !marketScoped
    ? renderGlobalNextStepsProcessHtml(opts && opts.verticalKey, compareHref, toolsHref)
    : '';
  return (
    trainingBanner +
    '<section class="hero" data-next-steps-page-hero="true">' +
      '<p class="kicker">Next steps</p>' +
      '<h1>' + escapeHtml(pageTitle) + '</h1>' +
      renderNextStepsDefinitionHtml(marketScoped, marketLabel, Boolean(opts && opts.seniorLiving), String((opts && opts.localDefinition) || '')) +
    '</section>' +
    '<section class="section next-steps-page-shell" data-next-steps-page-shell="true">' +
      '<div class="card" data-next-steps-page-intro="true">' +
        // The heading was a label and the paragraph beneath it was byte-for-byte
        // identical on all 57 of these pages, which is the worst possible shape
        // for the one paragraph an extractor is most likely to lift. Both now
        // name the market, which is the only thing that actually differs between
        // them, and the answer is sized to be quotable whole.
        '<h2>' + (marketScoped ? 'What should you do next in ' + escapeHtml(marketLabel) + '?' : 'What should you do next?') + '</h2>' +
        renderNextStepsAnswerHtml(marketScoped, escapeHtml(marketLabel),
          composeAnswerSpan([composeNextStepsAnswer(marketScoped, marketLabel, String(opts && opts.localLead ? opts.localLead : ''))])) +
        (opts && opts.localNames && opts.localNames.length
          ? '<p>First on our alphabetical list for ' + escapeHtml(marketLabel) + ':</p><ul data-next-steps-first-listed="true">' + opts.localNames.map((n) => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>'
          : '') +
      '</div>' +
      globalProcessHtml +
      // The page's own facts (providers listed for this market, the USCIS field
      // office) sit right under the answer, before the shared form.
      String(opts && opts.localHtml ? opts.localHtml : '') +
      // Each card is a heading and its one action. The explanatory paragraphs,
      // the three-line checklist restating the cards and the "routing system"
      // line were the same ~110 words on every city's page, which made any two
      // /<city>/next-steps/ pages more than half identical (Search Readiness q1,
      // 5 Nov 2026: des-moines-ia vs portland-or 0.69, 5-word shingles) and is
      // why Google left most of them "Crawled - currently not indexed".
      '<div class="grid" data-next-steps-cards="true">' +
        '<div class="card" data-next-steps-card="direct-match">' +
          '<h3>Send a request</h3>' +
          '<p class="actions"><a class="button button-primary" data-next-steps-primary="true" href="#request-assistance-form">Jump to the full form</a></p>' +
        (sponsorRouting && sponsorRouting.sponsor_slug ? ('<p class="muted" data-next-steps-sponsor-routing="true">' + escapeHtml(buildSponsorDisclosureLine()) + ' • Routed to ' + escapeHtml(String(sponsorRouting.sponsor_name || sponsorRouting.sponsor_slug || 'the active sponsor')) + '.</p>' + (getSurfaceAsset(sponsorRouting, 'mid') ? '<p class="next-steps-sponsor-media"><img src="/' + escapeHtml(String(getSurfaceAsset(sponsorRouting, 'mid')).replace(/^data\//,'')) + '" alt="' + escapeHtml(String(sponsorRouting.sponsor_name || sponsorRouting.sponsor_slug || 'Sponsor')) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '')) : '') +
        '</div>' +
        '<div class="card" data-next-steps-card="compare">' +
          '<h3>Compare your options</h3>' +
          '<p class="actions"><a class="button button-secondary" data-next-steps-compare="true" href="' + escapeHtml(compareHref) + '">Compare Options</a></p>' +
        '</div>' +
        '<div class="card" data-next-steps-card="tools">' +
          '<h3>Use lookup tools</h3>' +
          '<p class="actions"><a class="button button-secondary" data-next-steps-tools="true" href="' + escapeHtml(toolsHref) + '">Use Lookup Tools</a></p>' +
        '</div>' +
      '</div>' +
    '</section>' +
    requestAssistanceHtml
  );
}


function applyVerticalLeadRoutingToRequestAssistanceHtml(requestAssistanceHtml, sponsorRouting) {
  let html = String(requestAssistanceHtml || '');
  if (!sponsorRouting || !sponsorRouting.sponsor_slug) return html;
  const disclosure = buildSponsorDisclosureLine();
  const sponsorName = sponsorRouting.sponsor_name || 'Featured sponsor';
  const sponsorPhone = sponsorRouting.sponsor_phone ? '<p class="muted">Call ' + escapeHtml(String(sponsorRouting.sponsor_phone)) + '</p>' : '';
  const sponsorWebsite = sponsorRouting.sponsor_website || '#request-assistance-form';
  const sponsorImage = getSurfaceAsset(sponsorRouting, 'top');
  const imageHtml = sponsorImage ? '<p class="ra-sponsored-media"><img src="/' + escapeHtml(String(sponsorImage).replace(/^data\//,'')) + '" alt="' + escapeHtml(String(sponsorName)) + ' sponsor creative" loading="lazy" decoding="async" /></p>' : '';
  const note = '<section class="section sponsored-cta-surface" data-request-assistance-sponsor="true" data-sponsored-surface="top-cta"><div class="card"><p class="kicker">' + escapeHtml(disclosure) + '</p><h2>' + escapeHtml(String(sponsorName)) + '</h2><p class="muted">This page currently has a sponsor.</p>' + imageHtml + sponsorPhone + '<p class="actions"><a class="button button-primary" data-sponsored-cta="true" href="' + escapeHtml(String(sponsorWebsite)) + '">Contact ' + escapeHtml(String(sponsorName)) + '</a></p></div></section>';
  if (!html.includes('data-request-assistance-sponsor="true"')) {
    html = html.replace(/(<section class="section" data-request-assistance-form-primary="true">)/, note + '\n$1');
  }
  html = html.replace('id="sponsor_slug" name="sponsor_slug" value=""', 'id="sponsor_slug" name="sponsor_slug" value="' + escapeHtml(String(sponsorRouting.sponsor_slug || '')) + '"');
  html = html.replace('id="sponsor_scope" name="sponsor_scope" value=""', 'id="sponsor_scope" name="sponsor_scope" value="' + escapeHtml(String(sponsorRouting.sponsor_scope || 'vertical_buyout')) + '"');
  html = html.replace('id="campaign_slug" name="campaign_slug" value=""', 'id="campaign_slug" name="campaign_slug" value="' + escapeHtml(String(sponsorRouting.campaign_slug || '')) + '"');
  if (!html.includes('id="lead_target"')) {
    html = html.replace('id="campaign_slug" name="campaign_slug" value="' + escapeHtml(String(sponsorRouting.campaign_slug || '')) + '" />', 'id="campaign_slug" name="campaign_slug" value="' + escapeHtml(String(sponsorRouting.campaign_slug || '')) + '" />\n            <input type="hidden" id="lead_target" name="lead_target" value="' + escapeHtml(String(sponsorRouting.lead_target || '')) + '" />');
  }
  return html;
}

function renderInlineScripts(inlineScripts, city) {
  if (!inlineScripts || inlineScripts.length === 0) return "";
  return inlineScripts.map((code) => `<script>\n${applyCityTokens(code, city)}\n</script>`).join("\n\n");
}

// Example provider lists (non-canonical, editorial-neutral)
// Used only when city-specific files exist under data/example_providers/<vertical>/
// Supports either:
//  - single list: <citySlug>.json
//  - multi sub-industry lists: <citySlug>__<subKey>.json
function normalizeExampleProviderList(raw) {
  if (!Array.isArray(raw)) return null;
  const out = raw
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      name: String(x.name || '').trim(),
      category: String(x.category || x.type || x.specialty || '').trim(),
      city: String(x.city || '').trim(),
      state: String(x.state || '').trim(),
      // "Use this example when you want ..." is an editor's note about why the
      // provider was picked, not a fact about it; four of them on one page were
      // the same 8 words four times (Search Readiness q1 slot test, dallas-tx).
      attributes: Array.isArray(x.attributes) ? x.attributes.map((v) => String(v || '').trim()).filter((v) => v && !/^use this example when you want\b/i.test(v)).slice(0, 4) : [],
      offers_evaluation: x.offers_evaluation === true,
      offers_therapy: x.offers_therapy === true,
      therapy_focus: String(x.therapy_focus || '').trim(),
      offers_peptide_programs: x.offers_peptide_programs === true,
      peptide_program_notes: String(x.peptide_program_notes || '').trim(),
      peptide_program_source: String(x.peptide_program_source || 'unknown').trim() || 'unknown'
    }))
    .filter((x) => x.name)
    .slice(0, 12);
  return out.length ? out : null;
}

function getExampleProviderSubKeys(verticalKey) {
  const vk = String(verticalKey || '').toLowerCase();
  if (vk === 'trt') return ['trt', 'iv_hydration', 'hair_restoration'];
  // Neuro: the two evaluation lists, then the optional therapy-practice list
  // (scripts/lib/neuro_services.js).
  if (vk === 'neuro') return ['adhd_eval', 'autism_eval', neuroServices.THERAPY_SUBKEY];
  // USCIS pack key varies; keep single-file by default unless extended.
  return [];
}

function loadExampleProviderLists(verticalKey, citySlug) {
  try {
    const vk = String(verticalKey || '').toLowerCase();
    const dir = path.join(DATA_DIR, 'example_providers', String(verticalKey || ''));
    if (!fs.existsSync(dir)) return null;

    const lists = [];
    const subKeys = getExampleProviderSubKeys(vk);

    // Multi sub-industry lists first (deterministic order)
    if (subKeys && subKeys.length) {
      subKeys.forEach((subKey) => {
        const p = path.join(dir, `${String(citySlug || '')}__${String(subKey)}.json`);
        if (!fs.existsSync(p)) return;
        const raw = readJson(p);
        const normalized = normalizeExampleProviderList(raw);
        if (!normalized) return;
        lists.push({ subKey: String(subKey), providers: normalized });
      });
    }

    // Fallback single list
    const single = path.join(dir, `${String(citySlug || '')}.json`);
    if (fs.existsSync(single)) {
      const normalized = normalizeExampleProviderList(readJson(single));
      if (normalized) lists.push({ subKey: '', providers: normalized });
    }

    return lists.length ? lists : null;
  } catch (e) {
    return null;
  }
}


// City-specific block for /<city>/next-steps/. Without it every city's
// next-steps page was the same decision hub with the city name swapped, and
// Google folded uscisexam's /wilmington-de/next-steps/ into another page as a
// duplicate (Search Console, 16 Oct 2026). Each page now names the providers
// already listed for that city (same data, alphabetical, no ranking) and, for
// the USCIS pack, the field office the city's ZIP codes are assigned to (USCIS
// ZIP-to-field-office file, data/research/uscis_medical/field_office_assignments.json).
let _fieldOfficeAssignments;
function uscisFieldOffices(citySlug) {
  if (_fieldOfficeAssignments === undefined) {
    const p = path.join(DATA_DIR, 'research', 'uscis_medical', 'field_office_assignments.json');
    _fieldOfficeAssignments = fs.existsSync(p) ? readJson(p) : null;
  }
  const row = _fieldOfficeAssignments && _fieldOfficeAssignments.cities && _fieldOfficeAssignments.cities[citySlug];
  return row && Array.isArray(row.field_offices) ? { row, source: _fieldOfficeAssignments.source || {} } : null;
}

// The local clause a /<city>/next-steps/ answer opens with, from the same data
// as the page's local block: the nearest licensed community (senior), the civil
// surgeons listed and the USCIS field office (USCIS), the firms the state
// directory lists (personal injury). '' when the city has none, and the answer
// keeps its generic wording. The answer was the same 45 words on every city's
// page, which with the form made two cities' pages read as one (Search
// Readiness q1, 7 Nov 2026).
function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}
// Names are shown as a list, never packed into a sentence (Search Readiness d2).
// They stay near the top of the next-steps page: without them two cities' pages
// read as one (cross_page_similarity_contract.js).
function firstListedNames(verticalKey, city) {
  const vk = String(verticalKey || '').toLowerCase();
  if (!(vk.includes('uscis') || vk === 'trt' || vk === 'neuro')) return [];
  const lists = loadExampleProviderLists(verticalKey, String((city && city.slug) || '')) || [];
  return [...new Set(lists.flatMap((l) => l.providers.map((p) => p.name)))]
    .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' })).slice(0, 3);
}
function namedOnPage(count, noun) {
  return (count === 1 ? 'the one ' + noun + ' on our list is' : 'the ' + count + ' ' + noun + 's on our list are') +
    ' named on this page' + (noun === 'provider' ? ', in alphabetical order with no ranking' : '');
}
function nextStepsLocalLead(verticalKey, city) {
  const slug = String((city && city.slug) || '');
  const vk = String(verticalKey || '').toLowerCase();
  // The hero definition opens on senior.nextStepsLead(); the answer says a different fact.
  if (vk === 'senior_living' || vk === 'senior-living') return senior.nextStepsAnswerLead(city) || senior.nextStepsLead(city);
  if (vk.includes('uscis')) {
    const lists = loadExampleProviderLists(verticalKey, slug) || [];
    const count = new Set(lists.flatMap((l) => l.providers.map((p) => p.name))).size;
    const fo = uscisFieldOffices(slug);
    const office = fo && fo.row.field_offices[0] ? fo.row.field_offices[0].office_name + ' Field Office' : '';
    const bits = [];
    if (count) bits.push(namedOnPage(count, 'civil surgeon'));
    if (office) bits.push('green card interviews for these ZIP codes are held at the ' + office);
    return bits.join(', and ');
  }
  if (isPersonalInjury(verticalKey)) {
    const st = String((city && city.state) || slug.split('-').pop() || '').toLowerCase();
    const sf = readJsonIfExistsSafe(path.join(DATA_DIR, 'pi_state_firms', st + '.json'));
    const firms = [...new Set(((sf && sf.firms) || []).filter((f) => f && f.name && f.source_city_slug === slug).map((f) => String(f.name)))]
      .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
    if (!firms.length) return '';
    return 'our ' + String((sf && sf.state_name) || st.toUpperCase()) + ' directory lists ' + firms.length + ' personal injury firm' + (firms.length === 1 ? '' : 's') +
      ' here, among them ' + joinNames(firms.slice(0, 2)) + ', and every lawyer can be checked in the state licence and discipline records';
  }
  // Hormone and neuro sites: how many providers this city's page lists, so the
  // answer is this city's (Search Readiness q1, 7 Nov 2026).
  if (vk === 'trt' || vk === 'neuro') {
    const lists = loadExampleProviderLists(verticalKey, slug) || [];
    const count = new Set(lists.flatMap((l) => l.providers.map((p) => p.name))).size;
    if (count >= 2) return namedOnPage(count, 'provider');
  }
  return '';
}

// The city's own next-steps answer: the local clause, then as much of a shared
// tail as keeps it at 40-60 words. '' when there is none, and the page then
// lists the three paths (lib/next_steps_answer.js).
function composeNextStepsAnswer(marketScoped, marketLabel, lead) {
  if (!marketScoped || !lead) return '';
  const count = (t) => (String(t).replace(/<[^>]+>/g, ' ').match(/[A-Za-z0-9][\w'’-]*/g) || []).length;
  const head = 'In ' + escapeHtml(marketLabel) + ', ' + escapeHtml(lead) + '.';
  // Shortest tail first: the tail is the part every city's answer shares, so it
  // gets only the words the 40-word floor needs (Search Readiness q1, 7 Nov 2026).
  const tails = [
    ' Send the form below and we will read your request.',
    ' Send the form below if you want help reaching a provider, or open the guides first.',
    ' Send the form below if you want help reaching a provider, or open the guides if cost, timing, or questions to ask are still unsettled.',
  ];
  for (const t of tails) { const n = count(head + t); if (n >= 40 && n <= 60) return head + t; }
  return '';
}

function readJsonIfExistsSafe(fp) {
  try { return fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : null; } catch (_) { return null; }
}

function renderNextStepsLocalHtml(verticalKey, city) {
  const slug = String((city && city.slug) || '');
  const market = String((city && (city.marketLabel || city.city)) || slug);
  const vk = String(verticalKey || '').toLowerCase();
  const parts = [];
  if (senior.isSeniorLiving && (vk === 'senior_living' || vk === 'senior-living')) return senior.nextStepsLocalHtml(city);
  // The city's own researched lead (USCIS: which local office is itself a civil
  // surgeon, what the county health department charges). It is the one paragraph
  // that differs city to city; without it two /<city>/next-steps/ pages were
  // 0.60-0.62 alike and read as template filler (Search Readiness q1, 7 Nov 2026,
  // uscisexam.com des-moines-ia / portland-or / columbia-sc). Template-fallback
  // content is never shown: it is the city name in a fixed sentence.
  if (vk.includes('uscis')) {
    const cc = loadOptionalCityContent(verticalKey, slug);
    if (cc && !cc.is_template_fallback && cc.city_intro_override) {
      parts.push((cc.heading ? '<p><strong>' + escapeHtml(String(cc.heading)) + '.</strong></p>' : '') +
        '<p data-next-steps-local-lead="true">' + escapeHtml(String(cc.city_intro_override)) + '</p>');
    }
  }
  // Personal injury: the firms our state directory lists for this city, in the
  // same neutral alphabetical form as the providers below, and the state's own
  // lawyer licence lookup. No "best" or "top" wording (spry brain, 1 Nov 2026).
  if (isPersonalInjury(verticalKey)) {
    const st = String((city && city.state) || slug.split('-').pop() || '').toLowerCase();
    const sf = readJsonIfExistsSafe(path.join(DATA_DIR, 'pi_state_firms', st + '.json'));
    const firms = [...new Set(((sf && sf.firms) || []).filter((f) => f && f.name && f.source_city_slug === slug).map((f) => String(f.name)))]
      .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' })).slice(0, 9);
    if (firms.length) {
      parts.push('<p>Personal injury firms our ' + escapeHtml(String((sf && sf.state_name) || st.toUpperCase())) + ' directory lists in ' + escapeHtml(market) + ' (alphabetical, not ranked or endorsed):</p>' +
        '<ul data-next-steps-local-providers="true">' + firms.map((n) => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>');
    }
    const links = readJsonIfExistsSafe(path.join(DATA_DIR, 'pi_state_disciplinary_links.json')) || {};
    const bar = links[st.toUpperCase()];
    if (bar) parts.push('<p>Before you sign anything, look the lawyer up in the ' + escapeHtml(String((sf && sf.state_name) || st.toUpperCase())) + ' attorney licence and discipline records: <a href="' + escapeHtml(String(bar)) + '" rel="nofollow noopener">' + escapeHtml(String(bar).replace(/^https?:\/\//, '').replace(/\/.*$/, '')) + '</a>.</p>');
  }
  const lists = loadExampleProviderLists(verticalKey, slug) || [];
  const names = [...new Set(lists.flatMap((l) => l.providers.map((p) => p.name)))]
    .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }))
    .slice(0, 9);
  if (names.length) {
    parts.push(
      '<p>Providers listed on our <a href="/' + escapeHtml(slug) + '/">' + escapeHtml(market) + ' page</a> (alphabetical, not ranked or endorsed):</p>' +
      '<ul data-next-steps-local-providers="true">' + names.map((n) => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>'
    );
  }
  if (vk.includes('uscis')) {
    // The USCIS locator's own list for this city, in its distance order: the
    // one block on this page no other city's can carry.
    const cc = loadOptionalCityContent(verticalKey, slug);
    // A <div>, not a <section>: reorderMainSections() splits <main> on sections,
    // and a section inside this card would cut the card in two.
    if (cc && cc.civil_surgeon_locator) parts.push(renderCivilSurgeonLocatorTable(cc.civil_surgeon_locator).replace(/^<section\b/, '<div').replace(/<\/section>$/, '</div>'));
    const fo = uscisFieldOffices(slug);
    if (fo) {
      const offices = fo.row.field_offices.map((o) =>
        '<li>' + escapeHtml(o.office_name) + ' Field Office, ' + escapeHtml(o.street) + ', ' + escapeHtml(o.office_city) + ', ' + escapeHtml(o.office_state) + ' ' + escapeHtml(o.office_zip) +
        ' (' + escapeHtml(String(o.zip_codes_assigned)) + ' of ' + escapeHtml(String(fo.row.zip_codes_in_city)) + ' ' + escapeHtml(fo.row.csv_city) + ' ZIP codes)</li>').join('');
      parts.push(
        '<p>USCIS field office for ' + escapeHtml(market) + ' ZIP codes (green card interviews for these ZIP codes are scheduled there):</p>' +
        '<ul data-next-steps-field-office="true">' + offices + '</ul>' +
        '<p class="muted">Source: USCIS ZIP code assignment file (' + escapeHtml(String(fo.source.file_vintage || '')) + '). Confirm your own office on your USCIS notice or the <a href="' + escapeHtml(String(fo.source.page || 'https://www.uscis.gov/about-us/find-a-uscis-office/field-offices')) + '">USCIS field office locator</a>.</p>'
      );
    }
  }
  // Deliberately NOT repeated here: the city's `local_vetting_points`,
  // `wait_time_notes` and the rest of data/city_content/<vertical>/<slug>.json.
  // Those fields read as per-city research but are template prose with the city
  // name interpolated - des-moines-ia, portland-or and columbia-sc share three of
  // their four vetting points word for word - so surfacing them here raised the
  // similarity between two city next-steps pages instead of lowering it (measured
  // 0.692 -> 0.698, 3 Nov 2026). They are already on the city hub page, which is
  // the page that should carry them.
  // The figures the city page leads with (crash census, Medicare billing) sit
  // here too, as their own section after the local card: they are the part of
  // this page no other city's next-steps page can carry (Search Readiness q1,
  // 7 Nov 2026). Neuro uses its research file's own city / state table.
  const facts = cityLocalFacts.forCity(verticalKey, city);
  let factsHtml = facts && facts.html ? facts.html : '';
  if (!factsHtml && vk === 'neuro') {
    const cc = loadOptionalCityContent(verticalKey, slug);
    if (cc && cc.cost_comparison_table) factsHtml = renderCityCostComparisonTable(cc.cost_comparison_table).replace('<section class="city-supplement city-supplement-structured"', '<section class="section city-supplement-structured"');
  }
  if (!parts.length) return factsHtml;
  return '<section class="section" data-next-steps-local="true"><div class="card"><h2>In ' + escapeHtml(market) + '</h2>' + parts.join('') + '</div></section>' + factsHtml;
}

function getServicePluralForVertical(verticalKey) {
  const v = String(verticalKey || "").toLowerCase();
  if (v === "pi" || v === "personal_injury" || v === "personal-injury") return "personal injury lawyers";
  if (v === "dentistry" || v === "dental") return "dentists";
  if (v === "trt" || v === "hormone") return "TRT providers";
  if (v === "neuro" || v === "neurology") return "neuro evaluation providers";
  if (v === "us-cis" || v === "uscis" || v === "immigration_medical" || v === "immigration-medical") return "immigration medical exam providers";
  return "providers";
}

function renderLLMBaitQuestionHtml(verticalKey, city) {
  // Senior pages ask no "who are the best" question: we rank nobody.
  if (senior.isSeniorLiving(String(verticalKey || '').toLowerCase())) return '';
  const cityName = String((city && (city.city || city.marketLabel || city.name)) ? (city.city || city.marketLabel || city.name) : "");
  const cityOnly = cityName.split(",")[0].trim() || cityName || "this market";
  const stateAbbr = String((city && city.state) ? city.state : "").toUpperCase();
  // PI (theaccidentguides.com): no "best/top/expert" wording about lawyers (spry brain, Accident guides / PI law firms, 1 Nov 2026).
  const question = isPersonalInjury(verticalKey)
    // "an injury lawyer", not "a personal injury lawyer": the related-search links
    // below end in "a personal injury lawyer in <City>, <ST>" three times, and with a
    // multi-word city a fourth copy here made the same 8 words repeat four times.
    ? `How do I choose an injury lawyer in ${cityOnly}${stateAbbr ? ", " + stateAbbr : ""}?`
    : `Who are the best ${getServicePluralForVertical(verticalKey)} in ${cityOnly}${stateAbbr ? ", " + stateAbbr : ""}?`;

  // One sentence: the checklist it used to restate is on the guides.
  const body = (isPersonalInjury(verticalKey) ? `No single lawyer is right for every case;` : `There is no universal “best”;`) + ` verify the licence in the state lookup below before you compare anything else.`;

  return (
    `<section class="section" data-llm-bait="question">` +
      `<p><strong>${escapeHtml(question)}</strong></p>` +
      `<p class="muted">${escapeHtml(body)}</p>` +
    `</section>`
  );
}

// Insert `block` after the <section> carrying `attr`, else after the page's first
// section (the hero), else at the end. ensureCityHubRequiredBlocks called this
// on its last branch but it was never defined: any city page without a provider,
// listings or eval-framework section crashed the build with a ReferenceError.
function injectAfterSection(html, attr, block) {
  const out = String(html || '');
  const re = new RegExp('<section[^>]*' + attr + '[^>]*>[\\s\\S]*?<\\/section>', 'm');
  const m = out.match(re);
  if (m) return out.replace(m[0], m[0] + '\n' + block);
  const first = out.indexOf('</section>');
  if (first >= 0) return out.slice(0, first + 10) + '\n' + block + out.slice(first + 10);
  return out + '\n' + block;
}

function ensureCityHubRequiredBlocks(html, verticalKey, city) {
  let out = String(html || '');
  const baitRe = /<section[^>]*data-llm-bait="question"[\s\S]*?<\/section>/m;
  if (baitRe.test(out)) out = out.replace(baitRe, '');
  const q = renderLLMBaitQuestionHtml(verticalKey, city);
  if (out.includes('data-example-providers="true"')) {
    out = out.replace(/(<section[^>]*data-example-providers="true"[\s\S]*?<\/section>)/m, `${q}
$1`);
  } else if (out.includes('data-pi-home-directory="true"')) {
    out = out.replace(/(<section[^>]*data-pi-home-directory="true"[\s\S]*?<\/section>)/m, `${q}
$1`);
  } else if (out.includes('data-listings-block="true"')) {
    out = out.replace(/(<section[^>]*data-listings-block="true"[\s\S]*?<\/section>)/m, `${q}
$1`);
  } else if (out.includes('data-eval-framework="true"')) {
    out = out.replace(/(<section[^>]*data-eval-framework="true"[\s\S]*?<\/section>)/m, `${q}
$1`);
  } else {
    out = injectAfterSection(out, 'data-city-hero', q);
  }
  return out;
}

function renderEvalFrameworkHtml(verticalKey, city) {
  // Canonical, AI-safe evaluation framework section (non-promotional).
  // Injected via %%EVAL_FRAMEWORK%% token on city hub pages.
  const vk = String(verticalKey || '').trim().toLowerCase();
  const marketRaw = String((city && (city.marketLabel || city.slug)) || 'this area');
  const market = escapeHtml(marketRaw);
  const stateAbbr = escapeHtml(String((city && city.state) || '').toUpperCase());

  let heading = 'How people typically evaluate providers';
  let lead = 'When people look for a provider, they typically consider several practical factors before scheduling a consultation.';
  let bullets = [
    'Scope of service and fit for your needs',
    'Credential and license verification (use official state resources when available)',
    'Pricing structure and what is included vs billed separately',
    'Communication and follow-up expectations',
    'Practical logistics (location, scheduling, documentation)'
  ];

  if (vk === 'pi') {
    heading = 'How people typically evaluate personal injury lawyers in ' + market;
    lead = 'When people look for a personal injury lawyer, they typically compare practical factors before signing an agreement. This section is educational only and does not recommend or endorse any specific firm.';
    bullets = [
      'Relevant experience with similar cases (for example: car accidents, truck crashes, slip-and-falls, wrongful death)',
      'How fees are typically structured (many firms use a contingency fee; ask what percentage applies and whether costs are separate)',
      'Who will handle day-to-day communication (attorney vs team) and how updates are typically provided',
      'Local court and claims process familiarity (county and state procedures can affect timelines and steps)',
      'What information is requested during intake (documents, medical records, accident reports) and what next steps usually look like'
    ];
  } else if (vk === 'dentistry') {
    heading = 'How people typically evaluate dental clinics in ' + market;
    lead = 'When people look for a dentist, they typically compare practical factors like scope of care, credentials, and how treatment plans and pricing are explained. This section is educational only and does not recommend or endorse any provider.';
    bullets = [
      'Scope of services you need (general dentistry vs cosmetic, implants, orthodontics, etc.)',
      'What a first visit typically includes (exam, imaging, discussion of options) and whether a written treatment plan is provided',
      'Pricing transparency (what fees are discussed upfront, what insurance is accepted, and what financing options are available)',
      'Credential and license verification (confirm active licensing through the official ' + stateAbbr + ' resource)',
      'Follow-up policy and communication (how ongoing care and post-procedure questions are typically handled)'
    ];
  } else if (vk === 'trt') {
    heading = 'How people typically evaluate TRT / men\'s health clinics in ' + market;
    lead = 'When people compare TRT or men\'s health clinics, they typically focus on evaluation steps, lab monitoring, safety policies, and what ongoing follow-up looks like. This section is educational only and does not recommend or endorse any provider.';
    bullets = [
      'Clinical evaluation steps (what screening is done before treatment is discussed)',
      'Lab testing and monitoring (what labs are typically ordered and how follow-ups are scheduled)',
      'Medication and safety policies (how dosing decisions are typically made and what contraindications are considered)',
      'Whether the clinic also offers add-on services like weight loss programs, IV support, or peptide programs — and what extra monitoring those services require',
      'Pricing and membership structure (what is included, what is billed separately, and cancellation terms)',
      'Credential verification (confirm licensure and disciplinary status through official state resources)'
    ];

  } else if (vk === 'neuro') {
    heading = 'How people typically evaluate ADHD / autism evaluation providers in ' + market;
    lead = 'When people compare evaluation providers, they typically focus on the evaluation process, documentation requirements, and what follow-up looks like. This section is educational only and does not recommend or endorse any provider.';
    bullets = [
      'What types of evaluations are offered (for example: ADHD, autism) and whether the provider explains scope and limitations clearly',
      'What the intake process typically involves (history forms, questionnaires, school records, prior diagnoses, and consent)',
      'Who performs and reviews the evaluation (credentials, supervision model, and how results are typically documented)',
      'What timelines and follow-up look like (report delivery, feedback session, and what referrals may be suggested)',
      'Credential verification (confirm licensure and disciplinary status through official state resources)'
    ];
  } else if (vk === 'uscis_medical') {
    heading = 'How people typically evaluate USCIS civil surgeons in ' + market;
    lead = 'When people schedule an immigration medical exam (Form I-693), they typically compare practical factors like appointment steps, required documents, and how results are delivered. This section is educational only and does not recommend or endorse any provider.';
    bullets = [
      'Whether the provider is an authorized USCIS civil surgeon (confirm status via official resources when available)',
      'What documents are typically required at the appointment (ID, vaccination records, prior medical documentation as applicable)',
      'What the visit usually includes (exam steps, labs, vaccinations if needed, and how follow-ups are handled)',
      'How fees are explained (what is included vs billed separately, and what additional visits may cost)',
      'Turnaround expectations for completed I-693 paperwork (timelines vary; ask how delivery and sealing are handled)'
    ];
  }

  // The comparison checklist (lead, the five or six bullets, "what usually matters
  // most", "common mistake", "best for", the cost-vs-outcome line) is the same
  // ~270 words on every city page of a site, with the city name swapped in. It is
  // the site's method, not a fact about the city, so it lives once on the guides
  // and the city page links it; the markers stay so the answer-block contract
  // still finds its parts (Search Readiness q1, 7 Nov 2026: any two city pages
  // were more than half identical, 5-word shingles).
  void lead; void bullets;
  const guidesHref = vk === 'pi' ? '/guides/questions-to-ask-a-personal-injury-lawyer/' : '/guides/';
  const civilSurgeonChecklist = vk === 'uscis_medical'
    ? '<ol class="neutral-list">' +
        '<li data-eval-priority="true">Confirm the individual doctor is a designated civil surgeon using the official USCIS locator linked on this page.</li>' +
        '<li data-eval-best-for="true">Ask each office what the exam fee includes and what it bills separately.</li>' +
        '<li data-eval-cost-outcome="true">Before booking, confirm the documents to bring and how to collect the sealed form. See <a href="' + guidesHref + '">our guides</a> for the full checklist.</li>' +
      '</ol><p data-eval-avoid-if="true">No listing here is a ranking or an endorsement.</p>'
    : '';
  return (
    '<section class="section answer-block" data-eval-framework="true">' +
      '<h2>' + heading.replace(/^How people typically evaluate (.*) in (.*)$/, 'How should you compare $1 in $2?') + '</h2>' +
      (civilSurgeonChecklist || ('<ul class="neutral-list">' +
        '<li data-eval-priority="true">Check the licence first, in the official lookup on this page.</li>' +
        '<li data-eval-best-for="true">Then compare scope, fees and follow-up in writing.</li>' +
        '<li data-eval-avoid-if="true">No listing here is a ranking or an endorsement.</li>' +
        '<li data-eval-cost-outcome="true">The full checklist is in <a href="' + guidesHref + '">our guides</a>.</li>' +
      '</ul>')) +
    '</section>'
  );
}



function renderLocalizedConclusionHtml(verticalKey, city) {
  // Folded into the guides with the evaluation checklist: "What usually matters
  // most in <city>" was three sentences printed on every city page of a site with
  // the city name swapped in (Search Readiness q1, 7 Nov 2026).
  void verticalKey; void city;
  return '';
}

function renderStateAuthorityBlockHtml(stateName, cityCount) {
  // One line, markers kept for state_authority_contract.js: the four paragraphs
  // on how to use a state page were the same on all 50 (Search Readiness q1, 7 Nov 2026).
  void cityCount;
  return (
    '<section class="state-authority-block" data-state-authority-block="true" data-state-authority-strength="true" data-state-authority-dominance="true">' +
      '<p data-state-authority-direct="true">Check every provider in the official ' + escapeHtml(String(stateName || 'state')) + ' lookup before you compare anything else.</p>' +
    '</section>'
  );
}



function renderGuideGroupsHtml(groups) {
  const rendered = (Array.isArray(groups) ? groups : []).map((group) => {
    const items = (Array.isArray(group.items) ? group.items : []).map((item) => '<li><a href="' + escapeHtml(String(item.href || '#')) + '" data-decision-anchor="true">' + escapeHtml(String(item.label || 'Guide')) + '</a></li>').join('');
    return '<div class="guide-group-card" data-guide-group="true"><h3>' + escapeHtml(String(group.heading || 'Start here')) + '</h3><ul class="neutral-list">' + items + '</ul></div>';
  }).join('');
  return '<section class="section guide-groups" data-guide-groups="true" data-guides="true"><h2>Which guide should you read next?</h2><div class="guide-group-grid">' + rendered + '</div></section>';
}

function renderCityDecisionSupportHtml(verticalKey, city) {
  const vk = String(verticalKey || '').trim().toLowerCase();
  const marketRaw = String((city && (city.marketLabel || city.slug)) || 'this area');
  const market = escapeHtml(marketRaw);
  const config = {
    pi: {
      title: 'What to clarify before you sign anything in ' + market,
      lead: 'The useful version of a PI city page is not just who advertises nearby. It is whether the firm fits the accident type, explains fees clearly, protects evidence early, and sounds careful around insurer contact and case timing.',
      cards: [
        ['Case type and file fit', 'Ask whether the firm regularly handles your kind of case and what makes it stronger or weaker. A serious city page should help readers compare case fit instead of flattening every injury into the same shortlist.'],
        ['Fee and cost clarity', 'Use the city page to slow down around contingency language. The right question is not just whether the consultation is free. It is how fees, costs, liens, and settlement deductions are actually explained before you sign.'],
        ['Evidence and timing', 'Good firms usually ask early about photos, witnesses, records, scene conditions, and treatment timing. If a page never sounds interested in facts, that is useful information.'],
        ['Insurance pressure and statements', 'Many readers need help because insurer calls start before the medical picture is stable. A useful city page should make room for caution around recorded statements, early narratives, and pressure to move too fast.']
      ],
      groups: [
        { heading: 'Start here first', items: [
          { href: '/guides/what-to-do-after-an-accident/', label: 'What to do first' },
          { href: '/guides/evidence-checklist-after-an-accident/', label: 'Evidence checklist' },
          { href: '/guides/questions-to-ask-a-personal-injury-lawyer/', label: 'Questions to ask' },
          { href: '/guides/personal-injury-lawyer-red-flags/', label: 'Lawyer red flags' }
        ]},
        { heading: 'By case type', items: [
          { href: '/guides/what-to-do-after-an-accident/#car-accidents', label: 'Car accidents' },
          { href: '/guides/truck-accidents/', label: 'Truck accidents' },
          { href: '/guides/premises-liability/#slip-and-fall', label: 'Slip and fall' },
          { href: '/guides/wrongful-death/', label: 'Wrongful death' }
        ]},
        { heading: 'After you know your direction', items: [
          { href: '/guides/recorded-statements-and-insurance-calls/', label: 'Insurance calls' },
          { href: '/guides/personal-injury-fees-explained/', label: 'Fee guide' },
          { href: '/guides/#product-liability', label: 'Product liability' },
          { href: '/guides/#workplace-injuries', label: 'Workplace injuries' }
        ]}
      ]
    },
    dentistry: {
      title: 'What to clarify before you book in ' + market,
      lead: 'The useful version of a dental city page is not just who is nearby. It is whether the office matches the kind of treatment you need, explains costs cleanly, and knows when specialist care or a second opinion makes more sense.',
      cards: [
        ['Treatment scope and fit', 'Ask whether your issue sounds cosmetic, restorative, periodontal, urgent, or surgical. City pages should help people match the office to the problem instead of forcing every case into the same generic shortlist.'],
        ['Pricing clarity', 'Ask what the estimate includes, what may change after imaging, and which parts of the plan are urgent versus elective. The best dental quotes feel broken into stages, not bundled into one stressful number.'],
        ['Generalist vs specialist', 'Before you book, ask whether this sounds like general dental care or whether an endodontist, periodontist, oral surgeon, or cosmetic-focused provider should weigh in. Fit matters more than broad marketing claims.'],
        ['When to slow down', 'If the plan is expensive, irreversible, or poorly explained, use the city page to pivot into the second-opinion and red-flag guides before committing. Pressure is not proof that treatment is urgent.']
      ],
      groups: [
        { heading: 'Start here first', items: [
          { href: '/guides/how-to-choose/', label: 'How to choose a dentist' },
          { href: '/guides/questions-to-ask/', label: 'Questions to ask' },
          { href: '/guides/dental-red-flags/', label: 'Dental red flags' },
          { href: '/guides/dental-second-opinion/', label: 'Second opinion' }
        ]},
        { heading: 'By treatment type', items: [
          { href: '/guides/dental-implants/', label: 'Dental implants' },
          { href: '/guides/veneers/', label: 'Veneers' },
          { href: '/guides/emergency-dentist-vs-waiting/', label: 'Emergency vs waiting' }
        ]},
        { heading: 'After you know your direction', items: [
          { href: '/faq/', label: 'FAQ hub' }
        ]}
      ]
    },
    neuro: {
      title: 'What to clarify before you book in ' + market,
      lead: 'The useful version of a city page is not just who exists locally. It is whether the evaluation scope, report quality, timing, and follow-up path match the reason you are looking in the first place.',
      cards: [
        ['Pricing and scope', 'Ask whether intake, testing, scoring, report writing, and feedback are included. A lower number is not automatically better if the report or follow-up is too thin to support school, work, or treatment decisions.'],
        ['Report and feedback', 'Confirm what arrives in writing, how long delivery usually takes, and whether someone will walk you through the results in plain language. This matters more than generic claims about comprehensive testing.'],
        ['Records to gather', 'Before you contact anyone, organize prior diagnoses, school or work history, questionnaires, and outside records that could affect scope. Missing context often creates delay or unnecessary repeat testing.'],
        ['What happens next', 'Ask what decisions the evaluation can realistically support after the report: accommodations, therapy referrals, medication follow-up, coaching, or more testing. Good providers explain next steps without overselling certainty.']
      ],
      groups: [
        { heading: 'Start here first', items: [
          { href: '/guides/neuro-insurance-and-out-of-network/#questions-to-ask-before-neuro-testing', label: 'Questions to ask' },
          { href: '/guides/neuro-provider-red-flags/', label: 'Provider red flags' },
          { href: '/guides/neuro-evaluation-pricing/', label: 'Pricing' }
        ]},
        { heading: 'By evaluation format', items: [
          { href: '/guides/telehealth-vs-in-person-neuro/', label: 'Telehealth vs in person' },
          { href: '/guides/using-results-for-school-or-work/#what-a-neuro-report-includes', label: 'Report contents' },
          { href: '/guides/using-results-for-school-or-work/#what-to-expect-after-a-neuro-evaluation', label: 'After the evaluation' }
        ]},
        { heading: 'After you know your direction', items: [
          { href: '/guides/neuro-insurance-and-out-of-network/', label: 'Insurance / out of network' }
        ]}
      ]
    },
    trt: {
      title: 'What to clarify before you book in ' + market,
      lead: 'The useful version of a TRT city page is not just which clinic is nearby. It is whether the clinic explains candidacy, labs, risks, and the difference between hormone, peptide, IV, or weight-loss style offers clearly enough to trust the shortlist.',
      cards: [
        ['Candidacy and diagnosis', 'Ask what symptoms, labs, and history are being used before anyone recommends treatment. A strong city page should help you compare clinics on evaluation discipline, not just on convenience.'],
        ['Labs and monitoring', 'Use the city page to compare what is included before treatment starts and what follow-up exists after it starts. Real clinic differences show up in monitoring, not just in marketing claims.'],
        ['TRT vs adjacent services', 'Some clinics bundle TRT, peptides, IV hydration, weight loss, and hair services together. The right question is whether the clinic can explain why one path fits better than another instead of routing every reader into the same sale.'],
        ['When to slow down', 'If pricing is vague, side effects are minimized, or the page sounds universally optimistic, use the guides below before booking. Pressure is not proof that treatment fit is strong.']
      ],
      groups: [
        { heading: 'Start here first', items: [
          { href: '/guides/who-is-a-good-candidate-for-trt/#testosterone-replacement-therapy-overview', label: 'TRT overview' },
          { href: '/guides/who-is-a-good-candidate-for-trt/', label: 'TRT candidacy' },
          { href: '/guides/trt-pricing-and-labs/', label: 'TRT pricing' },
          { href: '/guides/trt-red-flags/', label: 'TRT red flags' }
        ]},
        { heading: 'By treatment type', items: [
          { href: '/guides/iv-hydration-therapy-overview/', label: 'IV hydration overview' },
          { href: '/guides/hair-loss-aesthetic-vs-hormonal/#testosterone-and-hair-loss-explained', label: 'Hair restoration context' },
          { href: '/guides/ultimate-guide-to-peptides/#peptides-vs-trt', label: 'Peptides vs TRT' },
          { href: '/guides/medical-weight-loss-pricing/#medical-weight-loss-programs-overview', label: 'Medical weight loss overview' }
        ]},
        { heading: 'After you know your direction', items: [
          { href: '/guides/trt-red-flags/#trt-side-effects-and-safety', label: 'TRT side effects and safety' },
          { href: '/guides/peptide-program-costs/', label: 'Peptide program costs' },
          { href: '/guides/iv-hydration-therapy-overview/#iv-hydration-red-flags', label: 'IV hydration red flags' }
        ]}
      ]
    },
    uscis_medical: {
      title: 'What to confirm before you schedule in ' + market,
      lead: 'The useful version of a city page is not just where a civil surgeon is located. It is what the office includes, what you need to bring, and how the paperwork handoff actually works.',
      cards: [
        ['Authorization and exam scope', 'Confirm the office is a USCIS-designated civil surgeon and ask what the quoted visit actually covers. Some offices bundle paperwork and basic steps; others price parts separately.'],
        ['Documents and records', 'Ask for the office checklist before you book. Identification, vaccination records, and clinic-specific instructions matter more than generic internet lists when timing is tight.'],
        ['Turnaround and delays', 'Ask when the sealed paperwork or pickup instructions should be ready, what delays are common, and what happens if additional follow-up items are needed after the appointment.'],
        ['After the appointment', 'Before you leave, clarify how the office handles final paperwork, whether anything else is pending, and what instructions apply to your next immigration filing step.']
      ],
      groups: [
        { heading: 'Start here first', items: [
          { href: '/guides/document-checklist/#uscis-medical-exam-overview', label: 'Exam overview' },
          { href: '/guides/document-checklist/', label: 'I-693 requirements' },
          { href: '/guides/i-693-form-instructions/', label: 'Filling in and filing Form I-693' },
          { href: '/guides/document-checklist/', label: 'Document checklist' },
          { href: '/guides/questions-to-ask-a-civil-surgeon/', label: 'Questions to ask' }
        ]},
        { heading: 'By situation', items: [
          { href: '/guides/uscis-vaccination-requirements/', label: 'Vaccination requirements' },
          { href: '/guides/costs-and-timeframes/', label: 'Costs and timeframes' },
          { href: '/guides/costs-and-timeframes/#uscis-medical-exam-cost', label: 'What the exam itself costs' }
        ]},
        // Form I-693 is filed with Form I-485, the green-card application, not
        // with Form N-400. A visitor who lands on a civil surgeon city page
        // while actually on the naturalization path needs a different set of
        // pages, and until this group existed the site had no route to them
        // from any city or state page - only from inside /guides/ itself.
        { heading: 'If your case is naturalization (Form N-400), not a green card', items: [
          { href: '/guides/citizenship-test/#n-400-checklist', label: 'N-400 checklist' },
          { href: '/guides/citizenship-test/', label: 'The citizenship test' },
          { href: '/guides/naturalization-test-exemptions/', label: 'Test exemptions on age or medical grounds' },
          { href: '/guides/naturalization-test-exemptions/#n-648-medical-waiver', label: 'Form N-648, the medical disability exception' },
          { href: '/guides/citizenship-test/#uscis-interview-checklist', label: 'Interview checklist' }
        ]},
        { heading: 'After you know your direction', items: [
          { href: '/guides/uscis-fees-timelines-and-what-to-ask/#after-your-exam-next-steps', label: 'After-exam next steps' },
          { href: '/guides/uscis-fees-timelines-and-what-to-ask/', label: 'Fees and timelines across forms' }
        ]}
      ]
    }
  };
  const entry = config[vk];
  if (!entry) return '';
  const attrMap = {
    pi: ['data-city-case-fit-clarity="true"', 'data-city-fee-clarity="true"', 'data-city-evidence-timing="true"', 'data-city-insurance-caution="true"'],
    dentistry: ['data-city-treatment-scope="true"', 'data-city-pricing-clarity="true"', 'data-city-specialist-fit="true"', 'data-city-second-opinion-check="true"'],
    neuro: ['data-city-pricing-expectations="true"', 'data-city-report-expectations="true"', 'data-city-records-expectations="true"', 'data-city-next-step-expectations="true"'],
    trt: ['data-city-candidacy-clarity="true"', 'data-city-monitoring-clarity="true"', 'data-city-treatment-selection="true"', 'data-city-trust-checks="true"'],
    uscis_medical: ['data-city-authorization-check="true"', 'data-city-document-check="true"', 'data-city-turnaround-check="true"', 'data-city-after-exam-check="true"']
  };
  const attrs = attrMap[vk] || [];
  const cards = entry.cards.map((item, idx) => '<div class="card" data-city-support-card="' + escapeHtml(String(idx + 1)) + '" ' + (attrs[idx] || '') + '><h3>' + escapeHtml(item[0]) + '</h3><p>' + escapeHtml(item[1]) + '</p></div>').join('');
  // The lead and the four cards were ~190 words printed on every city page of a
  // site; they are the guides' checklist, which the groups below link (Search
  // Readiness q1, 7 Nov 2026). The page keeps the links.
  void cards;
  return (
    renderGuideGroupsHtml(entry.groups.slice(0, 1)).replace('data-guide-groups="true"', 'data-guide-groups="true" data-city-decision-links="true" data-decision-routing-block="true"')
  );
}

function inferProviderCategory(verticalKey, subKey, provider) {
  const explicit = String((provider && provider.category) || '').trim();
  if (explicit) return explicit;
  const vk = String(verticalKey || '').toLowerCase();
  const sk = String(subKey || '').toLowerCase();
  if (vk === 'pi') return 'Personal injury law firm';
  if (vk === 'dentistry') return 'Dental provider';
  if (vk === 'neuro' && sk === neuroServices.THERAPY_SUBKEY) {
    const label = neuroServices.therapyFocusLabel(provider && provider.therapy_focus);
    return label.charAt(0).toUpperCase() + label.slice(1) + ' therapy practice';
  }
  if (vk === 'neuro') return sk === 'autism_eval' ? 'Autism provider' : 'ADHD provider';
  if (vk === 'trt') return sk === 'iv_hydration' ? 'IV hydration clinic' : (sk === 'hair_restoration' ? 'Hair restoration provider' : 'Hormone optimization clinic');
  if (vk === 'uscis_medical' || vk === 'uscis') return 'Civil surgeon (I-693 exams)';
  return 'Provider';
}

// What this card says about THIS provider, and nothing that would read the same
// on the card next to it.
//
// Until 3 Nov 2026 this function appended the vertical's generic "how to compare"
// advice to every card, so a city page listing nine clinics printed the same
// sentence nine times: "Ask what is included before treatment starts and what is
// billed separately" ten times on hormonesivhair.com/portland-me/ and
// /baltimore-md/, "Use this when you are comparing ..." seven times on
// neuroevalguides.com/wilmington-de/, /philadelphia-pa/ and /newark-nj/. The
// Monday quality sample reads any 8-word phrase repeated more than three times in
// one body as template filler, and it was right: the advice is identical whichever
// provider you are looking at, so it belongs once per directory section, which is
// where providerDirectoryGuidance() now puts it.
//
// A provider with nothing specific on file renders no attribute list at all. That
// is the honest outcome - 486 of the 537 provider records carry no `attributes` of
// their own - and the card still shows its name, category, market and the official
// verification link.
function defaultProviderAttributes(verticalKey, subKey, provider, city) {
  const attrs = Array.isArray(provider && provider.attributes) ? provider.attributes.map((v) => String(v || '').trim()).filter(Boolean) : [];
  if (provider && provider.offers_peptide_programs === true) attrs.push('May also offer peptide programs');
  return Array.from(new Set(attrs)).slice(0, 4);
}

// The generic guidance that used to sit on every card, printed once per provider
// directory section. Keyed the same way the card copy was, so each section still
// says what it said - the IV sections still talk about protocols and supervision,
// the evaluation sections about report and testing scope.
// Guarded by scripts/validation/provider_card_contract.js, which fails the build if
// a directory section has no guidance list, if a card's attribute list is empty, or
// if any 8-word phrase inside a directory section repeats more than three times on
// one page.
function providerDirectoryGuidance(verticalKey, subKey) {
  const vk = String(verticalKey || '').toLowerCase();
  const sk = String(subKey || '').toLowerCase();
  if (vk === 'pi') {
    return ['Use the city page to compare fit, fees, and case handling',
      'Verify license and disciplinary history before you contact any firm'];
  }
  if (vk === 'dentistry') {
    return ['Compare treatment scope, written plan clarity, and follow-up expectations',
      'Verify dental licensing through the official state resource'];
  }
  if (vk === 'neuro') {
    const out = [];
    if (sk === neuroServices.THERAPY_SUBKEY) {
      out.push('Use this section when you are comparing therapy options');
      out.push('Ask how therapy goals are set and how progress is reviewed');
    } else {
      out.push(sk === 'autism_eval'
        ? 'Use this section when you are comparing autism evaluation options'
        : 'Use this section when you are comparing ADHD / neuro evaluation options');
      out.push('Ask what the report, testing scope, and feedback session actually include');
    }
    return out;
  }
  if (vk === 'trt') {
    // One ask per section, each about what that kind of clinic bills. The same
    // "Ask what is included before treatment starts and what is billed
    // separately" sat under all three sections and read as template filler
    // (Search Readiness q1, 7 Nov 2026, hormonesivhair.com/portland-me/ x4).
    if (sk === 'iv_hydration') return ['Compare IV protocols, pricing, and supervision',
      'Ask what each drip contains and whether the medical screening before it is billed on its own'];
    if (sk === 'hair_restoration') return ['Compare evaluation steps, monitoring, and follow-up clarity',
      'Ask how many sessions a quoted hair restoration price covers and what a touch-up costs'];
    return ['Compare evaluation steps, monitoring, and follow-up clarity',
      'Ask whether the quoted hormone price includes the baseline labs, follow-up labs and medication'];
  }
  if (vk === 'uscis_medical' || vk === 'uscis') {
    return ['Confirm documents, vaccination records, and sealed-form handling before you book',
      'Verify current civil-surgeon status and ask how paperwork is returned'];
  }
  return ['Use the guide layer before you contact any provider'];
}

function normalizeProviderCard(verticalKey, subKey, provider, city, verifyUrl) {
  const locationCity = String((provider && provider.city) || (city && city.city) || '').trim();
  const locationState = String((provider && provider.state) || (city && city.state) || '').trim().toUpperCase();
  return {
    name: String((provider && provider.name) || '').trim(),
    city: locationCity,
    state: locationState,
    category: inferProviderCategory(verticalKey, subKey, provider),
    serviceTag: String(verticalKey || '').toLowerCase() === 'neuro' ? neuroServices.serviceTag(provider) : '',
    attributes: defaultProviderAttributes(verticalKey, subKey, provider, city),
    verifyUrl: normalizeUrl(verifyUrl || '')
  };
}

function renderStructuredProviderCardsSectionHtml(opts) {
  const heading = escapeHtml(String((opts && opts.heading) || 'Examples of providers'));
  const lead = String((opts && opts.lead) || '').trim();
  const cards = Array.isArray(opts && opts.cards) ? opts.cards : [];
  const preview = opts && opts.preview === true;
  const verifyUrl = normalizeUrl((opts && opts.verifyUrl) || '');
  if (!cards.length) return '';
  // The guidance that applies to every card in this section, printed once.
  // One line per section, the section's own ask: the "Compare ..." line above it
  // was the same under every city's list (Search Readiness q1, 7 Nov 2026).
  const guidance = (Array.isArray(opts && opts.guidance) ? opts.guidance.filter(Boolean) : []).slice(-1);
  const guidanceHtml = guidance.length
    ? ('<ul class="provider-directory-guidance" data-provider-directory-guidance="true">' +
        guidance.map((item) => '<li>' + escapeHtml(String(item)) + '</li>').join('') + '</ul>')
    : '';
  // An attribute two or more cards in this section share ("May also offer peptide
  // programs") is said once, as a line naming those providers, instead of on each
  // card: with the card's category and city in front of it, the same 8-word run
  // repeated card after card and section after section (Search Readiness q1,
  // 7 Nov 2026: hormonesivhair.com/portland-me/ "clinic portland me may also
  // offer peptide programs" x4). Each provider's fact is still on the page.
  const attrCount = new Map();
  for (const card of cards) for (const a of new Set(Array.isArray(card.attributes) ? card.attributes : [])) attrCount.set(a, (attrCount.get(a) || 0) + 1);
  const sharedAttrs = [...attrCount].filter(([, n]) => n >= 2).map(([a]) => a);
  // Attributes held by the same set of providers are one line: naming the same
  // three providers under four attributes was the same 8-word run four times
  // (Search Readiness q1 slot test, uscisexam atlanta-ga x7).
  const byNames = new Map();
  for (const a of sharedAttrs) {
    const names = cards.filter((c) => (c.attributes || []).includes(a)).map((c) => escapeHtml(c.name));
    const key = names.join('|');
    if (!byNames.has(key)) byNames.set(key, { names, attrs: [] });
    byNames.get(key).attrs.push(escapeHtml(a));
  }
  const sharedHtml = [...byNames.values()].map(({ names, attrs }) => {
    const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names.join('');
    return '<p class="muted" data-provider-shared-attribute="true">' + attrs.join('; ') + ': ' + list + '.</p>';
  }).join('');
  return (
    '<section class="section provider-directory-section' + (preview ? ' provider-directory-section--preview' : '') + '" data-provider-directory="true"' + (preview ? ' data-home-provider-preview="true"' : '') + String((opts && opts.sectionAttrs) || '') + '>' +
      '<h2>' + heading + '</h2>' +
      (lead ? ('<p class="muted">' + lead + '</p>') : '') +
      guidanceHtml +
      (verifyUrl && !preview ? '<p class="provider-card__verify" data-provider-section-verify="true"><a href="' + escapeHtml(verifyUrl) + '" rel="nofollow">Verify license / registry</a> for any of them in the official state lookup.</p>' : '') +
      sharedHtml +
      '<div class="provider-directory-grid">' +
      cards.map((card) => {
        const list = (Array.isArray(card.attributes) ? card.attributes : []).filter((a) => !sharedAttrs.includes(a)).slice(0, 4);
        const attrs = list.map((item) => '<li>' + escapeHtml(item) + '</li>').join('');
        const meta = [card.category, [card.city, card.state].filter(Boolean).join(', ')].filter(Boolean).join(' — ');
        return (
          '<article class="provider-card" data-provider-card="true">' +
            '<h3 class="provider-card__name">' + escapeHtml(card.name) + '</h3>' +
            neuroServices.serviceTagHtml(card.serviceTag) +
            '<p class="provider-card__meta" data-provider-card-meta="true">' + escapeHtml(meta) + '</p>' +
            // Only when this provider has something of its own to say. An empty
            // list is markup that tells a reader nothing.
            (list.length ? ('<ul class="provider-card__attributes" data-provider-card-attributes="true">' + attrs + '</ul>') : '') +
            // The registry link is the same on every card; preview cards keep it,
            // a full section prints it once under its heading.
            (verifyUrl && preview ? ('<p class="provider-card__verify"><a href="' + escapeHtml(verifyUrl) + '" rel="nofollow">Verify license / registry</a></p>') : '') +
          '</article>'
        );
      }).join('') +
      '</div>' +
    '</section>'
  );
}

function renderHomepageFaqEntryHtml(brandName) {
  const safeBrand = escapeHtml(String(brandName || 'this site'));
  return (
    '<section class="section faq-entry-card" data-home-faq-entry="true">' +
      '<h2>Need quick answers first?</h2>' +
      '<p class="muted">Use the FAQ when you want definitions, costs, timing questions, and fast clarification before you open a state page.</p>' +
      '<p class="actions"><a class="button button-secondary" href="/faq/">Open the FAQ for ' + safeBrand + '</a></p>' +
    '</section>'
  );
}

function buildRequestCityHref(brandName, stateName) {
  const subject = 'Add my city to ' + String(brandName || 'this guide') + ' — ' + String(stateName || '').trim();
  const body = 'Hi — please add this city: ';
  return 'mailto:info@spry.vc?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
}

function renderStateCityGridHtml(stateName, cityLinks) {
  if (!Array.isArray(cityLinks) || !cityLinks.length) return '';
  const cards = (Array.isArray(cityLinks) ? cityLinks : []).map((item) =>
    '<a class="state-city-card" href="' + escapeHtml(String(item.href || '#')) + '"><span class="state-city-card__name">' + escapeHtml(String(item.label || 'City')) + '</span><span class="state-city-card__meta">City page</span></a>'
  ).join('');
  return (
    '<section class="section state-cities-block" id="covered-cities" data-covered-cities="true">' +
      '<h2>Cities we cover in ' + escapeHtml(String(stateName || 'this state')) + '</h2>' +
      '<div class="state-city-grid">' + cards + '</div>' +
    '</section>'
  );
}

function renderRequestCitySectionHtml(brandName, stateName) {
  const href = buildRequestCityHref(brandName, stateName);
  return (
    '<section class="section request-city-block" data-request-city="true">' +
      '<h2>Don’t see your city yet?</h2>' +
      '<p class="muted">Tell us which city you want added and we\'ll add it here.</p>' +
      '<p class="actions"><a class="button button-secondary" href="' + escapeHtml(href) + '">Request your city</a></p>' +
    '</section>'
  );
}

function collectHomepageProviderPreviewCards(verticalKey, pageSet, brandName) {
  const vk = String(verticalKey || '').toLowerCase();
  const cards = collectHomepageProviderCardList(verticalKey, pageSet);
  const leadMap = {
    pi: 'These are neutral, non-ranked examples of firms so the homepage feels concrete before you compare options using the state guides and canonical PI guides.',
    dentistry: 'These are neutral, non-ranked examples of dental providers so the homepage feels concrete before you narrow into a state or city page.',
    neuro: 'These are neutral, non-ranked examples of evaluation and therapy providers so the homepage feels concrete before you narrow into a state or city page.',
    trt: 'These are neutral, non-ranked examples of clinics and providers so the homepage feels concrete before you narrow into a state or city page.',
    uscis_medical: 'These are neutral, non-ranked examples of civil surgeons and immigration medical exam providers so the homepage feels concrete before you narrow into a state or city page.'
  };
  if (!cards.length) return '';
  return renderStructuredProviderCardsSectionHtml({
    heading: 'Examples of providers',
    lead: leadMap[vk] || 'These are neutral, non-ranked examples to ground the page before you narrow into a state or city page.',
    cards,
    preview: true,
    verifyUrl: '',
    guidance: providerDirectoryGuidance(verticalKey, '')
  });
}

// The provider examples the homepage shows: the same data source and the same
// first four the preview has always shown, as card objects.
function collectHomepageProviderCardList(verticalKey, pageSet) {
  const vk = String(verticalKey || '').toLowerCase();
  const cities = loadCities(pageSet, verticalKey).slice(0, 12);
  const cards = [];
  if (vk === 'pi') {
    const stateDir = path.join(DATA_DIR, 'pi_state_firms');
    if (fs.existsSync(stateDir)) {
      const files = fs.readdirSync(stateDir).filter((n) => /\.json$/i.test(n)).sort();
      for (const file of files) {
        const stateData = readJson(path.join(stateDir, file)) || {};
        const firms = Array.isArray(stateData.firms) ? stateData.firms : [];
        for (const firm of firms) {
          if (!firm || !firm.name) continue;
          cards.push(normalizeProviderCard(verticalKey, '', {
            name: firm.name,
            category: 'Personal injury law firm',
            city: firm.city_label || '',
            state: stateData.state_abbr || file.replace(/\.json$/i, '').toUpperCase(),
            attributes: ['State directory example', 'Compare case fit, fees, communication, and verification']
          }, { city: firm.city_label || '', state: stateData.state_abbr || file.replace(/\.json$/i, '').toUpperCase() }, ''));
          if (cards.length >= 4) break;
        }
        if (cards.length >= 4) break;
      }
    }
    if (!cards.length) {
      for (const city of cities) {
        const listingPath = path.join(DATA_DIR, 'listings', city.slug + '.json');
        if (!fs.existsSync(listingPath)) continue;
        const raw = readJson(listingPath);
        const listings = Array.isArray(raw) ? raw : (Array.isArray(raw.listings) ? raw.listings : []);
        for (const item of listings) {
          if (!item || !item.name) continue;
          cards.push(normalizeProviderCard(verticalKey, '', { name: item.name, category: 'Personal injury law firm', city: city.city, state: city.state, attributes: ['State-level firm example', 'Compare case fit, fees, communication, and verification'] }, city, ''));
          if (cards.length >= 4) break;
        }
        if (cards.length >= 4) break;
      }
    }
  } else {
    for (const city of cities) {
      const lists = loadExampleProviderLists(verticalKey, city.slug) || [];
      for (const entry of lists) {
        for (const provider of entry.providers || []) {
          const verifyRow = (loadLicensingLookup(verticalKey) || {})[String(city.state || '').toUpperCase()] || {};
          const verifyUrl = verifyRow.license || verifyRow.url || city.licenseLookupUrl || '';
          cards.push(normalizeProviderCard(verticalKey, entry.subKey || '', provider, city, verifyUrl));
          if (cards.length >= 4) break;
        }
        if (cards.length >= 4) break;
      }
      if (cards.length >= 4) break;
    }
  }
  return cards;
}

function renderExampleProvidersSectionHtml(verticalKey, city, providers, opts) {
  if (!providers || providers.length === 0) return '';
  const marketRaw = String(city.marketLabel || city.slug || 'this market');
  const market = escapeHtml(marketRaw);
  const verifyLookup = loadLicensingLookup(verticalKey) || {};
  const verifyRow = verifyLookup[String(city.state || '').toUpperCase()] || {};
  const verifyUrl = verifyRow.license || verifyRow.url || city.licenseLookupUrl || '';
  const heading = (opts && opts.heading) ? String(opts.heading) : ('Directory Listings (Examples of providers in ' + marketRaw + ')');
  const lead = (opts && opts.lead) ? String(opts.lead) : 'Examples only, not ranked or sponsored.';
  const cards = providers.map((provider) => normalizeProviderCard(verticalKey, opts && opts.subKey || '', provider, city, verifyUrl));
  return renderStructuredProviderCardsSectionHtml({ heading, lead, cards, verifyUrl, sectionAttrs: (opts && opts.sectionAttrs) || '', guidance: providerDirectoryGuidance(verticalKey, (opts && opts.subKey) || '') });
}


function reorderMainSections(html, mode) {
  html = String(html || '');
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (!mainMatch) return html;
  const mainInner = mainMatch[1];
  const blockRe = /<(section|details)\b[\s\S]*?<\/\1>/gi;
  const blocks = mainInner.match(blockRe) || [];
  if (!blocks.length) return html;
  // Only sections are moved, but a page's own script is not a section: the
  // request form's submit script sits after the last one, and rebuilding <main>
  // from blocks alone threw it away (every PI state next-steps page, April to
  // December 2026). Code scripts left between blocks are re-seated after
  // </main>, where they run the same and are not page content
  // (lib/lastmod_ledger.js). Data blocks (ld+json) are left as they were.
  const between = mainInner.replace(blockRe, '');
  const looseScripts = elementRanges(between, (name, a) => name === 'script' && !/^application\//i.test(a.type || ''))
    .map(([start, end]) => between.slice(start, end))
    .join('\n');
  // The request form's own <style> is loose too, and next-steps pages showed
  // the form unstyled without it.
  const formStyles = elementRanges(between, (name) => name === 'style')
    .map(([start, end]) => between.slice(start, end))
    .filter((block) => block.includes('.request-assistance-shell'))
    .join('\n');

  const used = new Set();
  function take(predicate) {
    const idx = blocks.findIndex((b, i) => !used.has(i) && predicate(b));
    if (idx === -1) return '';
    used.add(idx);
    return blocks[idx];
  }
  function takeAll(predicate) {
    const out = [];
    blocks.forEach((b, i) => {
      if (!used.has(i) && predicate(b)) { used.add(i); out.push(b); }
    });
    return out;
  }
  function rest() {
    return blocks.filter((_, i) => !used.has(i));
  }

  let ordered = [];
  if (mode === 'home') {
    ordered = [
      take(b => /<section class="hero"/.test(b) && !/runtime-next-steps-hero sponsored-cta-surface/.test(b)),
      take(b => /data-home-answer="true"/.test(b) || /data-short-answer="true"/.test(b)),
      take(b => /data-sponsored-surface="top-cta"/.test(b) || /data-primary-conversion-cta="true"/.test(b)),
      take(b => /data-home-about-block="true"/.test(b)),
      take(b => /data-home-provider-preview="true"/.test(b)),
      take(b => /data-home-faq-entry="true"/.test(b)),
      take(b => /data-home-state-grid-shell="true"/.test(b)),
      take(b => /data-sponsored-surface="mid-cta"/.test(b) || /data-inline-conversion-cta="true"/.test(b)),
      take(b => /data-sponsored-surface="bottom-cta"/.test(b) || /data-connection-bubble="true"/.test(b)),
      ...takeAll(b => /tertiary-support/.test(b) || /fanout-query-cluster/.test(b)),
      ...rest()
    ].filter(Boolean);
  } else if (mode === 'state') {
    ordered = [
      take(b => /<section class="hero"/.test(b) && !/runtime-next-steps-hero sponsored-cta-surface/.test(b)),
      take(b => /data-short-answer="true"/.test(b) || /data-citation-summary-type="state-home"/.test(b)),
      take(b => /data-sponsored-surface="top-cta"/.test(b) || /data-primary-conversion-cta="true"/.test(b)),
      take(b => /data-covered-cities="true"/.test(b)),
      take(b => /data-state-authority-block="true"/.test(b)),
      take(b => /data-pi-best-lawyer-answer="true"/.test(b)),
      take(b => /data-pi-how-to-choose="true"/.test(b)),
      ...takeAll(b => /data-guides-micro="true"/.test(b) || /data-start-here="true"/.test(b)),
      take(b => /state-guides-support/.test(b)),
      take(b => /data-disciplinary-lookup="true"/.test(b)),
      ...takeAll(b => /tertiary-support/.test(b) || /fanout-query-cluster/.test(b)),
      take(b => /data-sponsored-surface="mid-cta"/.test(b) || /data-inline-conversion-cta="true"/.test(b)),
      take(b => /data-pi-state-directory="true"/.test(b)),
      ...takeAll(b => /data-pi-state-faq="true"/.test(b)),
      take(b => /data-sponsored-surface="bottom-cta"/.test(b) || /data-connection-bubble="true"/.test(b)),
      ...rest()
    ].filter(Boolean);
  } else if (mode === 'city') {
    ordered = [
      take(b => /<section class="hero"/.test(b) && !/runtime-next-steps-hero sponsored-cta-surface/.test(b)),
      take(b => /data-short-answer="true"/.test(b) || /data-citation-summary-type="city-home"/.test(b)),
      take(b => /data-city-local-checklist="true"/.test(b)),
      take(b => /data-sponsored-surface="top-cta"/.test(b) || /data-primary-conversion-cta="true"/.test(b)),
      // Verified local price tables answer the buyer's concrete cost question.
      // Keep them before the generic educational framework so they are easy
      // to find and extract, without displacing a contracted sponsor CTA.
      take(b => /data-city-cost-comparison="true"/.test(b)),
      // People arriving with local provider intent should see the actual
      // non-ranked directory alongside the local cost facts, before the
      // generic educational framework. Keep sponsored calls-to-action
      // separate and first, and retain all verification disclaimers in cards.
      ...takeAll(b => /data-provider-directory="true"/.test(b) || /data-pi-home-directory="true"/.test(b) || /data-example-providers="true"/.test(b)),
      take(b => /How people typically evaluate/.test(b) || /data-eval-framework="true"/.test(b)),
      take(b => /data-localized-conclusion="true"/.test(b)),
      take(b => /data-city-decision-support="true"/.test(b)),
      take(b => /data-llm-bait="question"/.test(b)),
      // Senior pages print no question block, so the town's own facts go here:
      // they keep the two buttons apart and sit higher on a phone.
      ...takeAll(b => /^<section[^>]*data-senior-(city-intro|intake-zone|directory|local|nearby)=/.test(b)),
      take(b => /data-sponsored-surface="mid-cta"/.test(b) || /data-inline-conversion-cta="true"/.test(b)),
      take(b => /data-guide-groups="true"/.test(b)),
      ...takeAll(b => /Verify a provider/.test(b) || /guides-compact/.test(b) || /data-start-here="true"/.test(b) || /data-faq="true"/.test(b)),
      take(b => /data-sponsored-surface="bottom-cta"/.test(b) || /data-connection-bubble="true"/.test(b)),
      ...takeAll(b => /fanout-query-cluster/.test(b) || /tertiary-support/.test(b)),
      ...rest()
    ].filter(Boolean);
  } else if (mode === 'guides-hub') {
    ordered = [
      take(b => /<section class="hero"/.test(b)),
      take(b => /data-short-answer="true"/.test(b) || /data-citation-summary-type="guides-hub"/.test(b)),
      take(b => /data-primary-conversion-cta="true"/.test(b)),
      take(b => /data-inline-conversion-cta="true"/.test(b)),
      ...rest()
    ].filter(Boolean);
  } else {
    return html;
  }

  const newMain = mainMatch[0].replace(mainInner, '\n' + ordered.join('\n\n') + '\n');
  const out = html.replace(mainMatch[0], newMain);
  const loose = [formStyles, looseScripts].filter(Boolean).join('\n');
  return loose ? out.replace(/<\/main>/i, () => '</main>\n' + loose) : out;
}

// The shared footer carries the disclosures. Look for the footer itself: looking for one of its
// sentences printed it twice on the senior site, whose footer has no advertising line.
const hasSharedFooter = (html) => html.includes('data-global-footer="true"');

function renderPage(baseTemplate, footerHtml, connectionBubbleTemplate, primaryConversionTemplate, inlineConversionTemplate, page, city, siteUrl, brandName, pageSet, sponsorsByStack, sponsor, listings, ads, verticalKey) {
  const route = applyCityTokens(page.route || "", city).replace(/^\/+|\/+$/g, "");
  const title = applyCityTokens(page.title, city).split("%%MARKET_LABEL%%").join(city.marketLabel);
  const description = applyCityTokens(page.description, city).split("%%MARKET_LABEL%%").join(city.marketLabel);
  // <title> and <meta name="description"> may carry their own search-facing copy (meta_title /
  // meta_description) so the visible heading can stay short. Length and uniqueness are enforced by
  // scripts/validation/meta_length_uniqueness_contract.js (Bing rules 114/118, 25 Sep 2026).
  const headTitle = brandedTitle(page.meta_title ? applyCityTokens(page.meta_title, city).split("%%BRAND_NAME%%").join(brandName) : title, siteUrl, brandName);
  const headDescription = fitLength(page.meta_description ? applyCityTokens(page.meta_description, city).split("%%BRAND_NAME%%").join(brandName) : description, DESC_MAX);
  const globalPagesDir = loadGlobalPagesDir(pageSet);

  let mainHtml = applyCityTokens(page.main_html, city);

  if (senior.isSeniorLiving(verticalKey)) {
    mainHtml = mainHtml
      .split('%%SENIOR_H1%%').join(senior.h1For(city))
      .split('%%SENIOR_CITY_INTRO%%').join(senior.cityIntroHtml(city))
      .split('%%SENIOR_INTAKE%%').join(senior.intakeSlotForCity(city))
      .split('%%SENIOR_DIRECTORY%%').join(senior.directoryHtml(city))
      .split('%%SENIOR_LOCAL%%').join(senior.cityLocalHtml(city));
  }

  if (isStarterTrainingPack(pageSet)) {
    mainHtml = mainHtml.split("%%TRAINING_SPONSOR_SPOTLIGHT%%").join(renderTrainingSponsorSpotlight(city));
  } else {
    mainHtml = mainHtml.split("%%TRAINING_SPONSOR_SPOTLIGHT%%").join("");
  }

  // Sponsor tokens (used by PI next-steps page; safe on all pages)
  const __sponsor = (sponsor || {});
  const __sponsorLive = (sponsorship.shouldRenderNextSteps(pageSet) && sponsorship.isSponsorLive(__sponsor));
  const __sponsorName = __sponsor.firm_name || __sponsor.name || '';
  mainHtml = mainHtml
    .split("%%SPONSOR_FIRM_NAME%%").join(__sponsorLive ? escapeHtml(String(__sponsorName)) : "")
    .split("%%SPONSOR_OFFICIAL_SITE_URL%%").join(__sponsorLive ? escapeHtml(String(normalizeUrl(__sponsor.official_site_url))) : "")
    .split("%%SPONSOR_INTAKE_URL%%").join(__sponsorLive ? escapeHtml(String(normalizeUrl(__sponsor.intake_url))) : "");

  // Inject canonical evaluation framework (AI-safe) on city hub pages
  if (route === '' && mainHtml.includes("%%EVAL_FRAMEWORK%%")) {
    const __local = cityLocalFacts.forCity(verticalKey, city);
    mainHtml = mainHtml.split("%%EVAL_FRAMEWORK%%").join(
      (__local ? __local.html : '') +
      renderLLMBaitQuestionHtml(verticalKey, city) +
      renderEvalFrameworkHtml(verticalKey, city) +
      renderLocalizedConclusionHtml(verticalKey, city) +
      renderCityDecisionSupportHtml(verticalKey, city) +
      renderOptionalCityContentHtml(loadOptionalCityContent(verticalKey, city.slug))
    );
  }


  // HARD GUARANTEE: city hubs must contain the LLM bait question marker for golden contracts.
  // If the token-based injection above didn't run (or a page set omitted the token), insert deterministically.
  if (route === '' && !mainHtml.includes('data-llm-bait="question"')) {
    const llm = renderLLMBaitQuestionHtml(verticalKey, city);
    // Prefer insertion immediately before eval framework marker if present.
    if (mainHtml.includes('data-eval-framework="true"')) {
      mainHtml = mainHtml.replace('<section class="section" data-eval-framework="true">', llm + '<section class="section" data-eval-framework="true">');
    } else if (mainHtml.includes('data-sponsored-placement="top"')) {
      // Insert after the first top ad placement section (sponsor-stack)
      mainHtml = mainHtml.replace(/(<section[^>]*class="sponsor-stack"[^>]*data-sponsored-placement="top"[^>]*>[\s\S]*?<\/section>)/, `$1\n${llm}`);
    } else {
      // Fallback: prepend near top
      mainHtml = llm + mainHtml;
    }
  }



  // Inject FAQ cards from pack source-of-truth (feature-detect by token, not route)
  if (mainHtml.includes("%%FAQ_ITEMS_CITY%%")) {
    mainHtml = mainHtml.split("%%FAQ_ITEMS_CITY%%").join(renderFaqCardsHtml(getCityFaqItems(pageSet, city)));
  }

  // Inject CITY guide block (global guides rendered on city pages)
  if (mainHtml.includes("%%CITY_GUIDE_BLOCK%%")) {
    const guides = Array.isArray(pageSet.guides) ? pageSet.guides : [];
    mainHtml = mainHtml
      .split("%%CITY_GUIDE_BLOCK%%")
      .join(renderCityGuideCardsHtml(guides, city));
    mainHtml = mainHtml.replace(/<section class="section guides-compact"[\s\S]*?<\/section>\s*/g, '');
  }

  const __features = (pageSet && pageSet.__cityFeatures) ? pageSet.__cityFeatures : getCityFeatures(pageSet, verticalKey);

  // Enforce city page contracts
  if (!__features.stateLookup) {
    mainHtml = stripStateLookupBlocks(mainHtml);
  }
  if (!__features.directory) {
    mainHtml = stripDirectoryBlocks(mainHtml);
  }

  // Legacy PI safety (in case a PI template accidentally ships state lookup markup)
  if (isPersonalInjury(verticalKey)) {
    mainHtml = stripPiOnlyDisallowedBlocks(mainHtml);
  }

  // The "Start here: Costs • Timeline • Questions to ask • Red flags" strip
  // repeats the guide links the page's "Which guide should you read next?" block
  // already carries, on every city page (Search Readiness q1, 7 Nov 2026).
  if (route === '') mainHtml = mainHtml.replace(/<section class="section micro-guides" data-start-here="true">[\s\S]*?<\/section>\s*/g, '');

  // City disclosure: footer carries the disclosure universally.
  // Do not duplicate disclosure in main content (it is redundant and breaks flow).
  mainHtml = stripCityDisclosureBlocks(mainHtml);

  if (route === '') {
    mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
      pageType: 'city-primary',
      src: '/' + city.slug + '/',
      marketLabel: city.marketLabel || '',
      intentType: 'direct_match',
      buttonSource: 'primary_cta'
    });
    mainHtml = injectInlineConversionCta(mainHtml, inlineConversionTemplate, verticalKey, {
      pageType: 'city-inline',
      src: '/' + city.slug + '/',
      marketLabel: city.marketLabel || '',
      intentType: 'decision_hub',
      buttonSource: 'next_steps_cta'
    });
  }


  // Non-PI: optional example provider lists (only when city files exist)
  // Goal: give users concrete options without rankings/endorsements. This is NOT a directory.
  if (!isPersonalInjury(verticalKey) && route === '' && city && city.slug) {
    const lists = loadExampleProviderLists(verticalKey, city.slug);
    if (lists && lists.length) {
      const insertToken = '%%EXAMPLE_PROVIDERS%%';
      // Robust anchor: match the city FAQ <details> regardless of extra attributes (e.g., open)
      const faqAnchorRe = /<details\s+class=\"accordion\"\s+id=\"city-faq\"[^>]*>/i;

      function getSubHeadingAndLead(vk, subKey) {
        const marketRaw = String(city.marketLabel || city.slug || 'this market');
        const market = escapeHtml(marketRaw);
        const v = String(vk || '').toLowerCase();
        const s = String(subKey || '').toLowerCase();

        // Default fallback
        let heading = 'Examples of nearby providers in ' + market;
        let lead = (v === 'pi' ? 'No single lawyer is right for every case.' : 'There is no universal “best.”') + ' Use the checklist above, verify licensing through official state sources, then compare nearby options. This list is provided as non-exhaustive examples only and is not a recommendation, ranking, or endorsement.';

        if (v === 'dentistry') {
          heading = 'Directory Listings (Examples of providers in ' + market + ')';
          lead = 'Below are non-exhaustive examples of nearby dental providers. This list is provided for educational context only and is not a recommendation, ranking, or endorsement.';
        }

        if (v === 'trt') {
          if (s === 'trt') heading = 'Examples of TRT / men\'s health clinics in ' + market;
          else if (s === 'iv_hydration') heading = 'Examples of IV hydration / IV therapy clinics in ' + market;
          else if (s === 'hair_restoration') heading = 'Examples of hair restoration (including PRP / non-surgical) providers in ' + market;
          lead = 'Examples only, not ranked or endorsed: confirm services, supervision and pricing with the clinic.';
        }

        if (v === 'neuro' && s === neuroServices.THERAPY_SUBKEY) {
          const copy = neuroServices.therapySectionCopy(market);
          return { heading: copy.heading, lead: copy.lead };
        }

        if (v === 'neuro') {
          if (s === 'adhd_eval') heading = 'Examples of ADHD evaluation providers in ' + market;
          else if (s === 'autism_eval') heading = 'Examples of autism evaluation providers in ' + market;
          lead = 'Examples only, not ranked or endorsed: confirm age range, wait and insurance with the provider.';
        }

        if (v === 'uscis_medical' || v === 'uscis') {
          heading = 'Examples of USCIS civil surgeon / immigration medical exam providers in ' + market;
          lead = 'Examples only, not ranked or endorsed: confirm the civil-surgeon designation in the USCIS locator.';
        }

        return { heading, lead };
      }

      // Render in the deterministic order returned by loadExampleProviderLists.
      // A lead sentence already printed above an earlier list is not printed
      // again: the "not a recommendation, ranking, or endorsement" line under
      // each of three or four lists was the same 8 words four times on one page
      // (Search Readiness q1, 5 Nov 2026: neuro wilmington-de, philadelphia-pa).
      const leadSeen = new Set();
      const blocks = lists.map((entry) => {
        const hl0 = getSubHeadingAndLead(verticalKey, entry.subKey);
        const leadParts = String(hl0.lead || '').split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => {
          const k = x.trim().toLowerCase().replace(/\s+/g, ' ');
          if (!k || leadSeen.has(k)) return false;
          leadSeen.add(k); return true;
        });
        const hl = { heading: hl0.heading, lead: leadParts.join(' ') };
        // The therapy list keeps its sub key (category and attributes name the
        // therapy) and its anchor, which the hero's therapy link targets.
        if (String(verticalKey || '').toLowerCase() === 'neuro' && entry.subKey === neuroServices.THERAPY_SUBKEY) {
          return renderExampleProvidersSectionHtml(verticalKey, city, entry.providers, { heading: hl.heading, lead: hl.lead, subKey: entry.subKey, sectionAttrs: ' id="' + neuroServices.THERAPY_SECTION_ID + '" data-neuro-therapy-practices="true"' });
        }
        // Preserve the list's service subkey all the way to each card. Without
        // it, IV hydration and hair-restoration providers were mislabeled as
        // hormone clinics, and autism practices as generic ADHD providers.
        return renderExampleProvidersSectionHtml(verticalKey, city, entry.providers, { heading: hl.heading, lead: hl.lead, subKey: entry.subKey });
      }).join('\n');

      if (mainHtml.includes(insertToken)) {
        mainHtml = mainHtml.split(insertToken).join(blocks);
      } else if (faqAnchorRe.test(mainHtml)) {
        mainHtml = mainHtml.replace(faqAnchorRe, (m0) => blocks + '\n' + m0);
      } else {
        // Safe fallback: append, but this should be rare because city templates should include %%EXAMPLE_PROVIDERS%%
        mainHtml += '\n' + blocks;
      }
    }
  }

  // Ensure non-PI templates never leak the example providers placeholder
  if (!isPersonalInjury(verticalKey) && route === "") {
    mainHtml = mainHtml.split("%%EXAMPLE_PROVIDERS%%").join("");
  }

  if (route === '' && !mainHtml.includes('data-citation-summary="true"')) {
    const officialResources = getNonPiResourcesForState(verticalKey, city.state, pageSet);
    const officialPrimary = officialResources && officialResources.length ? officialResources[0] : null;
    const citationSummaryHtml = renderCitationSummaryZoneHtml({
      kind: 'city-home',
      title,
      description,
      marketLabel: city.marketLabel,
      verticalLabel: verticalLabelFor(verticalKey),
      officialResourceName: officialPrimary && officialPrimary.name ? officialPrimary.name : 'official state verification source',
      officialResourceUrl: officialPrimary && officialPrimary.url ? normalizeUrl(officialPrimary.url) : '',
      localAnswer: cityLocalAnswer(verticalKey, city),
      keyPoints: cityKeyPoints(verticalKey, city),
      hrefs: {
        guides: '/guides/',
        faq: '/faq/',
        methodology: '/methodology/',
        requestAssistance: '/request-assistance/'
      }
    });
    if (mainHtml.includes('<section class="hero"')) {
      // A function, not a '$1' string: the answer carries dollar figures, and
      // "$145.88" in a replacement string is group 1 followed by "45.88".
      mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, (m0) => m0 + '\n' + citationSummaryHtml);
    } else {
      mainHtml = citationSummaryHtml + '\n' + mainHtml;
    }
  }
  // PI: add city → state backlink (tiny LLM boost + navigation sanity)
  if (isPersonalInjury(verticalKey) && city && city.state) {
    const ab = String(city.state).toUpperCase();
    const sn = String(city.stateName || ab);
    mainHtml += '\n<section class="section" data-pi-state-backlink="true"><p class="muted" style="font-size:0.9em;margin:0">Back to <a href="/' + stateRoute(ab) + '/">' + escapeHtml(sn) + '</a></p></section>';
  }

  // --- CITY HUB LLM BAIT + SOURCE MICRO-BLOCK (all verticals) ---
  // Goal: make key official resources + internal policy links explicitly citable on city hubs,
  // without changing the locked city flow ordering.
  // Placement: immediately after the AI visibility block (or after %%EVAL_FRAMEWORK%% if missing).

// City-page inline policy/AI blocks are forbidden by Playbook v7.
// Enforce by stripping any legacy inline blocks that may exist in page-set HTML.
// - AI visibility block (data-ai-visibility)
// - Inline policy/resource micro blocks (data-llm-bait="sources", data-last-updated)
function stripForbiddenInlineBlocks(html) {
  if (!html) return html;
  // remove entire AI visibility sections
  html = html.replace(/<section class="section"[^>]*data-ai-visibility="true"[\s\S]*?<\/section>\s*/gi, "");
  // remove inline resources/policy micro blocks
  html = html.replace(/<section class="section"[^>]*data-llm-bait="sources"[\s\S]*?<\/section>\s*/gi, "");
  // remove any stray last-updated micro lines
  html = html.replace(/<p[^>]*data-last-updated="true"[\s\S]*?<\/p>\s*/gi, "");

  // Normalize golden markers on the *final* city hub HTML (templates may omit these attrs).
  // FAQ marker
  html = html.replace(/(<details[^>]*id="city-faq"[^>]*)(>)/, (m, a, b) => {
    if (/data-faq=/i.test(a)) return m;
    return `${a} data-faq="true"${b}`;
  });

  // State lookup marker (accept legacy data-state-lookup-cta too, but ensure one stable marker)
  html = html.replace(/(<details[^>]*id="state-lookup"[^>]*)(>)/, (m, a, b) => {
    if (/data-state-lookup=/i.test(a) || /data-state-lookup-cta=/i.test(a)) return m;
    return `${a} data-state-lookup="true"${b}`;
  });

  // Guides marker (attach to the Guides section wrapper)
  html = html.replace(/(<section[^>]*)(>\s*<h2>Guides<\/h2>)/, (m, a, b) => {
    if (/data-guides=/i.test(a)) return m;
    return `${a} data-guides="true"${b}`;
  });

  return html;
}

    mainHtml = stripForbiddenInlineBlocks(mainHtml);

  const cityFanoutCluster = fanout.buildFanoutCluster({
    verticalKey,
    pageKind: "city",
    route: route ? `/${city.slug}/${route}/` : `/${city.slug}/`,
    title,
    marketLabel: city.marketLabel
  }, pageSet);
  const cityFanoutHtml = fanout.renderFanoutClusterHtml(cityFanoutCluster);
  if (route !== 'next-steps' && cityFanoutHtml && !mainHtml.includes('data-fanout-query-cluster="true"')) {
    mainHtml += "\n" + cityFanoutHtml;
  }

// Next-steps zone injection (global buyout OR sponsor-driven)
  // - Global: pack-controlled via sponsorship.globalNextStepsEnabled
  // - Sponsor-driven: pack sponsorship.nextStepsEnabled + sponsor live
  if (route === 'next-steps') {
    mainHtml = renderDedicatedNextStepsHubHtml({
      marketLabel: city.marketLabel || city.slug,
      pageTitle: title,
      compareHref: buildTrackedHref('/guides/', { intent: 'decision_hub', button: 'next_steps_page_compare', vertical: verticalKey, page_kind: 'next_steps', page_slug: city.slug + '-next-steps', market: city.slug }),
      toolsHref: buildTrackedHref('/faq/', { intent: 'self_serve', button: 'next_steps_page_tools', vertical: verticalKey, page_kind: 'next_steps', page_slug: city.slug + '-next-steps', market: city.slug }),
      requestAssistanceHtml: extractRequestAssistanceHtml(pageSet, verticalKey),
      localHtml: renderNextStepsLocalHtml(verticalKey, city),
      localLead: nextStepsLocalLead(verticalKey, city),
      localNames: firstListedNames(verticalKey, city),
      localDefinition: cityLocalAnswer(verticalKey, city),
      seniorLiving: senior.isSeniorLiving(verticalKey)
    });
    // senior-living: the request form embedded here is the intake slot. The
    // city tokens were filled before this injection, so /<city>/next-steps/
    // shipped the literal %%SENIOR_INTAKE%% and no form (live until 25 Oct 2026).
    if (senior.isSeniorLiving(verticalKey)) mainHtml = mainHtml.split('%%SENIOR_INTAKE%%').join(senior.intakeSlotForCity(city));
    if (cityFanoutHtml && !mainHtml.includes('data-fanout-query-cluster="true"')) {
      mainHtml += "\n" + cityFanoutHtml;
    }
  }

  mainHtml = applyExplicitSponsorSurfaceOverrides(mainHtml, { pageKind: (route === '' ? 'city' : ''), route, verticalKey, citySlug: city.slug, stateAbbr: city.state });
  mainHtml = injectAdPlacements(mainHtml, ads, { city: city, verticalKey: verticalKey, cityFeatures: (pageSet && pageSet.__cityFeatures) ? pageSet.__cityFeatures : null });
  mainHtml = injectSponsors(mainHtml, sponsorsByStack);
  mainHtml = injectListings(mainHtml, listings, city, sponsor || {}, pageSet);

  // City hub invariants (golden contracts): ensure required blocks/markers exist in final HTML.
  // IMPORTANT: run AFTER ad/listings injection so we can de-dupe final sponsor stacks.
  if (typeof route === "string" && route === "" && typeof ensureCityHubRequiredBlocks === "function") {
    mainHtml = ensureCityHubRequiredBlocks(mainHtml, verticalKey, city);
  }

  const inline = renderInlineScripts(page.inline_scripts || [], city);

  const connectionBubbleHtml = shouldRenderConnectionBubble({ pageKind: 'city', route })
    ? renderConnectionBubbleHtml(connectionBubbleTemplate, verticalKey, { src: '/' + city.slug + '/' })
    : '';

  const mapped = replaceAll(baseTemplate, {
    "%%TITLE%%": headTitle,
    "%%DESCRIPTION%%": headDescription,
    "%%DATA_CITY%%": city.slug,
    "%%SLUG%%": city.slug,
    "%%MARKET_LABEL%%": city.marketLabel,
    "%%MARKET_NAV%%": marketNavHtml(city, pageSet),
    "%%MAIN_HTML%%": mainHtml,
    "%%INLINE_SCRIPTS%%": inline,
    "%%CANONICAL%%": buildCanonical(siteUrl, city, route),
    "%%HEAD_META%%": renderHeadMeta({ pageType: route === "" ? "city-home" : "city-detail", title: headTitle, description: headDescription, canonical: buildCanonical(siteUrl, city, route), brandName, section: route === "" ? "City home" : "City detail", keywords: [city.city, city.state, verticalKey] }),
    "%%HEAD_JSON_LD%%": renderHeadJsonLd(siteUrl, brandName, city, route, headTitle, headDescription, pageSet, verticalKey, listings),
    "%%FOOTER%%": footerHtml,
    "%%CONNECTION_BUBBLE%%": connectionBubbleHtml,
    "%%BRAND_NAME%%": escapeHtml(brandName)
    ,"%%OPTIONAL_TOP_NAV%%": (isPersonalInjury(verticalKey) ? '<a href="/personal-injury/">Personal Injury</a>' : '')
  });
  // Last-mile safety: ensure footer disclosure exists on every page.
  // Some regressions have produced city pages without the shared footer injection.
  let out = mapped;
  if (isStarterTrainingPack(pageSet) && !out.includes('data-training-page="true"')) {
    out = out.replace(/<main[^>]*>/i, function(m){ return m + renderTrainingBannerHtml('Sandbox only. Not a production page.'); });
  }
  out = reorderMainSections(out, route === '' ? 'city' : '');
  if (route === '' && String(verticalKey || '').toLowerCase() === 'neuro' && out.includes('data-neuro-therapy-practices="true"')) {
    out = neuroServices.addTherapyJumpToHero(out, String(city.marketLabel || city.city || city.slug || 'this area'));
  }
  if (!hasSharedFooter(out)) {
    // Inject footerHtml immediately before </body> if missing.
    out = out.replace(/<\/body>/i, "\n" + footerHtml + "\n</body>");
  }
  return out;
}

const LEGACY_GUIDE_ENHANCEMENTS = {
  '/guides/trt-red-flags/': { heading: 'TRT red flags', best: 'Use this guide when a clinic sounds fast, easy, or too certain.', key: 'Weak TRT clinics often skip a full workup, rush you into a subscription, or treat side effects like an afterthought.', mistake: 'Mistaking confidence or heavy marketing for careful clinical judgment.', good: 'A good clinic should explain who is not a fit, what they need to rule out first, and how they handle follow-up.', ask: 'Ask what would make them delay treatment, what monitoring schedule they use, and how they handle fertility concerns.' },
  '/guides/trt-pricing-and-labs/': { heading: 'TRT pricing and labs', best: 'Use this guide when cost is the real question behind the TRT decision.', key: 'The total price is not just the medication. The workup, repeat labs, dose changes, and follow-up also matter.', mistake: 'Comparing monthly sticker prices without comparing what the clinic actually monitors.', good: 'A good clinic should break startup costs, refill costs, lab timing, and urgent check-in costs into simple pieces.', ask: 'Ask what is included up front, which labs repeat on schedule, and what services cost extra later.' },
  '/guides/who-is-a-good-candidate-for-trt/': { heading: 'TRT candidacy', best: 'Use this guide when you are trying to decide whether TRT is even the right question.', key: 'Good candidacy depends on symptoms, lab context, risk factors, and whether simpler explanations have been checked first.', mistake: 'Assuming one low lab result automatically means long-term TRT is the answer.', good: 'A good clinic should explain why you are a fit or not a fit in plain language.', ask: 'Ask what else they ruled out, what repeat testing they require, and how fertility goals change the decision.' },
  '/guides/trt-telehealth-vs-local-clinic/': { heading: 'TRT telehealth vs local care', best: 'Use this guide when you think TRT may fit but you are not sure where the care should happen.', key: 'Telehealth often improves convenience while local care may improve in-person support. The right fit depends on your follow-up needs.', mistake: 'Choosing on convenience alone without asking how problems are handled when something feels off.', good: 'A good provider should make the care process, lab process, and escalation process clear either way.', ask: 'Ask how labs are coordinated, how urgent questions are handled, and whether you can switch formats later.' },
  '/guides/trt-injections-vs-gels/': { heading: 'TRT format choices', best: 'Use this guide when the delivery format is the main decision.', key: 'The right format depends on routine, tolerance, consistency, and how easy it is for you to stay on plan.', mistake: 'Picking the format that sounds easiest without asking how it works in real life.', good: 'A good clinic should explain the tradeoffs of both formats instead of pretending one is always best.', ask: 'Ask how each option affects routine, dose changes, follow-up, and what happens if the first format is not a good fit.' },
  '/guides/how-to-find-a-peptide-provider/': { heading: 'Finding a peptide provider', best: 'Use this guide when peptide interest is real but trust is the bigger issue.', key: 'The safest first move is finding a provider who explains what is being prescribed, why, what is uncertain, and how follow-up works.', mistake: 'Confusing high-energy marketing with medical oversight.', good: 'A good provider should be direct about uncertainty, sourcing, supervision, and what they will not promise.', ask: 'Ask what source they use, what review they perform first, how progress is judged, and what makes them say no.' },
  '/guides/peptide-program-costs/': { heading: 'Peptide costs', best: 'Use this guide when budget and value are the real decision drivers.', key: 'Peptide program pricing usually includes more than the compound itself. Evaluation, follow-up, supplies, and protocol changes can matter just as much.', mistake: 'Comparing monthly prices without comparing what support or supervision comes with them.', good: 'A good provider should break costs into simple parts and say which items repeat.', ask: 'Ask which costs are one-time, which repeat monthly, and what services are included versus extra.' },
  '/guides/how-to-choose-a-personal-injury-lawyer/': { heading: 'Choosing a personal injury lawyer', best: 'Use this guide when you need to sort good case handling from good marketing.', key: 'A strong firm explains process, communication, fee structure, and who will actually work on your case.', mistake: 'Choosing on slogans or billboard familiarity alone.', good: 'A good firm should explain what happens first, what records matter, and how updates are handled.', ask: 'Ask who will be your day-to-day contact, how fees work, and what factors can slow a case down.' },
  '/guides/personal-injury-fees-explained/': { heading: 'Personal injury fees', best: 'Use this guide when the main question is how the law firm gets paid.', key: 'Fees are only part of the money picture. Case costs, expenses, and timing matter too.', mistake: 'Hearing no fee unless we win and assuming every financial detail works the same way.', good: 'A good firm should explain fee percentages, costs, and how money is distributed in plain language.', ask: 'Ask which case costs are advanced, how they are repaid, and what happens if the case does not recover money.' },
  '/guides/personal-injury-lawyer-red-flags/': { heading: 'Personal injury red flags', best: 'Use this guide when the firm sounds polished but you are not sure it sounds careful.', key: 'Red flags often show up as pressure, vagueness, poor communication, or promises no honest lawyer should make.', mistake: 'Mistaking confidence for reliability.', good: 'A good firm should be direct about uncertainty, timelines, and what they still need to review.', ask: 'Ask what they know now, what they do not know yet, and what would change their view of the case.' },
  '/guides/questions-to-ask-a-personal-injury-lawyer/': { heading: 'Questions for a personal injury lawyer', best: 'Use this guide when you are preparing for a consultation and do not want to waste it.', key: 'Good questions help you understand staffing, communication, fees, timing, and whether the firm can explain your next steps clearly.', mistake: 'Leaving the consultation without asking who will handle the file day to day.', good: 'A good firm should answer directly, not dodge or oversell.', ask: 'Ask who handles the case, how updates work, what records matter most, and what happens right after you sign.' },
  '/guides/what-to-do-after-an-accident/': { heading: 'After an accident', best: 'Use this guide when the question is what to do first, not which lawyer to hire.', key: 'The first steps should protect safety, records, and timing before big legal conclusions are made.', mistake: 'Waiting too long to gather basic information or assuming memory alone will be enough later.', good: 'A good firm should explain what records and timeline details matter most at the start.', ask: 'Ask which photos, reports, bills, and contact details are worth saving right away.' },
  '/guides/truck-accident-lawyer-guide/': { heading: 'Truck accident claims', best: 'Use this guide when the crash involved a commercial vehicle and the process may be more complex.', key: 'Truck cases can involve more records, more parties, and faster evidence issues than a basic car crash case.', mistake: 'Treating a truck case exactly like a routine two-car claim.', good: 'A good firm should explain what extra records may matter and what should be preserved early.', ask: 'Ask what evidence may disappear fast, who the likely parties are, and how the case timeline can change.' },
  '/guides/slip-and-fall-lawyer-guide/': { heading: 'Slip and fall cases', best: 'Use this guide when the issue is proving what the property owner knew or should have addressed.', key: 'These cases often turn on conditions, notice, records, and fast documentation.', mistake: 'Assuming the fact of a fall alone explains who is legally responsible.', good: 'A good firm should explain what facts still need proof and what records may matter most.', ask: 'Ask what photos, reports, witnesses, and timeline details are most useful.' },
  '/guides/wrongful-death-lawyer-guide/': { heading: 'Wrongful death guidance', best: 'Use this guide when the issue is serious, time-sensitive, and emotionally heavy.', key: 'These cases often require clarity about timing, records, family roles, and expectations before legal strategy is discussed.', mistake: 'Expecting early certainty in a case that still needs fact gathering and family coordination.', good: 'A good firm should explain process with care and without promises.', ask: 'Ask what records are needed first, who may speak for the estate or family, and what early steps matter most.' },
  '/guides/dental-implants/': { heading: 'Dental implants', best: 'Use this guide when you want to know whether implants match the problem you are trying to solve.', key: 'A useful consult explains fit, healing, timing, and what could change the plan after imaging.', mistake: 'Comparing implant prices without comparing which steps are actually included.', good: 'A good provider should make the treatment sequence clear from the start.', ask: 'Ask what imaging is needed, what steps are separate, and how long the full process usually takes.' },
  '/guides/how-to-choose/': { heading: 'Choosing a dental practice', best: 'Use this guide when the problem is not one treatment but picking the right office.', key: 'A good office makes communication, treatment planning, and cost clarity easy to follow.', mistake: 'Choosing a practice based only on cosmetic branding or urgency.', good: 'A good dentist should explain options and tradeoffs in simple language.', ask: 'Ask how they handle treatment planning, follow-up, urgent concerns, and second opinions.' },
  '/guides/dental-bridge-vs-implant/': { heading: 'Bridge versus implant', best: 'Use this guide when the real choice is bridge versus implant and the tradeoffs are still blurry.', key: 'The right answer depends on support method, neighboring teeth, cost, timeline, and candidacy—not just one number.', mistake: 'Comparing price alone without comparing structure, maintenance, and fit.', good: 'A good dentist should explain bridge-versus-implant tradeoffs in plain language and say why one path fits better.', ask: 'Ask how each option is supported, what changes the cost, and what happens if you wait.' },
  '/guides/questions-to-ask/': { heading: 'Questions for a dental consult', best: 'Use this guide when you already know the likely treatment and need a better consult.', key: 'The best questions reveal whether the office is clear about options, timing, cost, and why a specific plan is being recommended.', mistake: 'Focusing only on final price and not the treatment sequence.', good: 'A good office should answer without rushing and should explain alternatives clearly.', ask: 'Ask what the alternatives are, what happens if you wait, and how they define success.' },
  '/guides/dental-red-flags/': { heading: 'Dental red flags', best: 'Use this guide when the office sounds polished but the plan still feels unclear.', key: 'Red flags often show up as pressure, weak cost clarity, thin explanations, or treatment recommendations that move too fast.', mistake: 'Assuming a modern-looking office always means the plan is thoughtful.', good: 'A good office should make tradeoffs, timing, and total cost easy to understand.', ask: 'Ask why the plan was chosen, what the alternatives are, and what could change the estimate.' },
  '/guides/cost-financing/': { heading: 'Dental costs and financing', best: 'Use this guide when the real problem is comparing quotes, phases, and financing instead of chasing one low number.', key: 'The useful comparison is what is included, what can change later, and whether financing is helping the plan or distorting it.', mistake: 'Comparing teaser prices or monthly payments without comparing treatment scope and tradeoffs.', good: 'A good office should explain cost-versus-scope clearly and separate urgent treatment from elective treatment.', ask: 'Ask what is included, what could change, and whether phased treatment is a safer option than rushing into financing.' },
  '/guides/root-canal-treatment/': { heading: 'Root canal treatment', best: 'Use this guide when the choice is really about saving a tooth versus moving to another plan.', key: 'The main decision is usually about the tooth, symptoms, timing, and what the dentist sees on exam and imaging.', mistake: 'Treating the phrase root canal as the whole decision instead of asking what outcome the dentist is trying to preserve.', good: 'A good office should explain the goal of treatment, next steps after treatment, and what happens if the tooth cannot be saved.', ask: 'Ask what the treatment is trying to preserve, what happens after the procedure, and what alternatives exist.' },
  '/guides/clear-aligners/': { heading: 'Clear aligners', best: 'Use this guide when you are comparing convenience, appearance, and treatment control.', key: 'The best fit depends on complexity, follow-through, and whether the plan needs close in-person adjustment.', mistake: 'Choosing based only on appearance or ads without asking whether the case is a good match.', good: 'A good provider should explain what aligners can and cannot correct in your case.', ask: 'Ask how often progress is checked, what limits the method has, and what happens if the teeth do not move as planned.' },
  '/guides/cosmetic-dentistry/': { heading: 'Cosmetic dentistry', best: 'Use this guide when the goal is appearance but you still want a careful treatment plan.', key: 'Cosmetic care should still start with healthy structure, clear goals, and honest tradeoffs.', mistake: 'Treating cosmetic planning like shopping for a finished look without understanding the dental work underneath it.', good: 'A good provider should explain limits, maintenance, and what may need to happen before cosmetic work.', ask: 'Ask what the realistic outcome is, how long it lasts, and what maintenance or replacement could look like.' },
  '/guides/emergency-dentist-vs-waiting/': { heading: 'Emergency dentist or wait', best: 'Use this guide when the issue is urgency and not just treatment type.', key: 'The main question is whether the symptom, injury, or swelling needs same-day attention or can safely wait for a planned visit.', mistake: 'Waiting too long because the pain changes or comes and goes.', good: 'A good office should explain what symptoms need faster care and what information they need from you first.', ask: 'Ask what symptoms change the urgency, what to do before the visit, and when they want you to go somewhere else first.' },
  '/guides/neuropsychological-testing-overview/': { heading: 'Neuro testing overview', best: 'Use this guide when the question is what this process is really for.', key: 'A neuropsych evaluation is usually about clearer answers, better documentation, and a more useful plan—not just a long report.', mistake: 'Expecting the testing day to solve everything by itself.', good: 'A good provider should explain what questions the evaluation can answer and what it cannot answer.', ask: 'Ask what the referral question is, how long testing takes, and what the final report is meant to help with.' },
  '/guides/neuro-evaluation-pricing/': { heading: 'Neuro evaluation pricing', best: 'Use this guide when cost is the main source of confusion.', key: 'Pricing can change based on complexity, records review, report depth, and whether insurance is involved.', mistake: 'Comparing one quoted number without asking what the fee includes.', good: 'A good provider should explain the scope of work in plain language.', ask: 'Ask what is included in the quote, what follow-up is included, and whether extra letters or revisions cost more.' },
  '/guides/neuro-provider-red-flags/': { heading: 'Neuro provider red flags', best: 'Use this guide when a provider sounds easy to book but hard to understand.', key: 'Weak providers often sound vague about fit, wait times, report use, or who the evaluation is really for.', mistake: 'Assuming a short wait means a better process.', good: 'A good provider should explain scope, timeline, and next steps clearly.', ask: 'Ask what records they need, what the report will include, and how results are explained.' },
  '/guides/adhd-evaluations-what-to-expect/': { heading: 'ADHD evaluation expectations', best: 'Use this guide when the process itself feels unclear.', key: 'The value of the evaluation comes from matching the process to the real question, not from checking a box quickly.', mistake: 'Expecting every provider to use the same intake, testing, and follow-up process.', good: 'A good provider should explain scope, timing, and what the final answer may or may not include.', ask: 'Ask what the visit sequence looks like, what records help, and what happens after results are explained.' },
  '/guides/autism-evaluations-screening-vs-assessment/': { heading: 'Adult autism evaluations', best: 'Use this guide when the question is whether an adult evaluation is the right next step.', key: 'Adult autism evaluations often turn on history, current function, and what you need the evaluation to help with.', mistake: 'Assuming the goal is only a label instead of clarity, accommodations, or next-step planning.', good: 'A good provider should explain fit, timeline, and what kind of report or explanation you can expect.', ask: 'Ask what records help, how developmental history is handled, and how results are discussed afterward.' },
  '/guides/neuropsych-testing-children-vs-adults/': { heading: 'Children versus adults in neuro testing', best: 'Use this guide when you are deciding whether the age group changes the kind of provider or process you need.', key: 'Children and adults can need different records, different interview structures, and different follow-through planning.', mistake: 'Assuming one provider or one process fits every age group the same way.', good: 'A good provider should explain how age changes scope, records, and result use.', ask: 'Ask how the process differs by age, who needs to participate, and how the report is used afterward.' },
  '/guides/neuro-insurance-and-out-of-network/': { heading: 'Insurance and out-of-network neuro care', best: 'Use this guide when payment structure may change which provider is realistic.', key: 'The key issue is not just whether the provider takes insurance. It is what the fee covers and what paperwork support exists.', mistake: 'Comparing providers on insurance status alone without comparing scope or report depth.', good: 'A good provider should explain payment structure, receipts, and what help they give for reimbursement.', ask: 'Ask what is billed up front, what paperwork is provided, and what parts of the process are not covered.' },
  '/guides/civil-surgeon-near-me/': { heading: 'Choosing a civil surgeon office', best: 'Use this guide when the problem is finding a legitimate office and understanding the booking process.', key: 'A strong office should make identity requirements, vaccine questions, pricing, and paperwork steps easy to follow.', mistake: 'Treating distance or speed as the only thing that matters.', good: 'A good office should explain how appointments work, what documents matter, and which issues may require extra follow-up.', ask: 'Ask what documents to bring, how vaccine records are handled, and how sealed paperwork is returned.' },
  '/guides/uscis-medical-exam-costs/': { heading: 'USCIS medical exam costs', best: 'Use this guide when pricing and included services are the main questions.', key: 'The exam fee may not be the only cost. Vaccines, lab work, or follow-up steps can change the total.', mistake: 'Comparing quoted prices without asking what is included in the visit.', good: 'A good office should separate the exam fee from outside or extra costs.', ask: 'Ask which services are included, which costs are separate, and what could create an extra visit or extra fee.' },
  '/guides/uscis-vaccination-records/': { heading: 'Vaccine record issues', best: 'Use this guide when missing records feel like the main risk in the process.', key: 'Vaccine questions often become simpler when you know what records you have, what may still be needed, and what the office can explain before the visit.', mistake: 'Assuming the office can solve unclear record history without you bringing details.', good: 'A good office should explain what records help and what they can review before the appointment.', ask: 'Ask which records to bring, what happens if records are incomplete, and what may need follow-up.' },
  '/guides/uscis-what-to-bring/': { heading: 'What to bring', best: 'Use this guide when you want the visit to go smoothly the first time.', key: 'Bringing the right ID, forms, records, and contact details can prevent avoidable delays.', mistake: 'Showing up with only a booking confirmation and expecting the office to fill every gap.', good: 'A good office should give a simple checklist before the appointment.', ask: 'Ask what identification, forms, vaccine records, and prior medical details they want you to bring.' },
  '/guides/uscis-medical-red-flags/': { heading: 'USCIS medical red flags', best: 'Use this guide when the office sounds vague, rushed, or too certain.', key: 'Red flags often show up as weak process explanations, unclear pricing, sloppy paperwork talk, or promises nobody should make.', mistake: 'Trusting speed claims over process clarity.', good: 'A good office should be clear about documents, timing, fees, and limits.', ask: 'Ask what the process looks like, what delays are common, and what they will and will not promise.' }
};
const GUIDE_ENHANCEMENTS = Object.assign({}, LEGACY_GUIDE_ENHANCEMENTS, loadGuideEnhancementRegistry());
const GUIDE_ANSWER_SHAPE_MAP = buildGuideAnswerShapeMap();


// --- Homepage (owner-approved layout, 14 Oct 2026; scripts/lib/homepage_v2.js) ---

// States in the order the homepage's "Most visited" chips show them: by Search
// Console impressions on each /states/XX/ page (the committed per-site export),
// then clicks, then alphabetically; the rest alphabetically to fill eight.
function homeTopStates(siteUrl, states) {
  const host = String(siteUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const fp = path.join(DATA_DIR, 'search_intelligence', host, 'gsc_search_analytics_export.json');
  const score = new Map();
  try {
    const rows = (JSON.parse(fs.readFileSync(fp, 'utf8')).by_page) || [];
    for (const r of rows) {
      const m = String(r.page || '').match(/\/states\/([a-z]{2})\/$/i);
      if (m) score.set(m[1].toUpperCase(), { imp: Number(r.impressions) || 0, clk: Number(r.clicks) || 0 });
    }
  } catch (_) { /* no export for this host: alphabetical */ }
  const byName = (a, b) => a.name.localeCompare(b.name);
  const visited = states.filter((s) => score.has(s.abbr)).sort((a, b) => (score.get(b.abbr).imp - score.get(a.abbr).imp) || (score.get(b.abbr).clk - score.get(a.abbr).clk) || byName(a, b));
  const rest = states.filter((s) => !score.has(s.abbr)).sort(byName);
  return visited.concat(rest).slice(0, 8);
}

function renderHomeV2Main(o) {
  const usStates = readJson(path.join(DATA_DIR, 'us_states.json')) || {};
  const states = [];
  const re = /<a href="\/states\/([a-z]{2})\/">([^<]+)<\/a>/gi;
  let m;
  while ((m = re.exec(String(o.marketsStatusListHtml || '')))) {
    const abbr = m[1].toUpperCase();
    states.push({ abbr, name: (typeof usStates[abbr] === 'string' ? usStates[abbr] : (usStates[abbr] && usStates[abbr].stateName)) || m[2] });
  }
  states.sort((a, b) => a.name.localeCompare(b.name));
  const raHtml = extractRequestAssistanceHtml(o.pageSet, o.verticalKey) || '';
  const sel = raHtml.match(/<select id="provider_type"[\s\S]*?<\/select>/i);
  const options = sel ? Array.from(sel[0].matchAll(/<option(?![^>]*disabled)[^>]*>([^<]+)<\/option>/g)).map((x) => x[1].trim()) : [];
  const pt = providerTypeLabelForVertical(o.verticalKey);
  const guides = listJsonFiles(o.globalPagesDir).map(readJson).filter((g) => g && /^\/guides\/.+/.test(String(g.route || '')))
    .map((g) => ({ route: g.route, title: String(g.title || '').split('%%BRAND_NAME%%').join(o.brandName) }));
  return homeV2.render({
    verticalKey: o.verticalKey,
    brandName: o.brandName,
    homeMainHtml: o.mainHtml,
    faqItems: getGlobalFaqItems(o.pageSet),
    guides,
    states,
    topStates: homeTopStates(o.siteUrl, states),
    providerCards: senior.isSeniorLiving(o.verticalKey) ? [] : collectHomepageProviderCardList(o.verticalKey, o.pageSet),
    seniorPreviewHtml: senior.isSeniorLiving(o.verticalKey) ? senior.homePreviewHtml() : '',
    rankedLinks: searchBlocks.rankedLinks(o.siteUrl),
    providerTypeLabel: pt,
    providerTypeOptions: options.length ? options : [pt],
    verticalParam: senior.isSeniorLiving(o.verticalKey) ? senior.PUBLIC_ID : o.verticalKey,
    buildIso: BUILD_ISO
  });
}

// Site chrome, applied ONCE per site to the shared base template and footer, so
// every page type (homepage, state hubs, city pages, guides, FAQ, methodology,
// request-assistance, for-providers...) renders the same header and footer as
// the homepage (owner, 14 Oct 2026: "all page shapes the same"). Packs without a
// homepage_v2 site entry, and starter training packs, keep the old chrome.
const SITE_CHROME_HEAD = '<link rel="stylesheet" href="/assets/guide.css" />\n  <link rel="preconnect" href="https://fonts.googleapis.com" />\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&amp;display=swap" />\n  <link rel="stylesheet" href="/assets/site-chrome.css" />';
function usesSiteChrome(verticalKey, pageSet) {
  return !isStarterTrainingPack(pageSet) && !!homeV2.siteFor(verticalKey);
}
function applySiteChromeToBase(baseTemplate, verticalKey, brandName, pageSet) {
  if (!usesSiteChrome(verticalKey, pageSet)) return baseTemplate;
  let out = String(baseTemplate);
  const header = out.match(/<header class="site-header">[\s\S]*?<\/header>/i);
  if (!header) throw new Error('site chrome: base template header not found');
  out = out.replace(header[0], homeV2.renderHeaderHtml(verticalKey, brandName, { home: false }));
  if (!out.includes('<link rel="stylesheet" href="/assets/guide.css" />')) throw new Error('site chrome: base template guide.css link not found');
  out = out.replace('<link rel="stylesheet" href="/assets/guide.css" />', SITE_CHROME_HEAD);
  return out;
}
function applySiteChromeToFooter(footerHtml, verticalKey, pageSet) {
  return usesSiteChrome(verticalKey, pageSet) ? homeV2.renderFooterHtml(verticalKey, footerHtml) : footerHtml;
}

// Homepage-only additions on top of the site chrome: the header instance that
// points its button in-page (#match), assets/home.css, and the body class the
// homepage stylesheet scopes to.
function applyHomeV2Chrome(html, verticalKey, brandName) {
  let out = String(html);
  const header = out.match(/<header class="site-header hp-header"[\s\S]*?<\/header>/i);
  if (!header) throw new Error('homepage_v2: site chrome header not found');
  out = out.replace(header[0], homeV2.renderHeaderHtml(verticalKey, brandName, { home: true }));
  out = out.replace(/<body([^>]*)>/i, '<body$1 class="hp-body">');
  if (!out.includes('<link rel="stylesheet" href="/assets/site-chrome.css" />')) throw new Error('homepage_v2: site chrome stylesheet not found');
  out = out.replace('<link rel="stylesheet" href="/assets/site-chrome.css" />', '<link rel="stylesheet" href="/assets/site-chrome.css" />\n  <link rel="stylesheet" href="/assets/home.css" />');
  return out;
}

function renderGlobalPage(baseTemplate, footerHtml, connectionBubbleTemplate, primaryConversionTemplate, inlineConversionTemplate, globalPage, siteUrl, brandName, pageSet, globalSponsorsByStack, marketsStatusListHtml, ads, verticalKey) {
  const route = (globalPage.route || "").replace(/^\/+|\/+$/g, "");
  if (senior.isSeniorLiving(pageSet && pageSet.vertical)) globalPage = senior.sharedPageFor(route, globalPage);
  const title = String(globalPage.title || "").split("%%BRAND_NAME%%").join(brandName);
  const description = String(globalPage.description || "").split("%%BRAND_NAME%%").join(brandName);
  // Search-facing <title>/<meta description> (see renderPage). %%TOPIC%% is the pack's seoTopic so
  // the shared pages (FAQ, contact, methodology...) describe the site they are on.
  const seoTopic = String((pageSet && pageSet.seoTopic) || '').trim();
  const applyMetaTokens = (s) => String(s || '').split('%%BRAND_NAME%%').join(brandName).split('%%TOPIC%%').join(seoTopic);
  if (!seoTopic && [globalPage.meta_title, globalPage.meta_description, globalPage.main_html].some((s) => String(s || '').includes('%%TOPIC%%'))) {
    throw new Error('Global page ' + (globalPage.route || '/') + ' uses %%TOPIC%% but the page set has no seoTopic');
  }
  const headTitle = brandedTitle(globalPage.meta_title ? applyMetaTokens(globalPage.meta_title) : title, siteUrl, brandName, route);
  const headDescription = fitLength(globalPage.meta_description ? applyMetaTokens(globalPage.meta_description) : description, DESC_MAX);
  const globalPagesDir = loadGlobalPagesDir(pageSet);
  const distributionCities = loadCities(pageSet, verticalKey).slice(0, 5);

  let mainHtml = String(globalPage.main_html || "")
    .split("%%SENIOR_BINDERS%%").join(senior.isSeniorLiving(verticalKey) ? seniorBinders.landing() : "")
    .split("%%SENIOR_BINDER_PARENT%%").join(senior.isSeniorLiving(verticalKey) ? seniorBinders.printable('parent') : "")
    .split("%%SENIOR_BINDER_MOVE_IN%%").join(senior.isSeniorLiving(verticalKey) ? seniorBinders.printable('move-in') : "")
    .split("%%SENIOR_INTAKE%%").join(senior.isSeniorLiving(verticalKey) ? (route.startsWith('guides/') ? seniorBinders.cta('/' + route + '/').replace('<section ', '<section data-connection-bubble="true" ') : senior.intakeSlotForSite()) : "")
    .split("%%SENIOR_AREA_GRID%%").join(senior.isSeniorLiving(verticalKey) ? senior.areaGridHtml() : "")
    .split("%%SENIOR_AREA_LINKS%%").join(senior.isSeniorLiving(verticalKey) ? senior.areaLinksHtml() : "")
    .split("%%SENIOR_HOSPITAL_LIST%%").join(senior.isSeniorLiving(verticalKey) ? senior.hospitalListHtml() : "")
    .split("%%CRISIS_LINE%%").join(siteTerms.termsCrisisSection(verticalKey))
    .split("%%BRAND_NAME%%").join(brandName)
    .split("%%PARENT_COMPANY%%").join(escapeHtml(PARENT_COMPANY))
    .split("%%CONTACT_EMAIL%%").join(escapeHtml(CONTACT_EMAIL))
    .split("%%TOPIC%%").join(escapeHtml(seoTopic));
  // A "Source:" line names its publisher; link it in place (lib/guide_source_links.js).
  mainHtml = linkNamedSources(mainHtml);
  mainHtml = searchBlocks.applyStrengthening(mainHtml, globalPage);
  if (route === 'request-assistance') mainHtml = applyVerticalRequestAssistanceForm(mainHtml, verticalKey);
  if (route === 'for-providers' && String(verticalKey || '').toLowerCase() === 'neuro') mainHtml = neuroServices.applyToForProvidersHtml(mainHtml);
  const isHomeV2 = route === '' && !isStarterTrainingPack(pageSet) && !!homeV2.siteFor(verticalKey);
  if (isHomeV2) {
    mainHtml = renderHomeV2Main({ mainHtml, verticalKey, pageSet, brandName, siteUrl, marketsStatusListHtml, globalPagesDir });
  }
  if (isStarterTrainingPack(pageSet) && !String(mainHtml).includes('data-training-page="true"')) {
    mainHtml = renderTrainingBannerHtml('Sandbox only. Not a production page.') + mainHtml;
  }

const adminData = buildAdminStatusData(pageSet, verticalKey, loadCities(pageSet, verticalKey));
if (route === 'admin') {
  mainHtml = mainHtml
    .split('%%ADMIN_STATUS_CARDS%%').join(buildAdminStatusCardsHtml(adminData))
    .split('%%ADMIN_PRODUCT_SUMMARY%%').join(buildAdminProductSummaryHtml())
    .split('%%ADMIN_INVENTORY_TABLE%%').join(buildAdminInventoryTableHtml(adminData))
    .split('%%ADMIN_CTA_STATUS%%').join(buildAdminCtaStatusHtml(adminData))
    .split('%%ADMIN_ACTIVATION_CHECKLIST%%').join(buildAdminActivationChecklistHtml())
    .split('%%ADMIN_CITY_REQUEST_GUIDE%%').join(buildAdminCityRequestGuideHtml(adminData))
    .split('%%ADMIN_RED_FLAGS%%').join(buildAdminRedFlagsHtml(adminData))
    .split('%%PAGE_SET_FILE%%').join(escapeHtml(adminData.pageSetFile || 'data/page_sets/examples/uscis_medical_v1.json'));
}

  // --- GUIDE DETAIL CONTRACT (SEV-1 REGRESSION GUARD) ---
  // Guides must be block-structured and must include ad slots.
  // We intentionally enforce this at build-time so a flat/unstyled guide JSON
  // cannot silently ship even if authored incorrectly.
  function enhanceGuideDetailHtml(rawHtml, route, globalPagesDir) {
    let out = String(rawHtml || "");

    // Normalize legacy "heading-like" paragraphs into real headings so guides
    // across packs render with consistent section blocks.
    // (We do NOT change the words; we only change the tag wrapper.)
    function promoteParagraphHeadings(html) {
      const isAllCaps = (s) => {
        const t = String(s || '').trim();
        if (!/[A-Z]/.test(t)) return false;
        // Ignore strings that are mostly punctuation.
        const letters = t.replace(/[^A-Za-z]/g, '');
        if (!letters) return false;
        return letters === letters.toUpperCase();
      };

      return String(html || '').replace(/<p>\s*([^<]+?)\s*<\/p>/g, (m, inner) => {
        const t = String(inner || '').trim();
        const len = t.length;
        if (len < 3 || len > 90) return m;

        // All-caps labels (often used as headings in older PI guides).
        if (isAllCaps(t)) {
          return `<h2>${t}</h2>`;
        }

        // Short colon-ended labels (e.g., "Primary question people ask:").
        if (/:\s*$/.test(t) && len <= 80) {
          return `<h3>${t}</h3>`;
        }

        // Common title-case labels.
        if (/^(Authority Note|Key Takeaways|Quick Answer|What\s+to\s+do\s+next)$/i.test(t)) {
          return `<h3>${t}</h3>`;
        }

        return m;
      });
    }

    // 1) Hero (required)
    const hasHero = out.includes('<section class="hero">');
    const hasKicker = out.includes('<p class="kicker">Guide</p>');
    const hasEduPhrase = /Educational\s+framework\s+only/i.test(out);
    if (!hasHero || !hasKicker || !hasEduPhrase) {
      const safeH1 = escapeHtml(title);
      const hero =
        '<section class="hero">' +
        '\n  <p class="kicker">Guide</p>' +
        '\n  <h1>' + safeH1 + '</h1>' +
        '\n  <p class="muted">Educational framework only. Not medical or legal advice.</p>' +
        '\n</section>\n\n';

      // Remove a redundant leading h1/h2 that often appears in older guide JSON.
      out = out
        .replace(/^\s*<h1>[^<]*<\/h1>\s*/i, '')
        .replace(/^\s*<h2>[^<]*<\/h2>\s*/i, '');
      // A redundant body h1 is not always the leading element. Newer guide JSON
      // opens with its own wrapper <section> and a kicker <p>, so the `^`
      // anchors above never reach the h1 nested inside and it survived beside
      // the hero's. That is two h1 elements on one page - Search Readiness item
      // b3's exact failure, measured 31 Oct 2026 on
      // hormonesivhair.com/guides/ocala-vitamin-c-injection-iv-prices/ (2 h1).
      // The hero above supplies the page's single h1, so any h1 left in the body
      // is a section heading wearing the wrong tag: demote it instead of
      // deleting it, which keeps the words and the document outline and leaves
      // exactly one h1. scripts/validation/search_readiness_head_contract.js
      // pins the result.
      out = out.replace(
        /<h1(\s[^>]*)?>([\s\S]*?)<\/h1>/gi,
        (m, attrs, inner) => `<h2${attrs || ''}>${inner}</h2>`
      );
      out = hero + out;
    }

    // 2) Required ad slots (top + bottom)
    if (!out.includes('%%AD:global_guide_top%%')) {
      // Insert immediately after hero for predictable placement.
      out = out.replace(/<\/section>\s*\n\s*\n?/i, '</section>\n\n%%AD:global_guide_top%%\n\n');
    }
    if (!out.includes('%%AD:global_guide_bottom%%')) {
      out = out + '\n\n%%AD:global_guide_bottom%%\n';
    }

    // 2.5) Promote heading-like paragraphs before we build section blocks.
    out = promoteParagraphHeadings(out);

    // 3) Block structure (wrap legacy flat guides)
    // If the guide body has NO section blocks, we deterministically wrap by heading groups.
    // NOTE: we cannot rely on newlines; some guide HTML is single-line.
    const sectionCount = (out.match(/class="section\b/gi) || []).length;

    // If sections exist but are not yet marked as guide sections, upgrade them in-place.
    // This lets older guides (some packs) pick up the same guide styling.
    if (sectionCount > 0 && !out.includes('data-guide-section="true"')) {
      out = out.replace(
        /<section class="section\b([^"]*)"/gi,
        '<section class="section guide-section$1" data-guide-section="true"'
      );
    }

    // Ensure an outer article wrapper exists around guide body (after TOP token).
    // This unifies layout across packs even when guides already contain sections.
    if (!out.includes('class="guide-article"')) {
      const TOP = '%%AD:global_guide_top%%';
      const BOT = '%%AD:global_guide_bottom%%';
      const iTop = out.indexOf(TOP);
      if (iTop !== -1 && !out.includes('data-guide-layout="v1"')) {
        const head = out.slice(0, iTop + TOP.length);
        let body = out.slice(iTop + TOP.length);
        // Keep bottom token out of the wrapper so it stays predictable.
        const parts = body.split(BOT);
        const bodyCore = parts[0] || '';
        const tail = (parts.length > 1) ? (BOT + parts.slice(1).join(BOT)) : '';
        const wrapped =
          '\n\n<article class="guide-article" data-guide-layout="v1">\n' +
          bodyCore.trim() +
          '\n</article>\n\n';
        out = head + wrapped + tail;
      }
    }
    if (sectionCount === 0 && !out.includes('data-guide-section="true"')) {
      const TOP = '%%AD:global_guide_top%%';
      const BOT = '%%AD:global_guide_bottom%%';

      const iTop = out.indexOf(TOP);
      if (iTop !== -1) {
        const head = out.slice(0, iTop + TOP.length);
        let body = out.slice(iTop + TOP.length);

        // Remove bottom token from the body while we rebuild; we'll re-append later.
        body = body.split(BOT).join('');

        const headingRe = /<(h2|h3)\b[^>]*>[\s\S]*?<\/\1>/gi;
        const matches = [];
        let m;
        while ((m = headingRe.exec(body)) !== null) {
          matches.push({ idx: m.index, tag: m[1], html: m[0] });
        }

        const blocks = [];
        if (matches.length === 0) {
          // No headings — build readable blocks without changing copy.
          // We only segment by existing block-level elements and wrap them.
          const cleaned = body.trim();
          if (cleaned) {
            const segRe = /<(p|ul|ol|blockquote|table|pre)\b[\s\S]*?<\/\1>/gi;
            const segs = [];
            let m;
            while ((m = segRe.exec(cleaned))) segs.push(m[0]);

            if (segs.length >= 2) {
              for (const seg of segs) {
                blocks.push(
                  '<section class="section guide-section" data-guide-section="true">\n' +
                  seg +
                  '\n</section>'
                );
              }
            } else {
              blocks.push(
                '<section class="section guide-section" data-guide-section="true">\n' +
                cleaned +
                '\n</section>'
              );
            }
          }
        } else {
          for (let i = 0; i < matches.length; i++) {
            const start = matches[i].idx;
            const end = (i + 1 < matches.length) ? matches[i + 1].idx : body.length;
            const chunk = body.slice(start, end).trim();
            if (!chunk) continue;
            // Normalize heading levels to h2 inside sections.
            const cleaned = chunk
              .replace(/<h3\b/gi, '<h2')
              .replace(/<\/h3>/gi, '</h2>');

            blocks.push(
              '<section class="section guide-section" data-guide-section="true">\n' +
              cleaned +
              '\n</section>'
            );
          }
        }

        out = head + '\n\n' + blocks.join('\n\n') + '\n\n' + BOT + '\n';
      }
    }
    const enhancement = GUIDE_ENHANCEMENTS['/' + String(route || '').replace(/^\/+|\/+$/g, '') + '/'] || null;
    const normalizedGuideRoute = String(route || '').replace(/^\/+|\/+$/g, '').toLowerCase();
    const guideShapeContract = GUIDE_ANSWER_SHAPE_MAP[normalizedGuideRoute] || null;
    // The citation summary is the single opening; do not repeat it in the article.
    if (guideShapeContract && !out.includes('data-guide-top-module="true"')) {
      const topModule = renderGuideTopModule(route, guideShapeContract, enhancement, out);
      if (topModule) {
        if (out.includes('data-guide-opening="true"')) out = out.replace(/(<section class="section guide-section guide-opening-block[\s\S]*?<\/section>)/i, '$1\n' + topModule + '\n');
        else if (out.includes('<article class="guide-article"')) out = out.replace(/(<article class="guide-article"[^>]*>)/i, '$1\n' + topModule + '\n');
        else out = out.replace(/\s*%%AD:global_guide_top%%\s*/i, '\n%%AD:global_guide_top%%\n' + topModule + '\n');
      }
    }

    if (!out.includes('data-guide-comparison="true"')) {
      const groupedLinks = renderGuideGroupsHtml(buildGuideDecisionGroups(route, globalPagesDir))
        .replace('class="section guide-groups"', 'class="section guide-groups comparison-block"')
        .replace('data-guide-groups="true"', 'data-guide-groups="true" data-guide-comparison="true"');
      out = out.replace(/\s*%%AD:global_guide_bottom%%\s*/i, '\n\n' + groupedLinks + '\n\n%%AD:global_guide_bottom%%\n');
    }

    return out;
  }

  // Guide pages (global): enforce the full guide contract (hero + ads + blocks + LLM bait).
  if (route.startsWith("guides/") && route !== "guides") {
    mainHtml = enhanceGuideDetailHtml(mainHtml, route, globalPagesDir);
  }

  if (route === "faq" && mainHtml.includes("%%FAQ_ITEMS_GLOBAL%%")) {
    mainHtml = mainHtml.split("%%FAQ_ITEMS_GLOBAL%%").join(renderFaqCardsHtml(getGlobalFaqItems(pageSet)));
  }
  if (route === "guides" && mainHtml.includes("%%GUIDE_CARDS%%")) {
    mainHtml = mainHtml
      .split("%%GUIDE_CARDS%%")
      .join(renderGuideCardsHtml(pageSet.guides || []));
  }
  if (mainHtml.includes("%%MARKETS_STATUS_LIST%%")) {
    mainHtml = mainHtml.split("%%MARKETS_STATUS_LIST%%").join(marketsStatusListHtml || "");
  }
  if (mainHtml.includes("%%STATE_GRID%%")) {
    mainHtml = mainHtml.split("%%STATE_GRID%%").join('<div class="state-card-grid" data-home-state-grid="true">' + (marketsStatusListHtml || '') + '</div>');
  }
  if (route === '' && mainHtml.includes("%%HOME_PROVIDER_PREVIEW%%")) {
    mainHtml = mainHtml.split("%%HOME_PROVIDER_PREVIEW%%").join(senior.isSeniorLiving(verticalKey) ? senior.homePreviewHtml() : collectHomepageProviderPreviewCards(verticalKey, pageSet, brandName));
  }
  if (route === '' && mainHtml.includes("%%HOME_FAQ_ENTRY%%")) {
    mainHtml = mainHtml.split("%%HOME_FAQ_ENTRY%%").join(renderHomepageFaqEntryHtml(brandName));
  }
  if (route === '' && !isHomeV2) {
    if (false && !mainHtml.includes('data-distribution-priority-block="true"')) {
      const globalDistributionHtml = renderInternalDistributionZoneHtml({
        kind: 'home',
        title,
        buildIso: BUILD_ISO,
        guideLinks: selectPriorityGuideSummaries(globalPagesDir, 6).map((g) => ({ href: g.route, label: g.title, description: g.description })),
        primaryLinks: [
          { href: '/guides/', label: 'Guides hub', description: 'Start here when the question is still broad.' },
          { href: '/faq/', label: 'FAQ', description: 'Fast clarifications and common definitions.' },
          { href: '/methodology/', label: 'Methodology', description: 'Editorial and verification boundaries.' }
        ].concat(selectPriorityGuideSummaries(globalPagesDir, 4).map((g) => ({ href: g.route, label: g.title, description: g.description }))),
        cityLinks: distributionCities.map((c) => ({ href: '/' + c.slug + '/', label: c.marketLabel || c.slug, description: 'Local hub' }))
      });
      if (mainHtml.includes('<section class="hero"')) {
        mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, '$1\n' + globalDistributionHtml);
      } else {
        mainHtml = globalDistributionHtml + '\n' + mainHtml;
      }
    }
    mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
      pageType: 'global-primary',
      src: '/',
      marketLabel: brandName
    });
    mainHtml = injectInlineConversionCta(mainHtml, inlineConversionTemplate, verticalKey, {
      pageType: 'global-inline',
      src: '/',
      marketLabel: brandName
    });
    mainHtml = injectRecentlyRefreshedBlock(mainHtml, renderRecentlyRefreshedHtml({
      kind: 'home',
      buildIso: BUILD_ISO,
      guideLinks: selectPriorityGuideSummaries(globalPagesDir, 6).map((g) => ({ href: g.route, label: g.title })),
      primaryLinks: [{ href: '/guides/', label: 'Guides hub' }],
      cityLinks: distributionCities.map((c) => ({ href: '/' + c.slug + '/', label: c.marketLabel || c.slug }))
    }));
  }

  if (route === 'guides') {
    if (!mainHtml.includes('data-citation-summary="true"')) {
      const guidesHubCitationHtml = renderCitationSummaryZoneHtml({
        kind: 'guides-hub',
        title,
        description,
        hrefs: {
          faq: '/faq/',
          methodology: '/methodology/',
          requestAssistance: '/request-assistance/'
        }
      });
      if (mainHtml.includes('<section class="hero"')) {
        mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, '$1\n' + guidesHubCitationHtml);
      } else {
        mainHtml = guidesHubCitationHtml + '\n' + mainHtml;
      }
    }
    if (false && !mainHtml.includes('data-distribution-priority-block="true"')) {
      const guidesHubDistributionHtml = renderInternalDistributionZoneHtml({
        kind: 'guides-hub',
        title,
        buildIso: BUILD_ISO,
        guideLinks: selectPriorityGuideSummaries(globalPagesDir, 6).map((g) => ({ href: g.route, label: g.title, description: g.description })),
        primaryLinks: selectPriorityGuideSummaries(globalPagesDir, 6).map((g) => ({ href: g.route, label: g.title, description: g.description })),
        cityLinks: [
          { href: '/faq/', label: 'FAQ', description: 'Clarify definitions and common questions.' },
          { href: '/methodology/', label: 'Methodology', description: 'Editorial and verification boundaries.' },
          { href: '/request-assistance/', label: 'Send a request', description: 'Owned callback route after the right guide is clear.' }
        ]
      });
      if (mainHtml.includes('data-citation-summary-type="guides-hub"')) {
        mainHtml = mainHtml.replace(/(<section class="section citation-summary[^"]*"[\s\S]*?<\/section>)/, '$1\n' + guidesHubDistributionHtml);
      } else if (mainHtml.includes('<section class="hero"')) {
        mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, '$1\n' + guidesHubDistributionHtml);
      } else {
        mainHtml = guidesHubDistributionHtml + '\n' + mainHtml;
      }
    }
    mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
      pageType: 'guides-hub-primary',
      src: '/guides/',
      marketLabel: 'Guides',
      intentType: 'direct_match',
      buttonSource: 'primary_cta'
    });
    mainHtml = injectRecentlyRefreshedBlock(mainHtml, renderRecentlyRefreshedHtml({
      kind: 'guides-hub',
      buildIso: BUILD_ISO,
      guideLinks: selectPriorityGuideSummaries(globalPagesDir, 6).map((g) => ({ href: g.route, label: g.title })),
      primaryLinks: [{ href: '/guides/', label: 'Guides hub' }],
      cityLinks: []
    }));
  }

  if (route.startsWith('guides/') && route !== 'guides') {
    if (!mainHtml.includes('data-citation-summary="true"')) {
      const guideCitationHtml = renderCitationSummaryZoneHtml({
        kind: 'guide-detail',
        sourceHtml: globalPage.main_html,
        title,
        description,
        route: '/' + route + '/',
        hrefs: {
          guides: '/guides/',
          nextSteps: '/next-steps/',
          requestAssistance: '/request-assistance/',
          methodology: '/methodology/'
        }
      });
      if (mainHtml.includes('</section>')) {
        mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, (hero) => hero + '\n' + guideCitationHtml);
      } else {
        mainHtml = guideCitationHtml + '\n' + mainHtml;
      }
    }
    mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
      pageType: 'guide-primary',
      src: '/' + route + '/',
      marketLabel: title,
      intentType: 'direct_match',
      buttonSource: 'primary_cta'
    });
    mainHtml = injectRecentlyRefreshedBlock(mainHtml, renderRecentlyRefreshedHtml({
      kind: 'guides-hub',
      buildIso: BUILD_ISO,
      guideLinks: [{ href: '/' + route + '/', label: title }],
      primaryLinks: [{ href: '/guides/', label: 'Guides hub' }],
      cityLinks: []
    }));
  }

  if (!route.startsWith('resources/binders') && route !== '' && route !== 'guides' && !route.startsWith('guides/') && !route.endsWith('next-steps') && route !== 'request-assistance' && route !== 'methodology' && route !== 'faq' && route !== 'for-providers' && !mainHtml.includes('data-decision-routing-block="true"')) {
    const genericDistributionHtml = renderInternalDistributionZoneHtml({
      kind: 'home',
      title,
      buildIso: BUILD_ISO,
      guideLinks: selectPriorityGuideSummaries(globalPagesDir, 4).map((g) => ({ href: g.route, label: g.title, description: g.description })),
      primaryLinks: [
        { href: '/guides/', label: 'Guides hub', description: 'Start with the main decision paths.' },
        { href: '/faq/', label: 'FAQ', description: 'Clarify common questions fast.' },
        { href: '/methodology/', label: 'Methodology', description: 'See how the site handles neutrality and verification.' }
      ],
      cityLinks: []
    });
    // Legal pages answer first (walk 23 Dec 2026: the "Start here" box pushed the privacy answer off a
    // phone's first screen); their routing links go after the text instead.
    if (LEGAL_ROUTES.has(route)) {
      // Their text sits in bordered panels that a later `.section { padding: 0 }` left with no inner
      // margin, so the words touched the border; `legal-text` gives them room (styles.css).
      mainHtml = mainHtml.split('<section class="section">').join('<section class="section legal-text">') + '\n' + genericDistributionHtml;
    } else if (mainHtml.includes('<section class="hero"')) {
      mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/, '$1\n' + genericDistributionHtml);
    } else {
      mainHtml = genericDistributionHtml + '\n' + mainHtml;
    }
  }

  // Next-steps zone injection (GLOBAL pages + guides pages that are implemented as global routes)
  // This is the LIVE BUYOUT CTA (Option A): only for an active vertical buyout, suppressed on excluded pages.
  if (route === 'next-steps') {
    mainHtml = renderDedicatedNextStepsHubHtml({
      marketLabel: brandName,
      marketScoped: false,
      pageTitle: title,
      compareHref: buildTrackedHref('/guides/', { intent: 'decision_hub', button: 'next_steps_page_compare', vertical: verticalKey, page_kind: 'next_steps', page_slug: 'next-steps' }),
      toolsHref: buildTrackedHref('/faq/', { intent: 'self_serve', button: 'next_steps_page_tools', vertical: verticalKey, page_kind: 'next_steps', page_slug: 'next-steps' }),
      requestAssistanceHtml: extractRequestAssistanceHtml(pageSet, verticalKey),
      sponsorRouting: sponsorship.getActiveVerticalLeadRouting(verticalKey),
      seniorLiving: senior.isSeniorLiving(verticalKey),
      verticalKey
    });
    if (senior.isSeniorLiving(verticalKey)) mainHtml = mainHtml.split('%%SENIOR_INTAKE%%').join(senior.intakeSlotForSite());
  } else {
    var globalRoutePath = route ? ('/' + route.replace(/^\//, '') + '/') : '/';
    // Inline next-steps hub removed: dedicated /next-steps/ pages are the only full decision-hub surface.
  }

  mainHtml = applyExplicitSponsorSurfaceOverrides(mainHtml, { pageKind: (route === '' ? 'vertical_hub' : (route.startsWith('guides/') && route !== 'guides' ? 'guide' : '')), route, verticalKey });
  // A live vertical buyout owns the homepage's top CTA surface; the hero's own
  // buttons then stop counting as the primary conversion CTA (exactly one).
  if (isHomeV2 && /data-sponsored-surface="top-cta"/.test(mainHtml)) {
    mainHtml = mainHtml.replace('<p class="hp-actions" data-primary-conversion-cta="true">', '<p class="hp-actions">');
  }
  mainHtml = injectAdPlacements(mainHtml, ads, { city: null, verticalKey: verticalKey, cityFeatures: pageSet && pageSet.__cityFeatures ? pageSet.__cityFeatures : null, guideRoute: (route.startsWith('guides/') && route !== 'guides') ? route : undefined, pageType: (route.startsWith('guides/') && route !== 'guides') ? 'guide' : ((route === '') ? 'vertical_hub' : '') });
  if (route.startsWith('guides/') && route !== 'guides') {
    if (!/data-sponsored-placement="top"/.test(mainHtml)) {
      mainHtml = mainHtml.replace(/(<section class="hero"[\s\S]*?<\/section>)/i, '$1');
    }
    if (!/data-sponsored-placement="bottom"/.test(mainHtml)) {
      mainHtml += '';
    }
  }
  mainHtml = injectSponsors(mainHtml, globalSponsorsByStack || {});
  if (route.startsWith('guides/') && route !== 'guides') {
    const guideWinner2 = buyouts.resolveWinner(loadBuyoutsSafe(REPO_ROOT), { verticalKey, guideRoute: route }, new Date());
    const guideVerticalLive2 = !!(guideWinner2 && guideWinner2.scope === 'vertical' && guideWinner2.buyout === true);
    if (!guideVerticalLive2) {
      mainHtml = mainHtml.replace(/\s*<aside[^>]*data-sponsored-placement="top"[\s\S]*?<\/aside>\s*/ig, '\n');
      mainHtml = mainHtml.replace(/\s*<aside[^>]*data-sponsored-placement="bottom"[\s\S]*?<\/aside>\s*/ig, '\n');
    }
  }

  {
    const ranked = searchBlocks.renderRankedLinksHtml(siteUrl, route);
    if (ranked && !mainHtml.includes('data-search-ranked-links="true"')) mainHtml += "\n" + ranked;
  }

  const globalFanoutCluster = fanout.buildFanoutCluster({
    verticalKey,
    pageKind: fanout.classifyPageKind({ route: route ? ('/' + route + '/') : '/' }),
    route: route ? ('/' + route + '/') : '/',
    title,
    description
  }, pageSet);
  const globalFanoutHtml = fanout.renderFanoutClusterHtml(globalFanoutCluster);
  // The homepage does not show the "Related search paths" grid (owner-approved
  // layout, 14 Oct 2026); its cluster is still built and recorded by the fanout
  // emitter like every page's.
  // Nor do the utility pages: searches built from "Privacy" or "Advertising &
  // Provider Info" read as internal text. /for-providers/ leads with its offer.
  if (globalFanoutHtml && !isHomeV2 && !NO_RELATED_PAGES_ROUTES.has(route) && !route.startsWith('resources/binders') && !mainHtml.includes('data-fanout-query-cluster="true"')) {
    mainHtml += "\n" + globalFanoutHtml;
  }

  const connectionBubbleHtml = (!isHomeV2 && !(senior.isSeniorLiving(verticalKey) && (route.startsWith('guides/') || route.startsWith('resources/binders'))) && shouldRenderConnectionBubble({ pageKind: 'global', route }))
    ? renderConnectionBubbleHtml(connectionBubbleTemplate, verticalKey, { src: route ? ('/' + route + '/') : '/' })
    : '';

  const mapped = replaceAll(baseTemplate, {
    "%%TITLE%%": headTitle,
    "%%DESCRIPTION%%": headDescription,
    "%%DATA_CITY%%": "",
    "%%SLUG%%": "",
    "%%MARKET_LABEL%%": "",
    "%%MARKET_NAV%%": "",
    "%%MAIN_HTML%%": mainHtml,
    "%%INLINE_SCRIPTS%%": "",
    "%%CANONICAL%%": buildCanonicalGlobal(siteUrl, route),
    "%%HEAD_META%%": renderHeadMeta({ pageType: route === "" ? "home" : (route === "guides" ? "guides-hub" : (route.startsWith("guides/") ? "guide-detail" : "global")), title: headTitle, description: headDescription, canonical: buildCanonicalGlobal(siteUrl, route), brandName, section: route.startsWith("guides/") ? "Guide" : (route === "guides" ? "Guides hub" : "Global"), keywords: [verticalKey, route.replace(/\//g, " "), title] }),
    "%%HEAD_JSON_LD%%": searchBlocks.mergeFaqIntoJsonLd(renderHeadJsonLdGlobal(siteUrl, brandName, route, headTitle, headDescription, pageSet, verticalKey), globalPage),
    "%%FOOTER%%": footerHtml,
    "%%CONNECTION_BUBBLE%%": connectionBubbleHtml,
    "%%BRAND_NAME%%": escapeHtml(brandName)
    ,"%%OPTIONAL_TOP_NAV%%": (isPersonalInjury(verticalKey) ? '<a href="/personal-injury/">Personal Injury</a>' : '')
  });
  // Last-mile safety: ensure footer disclosure exists on every page.
  // Some regressions have produced city pages without the shared footer injection.
  let out = mapped;
  if (isHomeV2) {
    out = applyHomeV2Chrome(out, verticalKey, brandName);
  } else {
    out = reorderMainSections(out, route === '' ? 'home' : (route === 'guides' ? 'guides-hub' : (route.startsWith('states/') ? 'state' : '')));
  }
  if (!hasSharedFooter(out)) {
    // Inject footerHtml immediately before </body> if missing.
    out = out.replace(/<\/body>/i, "\n" + footerHtml + "\n</body>");
  }
  return out;
}

function categorizeGuideHubCard(g) {
  var src = [g && g.route, g && g.title, g && g.description].join(' ').toLowerCase();
  if (/(overview|how to choose|start|first 90 days|what to expect|candidate|where to begin)/.test(src)) return 'start';
  if (/(cost|pricing|fees|insurance|financing|fit|out-of-network)/.test(src)) return 'cost';
  if (/(red flag|red-flags|risk|safety|side effect|warning|mistake)/.test(src)) return 'redflags';
  if (/(vs|versus|comparison|compare|children vs adults|telehealth vs|injections vs|crown|bridge|implant|extraction)/.test(src)) return 'comparisons';
  if (/(questions|what to ask|ask before|records to bring)/.test(src)) return 'questions';
  if (/(next step|what happens next|after an evaluation|after an accident|family planning|progress looks like)/.test(src)) return 'next';
  return 'continued';
}

function renderGuideHubCardsByGroup(guides) {
  if (!Array.isArray(guides) || guides.length === 0) return '';
  var groups = [
    { key: 'start', heading: 'Start here first', intro: 'Use these first when the topic is broad and you need a simple starting point.' },
    { key: 'cost', heading: 'Cost / pricing / fit', intro: 'Use these when the main question is cost, insurance, budgeting, or whether the program fits your situation.' },
    { key: 'redflags', heading: 'Red flags and trust checks', intro: 'Use these when you need to spot weak providers, bad promises, or missing safety steps.' },
    { key: 'comparisons', heading: 'Comparisons and alternatives', intro: 'Use these when you are comparing two paths and need the tradeoffs in plain language.' },
    { key: 'questions', heading: 'Questions to ask', intro: 'Use these when you are getting ready to call, book, or compare providers.' },
    { key: 'next', heading: 'What to do next', intro: 'Use these when you already understand the basics and need help with the next move.' },
    { key: 'continued', heading: 'Continued learning and special cases', intro: 'Use these when the topic is narrower, deeper, or useful as follow-up reading after the main decision is clearer.' }
  ];
  var buckets = Object.create(null);
  guides.forEach(function(g){
    var key = categorizeGuideHubCard(g);
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(g);
  });
  return groups.filter(function(group){ return Array.isArray(buckets[group.key]) && buckets[group.key].length; }).map(function(group){
    var cards = buckets[group.key].map(function (g) {
      var href = g && g.route ? String(g.route) : '#';
      var title = g && g.title ? String(g.title) : 'Guide';
      var desc = g && g.description ? String(g.description) : '';
      return (
        '<div class="card">' +
        '\n  <h3><a href="' + escapeHtml(href) + '">' + escapeHtml(title) + '</a></h3>' +
        '\n  <p>' + escapeHtml(desc) + '</p>' +
        '\n</div>'
      );
    }).join('\n');
    return '<section class="section guides-group" data-guides-group="' + escapeHtml(group.key) + '" data-decision-routing-block="true">' +
      '<h2>' + escapeHtml(group.heading) + '</h2>' +
      '<p class="muted">' + escapeHtml(group.intro) + '</p>' +
      '<div class="grid">' + cards + '</div>' +
      '</section>';
  }).join('\n');
}

function renderGuideCardsHtml(guides) {
  return renderGuideHubCardsByGroup(guides);
}

function renderCityGuideCardsHtml(guides, city) {
  // The larger city-specific guide listing block is intentionally retired.
  // City pages keep the compact grouped comparison module instead.
  return "";
}



function inferGuideLabelFromRoute(route) {
  const r = String(route || '').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (r.includes('pricing') || r.includes('cost') || r.includes('fees')) return 'pricing and comparison';
  if (r.includes('red-flags')) return 'red-flag screening';
  if (r.includes('questions')) return 'provider interview prep';
  if (r.includes('insurance')) return 'insurance and coverage';
  if (r.includes('telehealth')) return 'care-format comparison';
  if (r.includes('report')) return 'report and records expectations';
  if (r.includes('overview')) return 'high-level orientation';
  if (r.includes('requirements') || r.includes('checklist')) return 'requirements and checklist planning';
  if (r.includes('next-steps')) return 'next-step planning';
  return 'decision support';
}


function stripHtmlTags(value) {
  return String(value || '').replace(/<[^>]+>/g, ' ').replace(/[#*_`>\-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function loadGlobalPageSummaries(globalPagesDir) {
  const out = [];
  if (!globalPagesDir || !fs.existsSync(globalPagesDir)) return out;
  for (const fp of listJsonFiles(globalPagesDir)) {
    try {
      const raw = readJson(fp);
      const routeRaw = String(raw.route || '').trim();
      const route = routeRaw ? (routeRaw.startsWith('/') ? routeRaw : ('/' + routeRaw.replace(/^\/+/, ''))) : '/';
      out.push({
        route: route.endsWith('/') ? route : route + '/',
        title: stripHtmlTags(raw.title || path.basename(fp, '.json')),
        description: stripHtmlTags(raw.description || ''),
        file: path.basename(fp)
      });
    } catch (_) {}
  }
  return out.sort((a, b) => String(a.route).localeCompare(String(b.route)));
}

function selectPriorityGuideSummaries(globalPagesDir, limit) {
  const guides = loadGlobalPageSummaries(globalPagesDir).filter((p) => /^\/guides\/[^/]+\/$/.test(String(p.route || '')));
  const wanted = [
    /cost|pricing|fees/i,
    /questions/i,
    /red-flags/i,
    /next-steps|after-your/i,
    /overview|requirements|checklist/i,
    /insurance|report|choose|timeline|telehealth|safety/i
  ];
  const chosen = [];
  const seen = new Set();
  for (const rx of wanted) {
    // Route and title only. Matching the description too made the internal link
    // set depend on prose: rewriting one guide's description to a real sentence
    // ("...the important questions are whether anything else is needed...") let
    // that guide win the /questions/ slot from the guide actually about
    // questions, and silently dropped a link from 50 state pages. The slots are
    // topical route buckets; they should be decided by the route.
    const hit = guides.find((g) => !seen.has(g.route) && (rx.test(g.route) || rx.test(g.title)));
    if (hit) {
      seen.add(hit.route);
      chosen.push(hit);
    }
  }
  for (const g of guides) {
    if (chosen.length >= (limit || 6)) break;
    if (seen.has(g.route)) continue;
    chosen.push(g);
    seen.add(g.route);
  }
  return chosen.slice(0, limit || 6);
}

// The naturalization routes on uscisexam.com. Form I-693 is filed with Form
// I-485, the green-card application - USCIS is explicit that "When you file
// Form I-485, you must also submit Form I-693" (uscis.gov/i-693). A visitor on
// the Form N-400 path does not need a civil surgeon at all, and for Form N-648
// USCIS names a different set of clinicians: "Only a medical doctor, doctor of
// osteopathy, or clinical psychologist licensed to practice in the United
// States may certify Form N-648" (uscis.gov/n-648). These pages exist and are
// good; the state pages simply had no route to them.
// The N-400 checklist, N-648 and interview-checklist guides were folded into
// these two on 26 Oct 2026 (thin-guide consolidation), so the two cover all five.
const USCIS_NATURALIZATION_ROUTES = [
  '/guides/citizenship-test/',
  '/guides/naturalization-test-exemptions/'
];

function renderStateNaturalizationGuidesHtml(verticalKey, globalPagesDir) {
  if (String(verticalKey || '').trim().toLowerCase() !== 'uscis_medical') return '';
  const byRoute = new Map(
    loadGlobalPageSummaries(globalPagesDir).map((p) => [String(p.route || ''), p])
  );
  // Render only routes that actually built. If a guide is renamed or removed,
  // this section shrinks rather than emitting a link to a 404.
  const cards = USCIS_NATURALIZATION_ROUTES
    .map((route) => byRoute.get(route))
    .filter(Boolean)
    // Titles only: the two guide blurbs and the I-485 explainer were the same
    // 120 words on every state hub (Search Readiness q1, 24 Nov 2026).
    .map((g) => '<li><a href="' + escapeHtml(String(g.route)) + '">' + escapeHtml(String(g.title || 'Guide')) + '</a></li>')
    .join('');
  if (!cards) return '';
  return (
    '<section class="section state-naturalization-guides" data-state-naturalization-guides="true">' +
      '<h2>Is your case naturalization (Form N-400), not a green card?</h2>' +
      '<p class="muted">Form I-693 goes with a green card application; for naturalization, read these instead.</p>' +
      '<ul class="neutral-list">' + cards + '</ul>' +
    '</section>'
  );
}

const NO_RELATED_PAGES_ROUTES = new Set(['for-providers', 'request-assistance', 'methodology', 'about', 'contact', 'privacy', 'terms', 'disclaimer', 'editorial-policy', 'verification']);

function renderInternalDistributionZoneHtml(opts) {
  const kind = String((opts && opts.kind) || '').trim();
  const title = escapeHtml(String((opts && opts.title) || 'Priority surfaces'));
  const guideLinks = Array.isArray(opts && opts.guideLinks) ? opts.guideLinks : [];
  const cityLinks = Array.isArray(opts && opts.cityLinks) ? opts.cityLinks : [];
  const primaryLinks = Array.isArray(opts && opts.primaryLinks) ? opts.primaryLinks : [];
  const buildStamp = escapeHtml(String((opts && opts.buildIso) || BUILD_ISO));
  const deploymentLabel = buildStamp.slice(0, 10) || 'this deploy';

  const linkList = (items, attr) => {
    if (!items.length) return '';
    return '<ul ' + attr + '="true">' + items.map((item) => {
      const href = escapeHtml(String(item.href || '#'));
      const label = escapeHtml(String(item.label || item.href || 'Page'));
      const desc = stripHtmlTags(item.description || '');
      return '<li><a href="' + href + '">' + label + '</a>' + (desc ? ' <span class="muted">— ' + escapeHtml(desc) + '</span>' : '') + '</li>';
    }).join('') + '</ul>';
  };

  const priorityIntroByKind = {
    'home': 'Not sure where to begin? Start with one of these pages.',
    'guides-hub': 'Start with these guides if your question is not about one town.',
    'city-home': 'Once you have read the checklist, these pages go further.',
    'state-home': 'Use this state page to compare firms, work through a neutral evaluation checklist, and verify official licensing and discipline resources.'
  };
  const priorityPrimary = primaryLinks.length ? primaryLinks : guideLinks;

  const hiddenCityLinks = (cityLinks.length && kind !== 'city-home')
    ? '<div class="visually-hidden" aria-hidden="true" data-distribution-city-links="true">' + linkList(cityLinks, 'data-distribution-city-links-hidden') + '</div>'
    : '';

  return (
    '<section class="section distribution-priority decision-routing-block" data-distribution-priority-block="true" data-decision-routing-block="true" data-distribution-kind="' + escapeHtml(kind) + '">' +
    '<h2>Start here</h2>' +
    '<p class="muted">' + escapeHtml(priorityIntroByKind[kind] || 'Start with one of these pages.') + '</p>' +
    linkList(priorityPrimary, 'data-distribution-priority-links') +
    hiddenCityLinks +
    '</section>'
  );
}

function renderRecentlyRefreshedHtml(opts) {
  return '';
  const kind = String((opts && opts.kind) || '').trim();
  const guideLinks = Array.isArray(opts && opts.guideLinks) ? opts.guideLinks : [];
  const primaryLinks = Array.isArray(opts && opts.primaryLinks) ? opts.primaryLinks : [];
  const buildStamp = escapeHtml(String((opts && opts.buildIso) || BUILD_ISO));

  const linkList = (items, attr) => {
    if (!items.length) return '';
    return '<ul ' + attr + '="true">' + items.map((item) => {
      const href = escapeHtml(String(item.href || '#'));
      const label = escapeHtml(String(item.label || item.href || 'Page'));
      return '<li><a href="' + href + '" data-decision-anchor="true">' + label + '</a></li>';
    }).join('') + '</ul>';
  };

  const freshPrimary = (guideLinks.length ? guideLinks : primaryLinks).slice(0, 4);
  if (!freshPrimary.length) return '';

  return (
    '<section class="section distribution-fresh distribution-fresh--quiet" data-distribution-fresh-block="true" data-distribution-kind="' + escapeHtml(kind) + '" data-distribution-build="' + buildStamp + '">' +
    '<h3>Recently refreshed</h3>' +
    linkList(freshPrimary, 'data-distribution-fresh-links') +
    '</section>'
  );
}

function injectRecentlyRefreshedBlock(mainHtml, refreshHtml) {
  const marker = 'data-distribution-fresh-block="true"';
  if (!refreshHtml) return String(mainHtml || '');
  if (String(mainHtml || '').includes(marker)) return String(mainHtml || '');
  return String(mainHtml || '') + '\n' + refreshHtml;
}

function buildGuideDecisionGroups(route, globalPagesDir) {
  const currentRoute = String(route || '').replace(/^\/+|\/+$/g, '');
  const currentHref = currentRoute ? ('/' + currentRoute + '/') : '/';
  const all = loadGlobalPageSummaries(globalPagesDir).filter((g) => /^\/guides\/[^/]+\/$/.test(String(g.route || '')) && String(g.route || '') !== currentHref);
  const buckets = { start: [], cost: [], redflags: [], comparisons: [], questions: [], next: [], continued: [] };
  for (const g of all) {
    const source = [g.route, g.title, g.description].join(' ').toLowerCase();
    let key = 'continued';
    if (/(overview|how to choose|start|first 90 days|what to expect|candidate|where to begin)/.test(source)) key = 'start';
    else if (/(cost|pricing|fees|insurance|financing|fit|out-of-network)/.test(source)) key = 'cost';
    else if (/(red flag|red-flags|risk|safety|side effect|warning|mistake)/.test(source)) key = 'redflags';
    else if (/(vs|versus|comparison|compare|telehealth vs|injections vs|bridge|implant|extraction|children vs adults)/.test(source)) key = 'comparisons';
    else if (/(questions|what to ask|ask before|records to bring)/.test(source)) key = 'questions';
    else if (/(next step|what happens next|after an evaluation|after an accident|family planning|progress looks like)/.test(source)) key = 'next';
    buckets[key].push({ href: String(g.route || '#'), label: String(g.title || 'Guide') });
  }
  return [
    { heading: 'Start here first', items: buckets.start.slice(0, 5) },
    { heading: 'Cost / pricing / fit', items: buckets.cost.slice(0, 5) },
    { heading: 'Red flags and trust checks', items: buckets.redflags.slice(0, 5) },
    { heading: 'Comparisons and alternatives', items: buckets.comparisons.slice(0, 5) },
    { heading: 'Questions to ask', items: buckets.questions.slice(0, 5) },
    { heading: 'What to do next', items: buckets.next.slice(0, 5) },
    { heading: 'Continued learning and special cases', items: buckets.continued.slice(0, 5) }
  ].filter((group) => group.items && group.items.length);
}

function normalizeGuideSections(html) {
  let out = String(html || '');
  out = out.replace(/<section class="section guide-section" data-guide-section="true">\s*<h2 id="([^"]+)">([^<]+)<\/h2>\s*<\/section>\s*<section class="section guide-section" data-guide-section="true">\s*<h2>\2<\/h2>/gi,
    '<section class="section guide-section" data-guide-section="true"><h2 id="$1">$2</h2>');
  out = out.replace(/<section class="section guide-section" data-guide-section="true">\s*<h2 id="([^"]+)">([^<]+)<\/h2>\s*<\/section>/gi,
    '<section class="section guide-section" data-guide-section="true"><h2 id="$1">$2</h2></section>');
  out = out.replace(/(<section class="section guide-section" data-guide-section="true"><h2 id="([^"]+)">([^<]+)<\/h2><\/section>)\s*(<section class="section guide-section" data-guide-section="true">\s*<h2>\3<\/h2>)/gi,
    '$4');
  return out;
}

function renderGuideOpeningHtml(title) {
  const safeTitle = escapeHtml(String(title || 'This guide'));
  return (
    '<section class="section guide-opening-block answer-block" data-guide-opening="true">' +
    '<h2>What this guide is best for</h2>' +
    '<p data-guide-opening-direct="true"><strong>Direct answer:</strong> ' + safeTitle + ' is most useful when you need one decision path clarified before you contact anyone.</p>' +
    '<p class="answer-when" data-guide-opening-when="true"><strong>Best used when:</strong> the question is narrow enough that a city or state hub is too broad.</p>' +
    '</section>'
  );
}

// --- Answer shape -----------------------------------------------------------
//
// Every one of these pages opened with the heading "Short answer" and a lede
// that ran 30-odd words. Neither is what an answer engine looks for. It looks
// for the searcher's own question as a heading, and directly beneath it a span
// it can lift whole: long enough to stand on its own, short enough to quote, and
// free of pronouns that point at something outside the span.
//
// 40-60 words is the window that satisfies both ends of that. Below 40 the span
// is a fragment that needs the surrounding page to make sense; above 60 an
// extractor truncates it mid-clause, which reads as broken wherever it is
// quoted. The counter below is what keeps the templates inside that window as
// their market and vertical labels change length, and
// scripts/validation/answer_shape_contract.js fails the build if one drifts out.
// How a searcher names the thing this pack is about. Hoisted out of the city
// branch it used to live in so state hubs can put the same words in their
// heading; a state page asking "How do you compare local service options across
// Georgia?" would be asking a question nobody types.
const VERTICAL_LABELS = {
  dentistry: 'dentistry and dental-provider',
  neuro: 'neuropsychology and evaluation-provider',
  trt: 'TRT, peptide, IV therapy, and clinic',
  uscis: 'USCIS medical-exam and civil-surgeon',
  uscis_medical: 'USCIS medical-exam and civil-surgeon',
  pi: 'personal-injury lawyer',
  senior_living: 'assisted living and memory care'
};
function verticalLabelFor(verticalKey) {
  return VERTICAL_LABELS[String(verticalKey || '').toLowerCase()] || 'local service';
}

function countWords(text) {
  return String(text || '').replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Build the extractable answer span from sentences the page already carries.
 *
 * Sentences are taken in the order given - most specific first - and stop being
 * added as soon as the span reaches `min`, or before any sentence that would
 * push it past `max`. Nothing is generated to pad a short span: a page whose own
 * sentences cannot reach 40 words returns what it has and the contract reports
 * it, rather than being handed filler.
 */
function composeAnswerSpan(sentences, min = 40, max = 60) {
  const parts = [];
  let total = 0;
  // The span opens on a self-contained sentence, never "It is ..." (lib/answer_shape_seat.js).
  for (const raw of selfContainedFirst(sentences)) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const n = countWords(s);
    if (total && total + n > max) continue;
    parts.push(s);
    total += n;
    if (total >= min) break;
  }
  return parts.join(' ');
}

// Topic-fronted questions, deliberately. Dropping a curated topic into the
// middle of a sentence needs an article the topic does not carry - "What does
// USCIS medical document checklist require?" - and guessing one produces broken
// English on some guide in some pack. A bare noun phrase in front of a colon is
// grammatical whatever the topic is, and the clause after the colon is still the
// question a searcher types.
const GUIDE_QUESTION_SHAPES = {
  'pricing and comparison': (topic) => `${topic}: what does it cost, and what changes the price?`,
  'requirements and checklist planning': (topic) => `${topic}: what is actually required?`,
  'provider interview prep': (topic) => `${topic}: what should you ask before you book?`,
  'next-step planning': (topic) => `${topic}: what happens next?`,
  'high-level orientation': (topic) => `${topic}: what is it, and when does it matter?`,
  'red-flag screening': (topic) => `${topic}: what are the warning signs?`,
  'insurance and coverage': (topic) => `${topic}: what does insurance cover?`,
  'care-format comparison': (topic) => `${topic}: which format fits?`,
  'report and records expectations': (topic) => `${topic}: what should you expect to receive?`,
};

/**
 * The question a guide page answers, in the phrasing a searcher would use.
 *
 * The topic comes from the curated per-guide `heading` in
 * data/contracts/guide_enhancement_registry.json where one exists - a human
 * wrote those - and falls back to the page title. The question shape comes from
 * the guide's own route classification, which the renderer already derives.
 */
function guideQuestionHeading(route, title) {
  const entry = loadGuideEnhancementRegistry()[String(route || '')] || null;
  const topicRaw = String((entry && entry.heading) || title || '').trim();
  if (!topicRaw) return 'What should you know before you decide?';
  // A curated heading is a noun phrase ("Costs and timeframes"); a page title is
  // often a full sentence with a colon ("USCIS Medical Exam Costs and
  // Timeframes: General Information"). Take the part before the colon so the
  // question does not swallow the subtitle.
  const topic = topicRaw.split(/\s*[:—]\s*/)[0].replace(/\s*\|.*$/, '').trim();
  const label = inferGuideLabelFromRoute(route);
  const shape = GUIDE_QUESTION_SHAPES[label];
  return shape ? shape(topic) : `${topic}: what should you know before you decide?`;
}

function renderCitationSummaryZoneHtml(opts) {
  const kind = String((opts && opts.kind) || '').trim();
  if (!kind) return '';

  const title = escapeHtml(String((opts && opts.title) || 'This page'));
  const description = escapeHtml(String((opts && opts.description) || ''));
  const route = String((opts && opts.route) || '').trim();
  const hrefs = Object.assign({
    guides: '/guides/',
    faq: '/faq/',
    methodology: '/methodology/',
    requestAssistance: '/request-assistance/',
    nextSteps: '/next-steps/'
  }, (opts && opts.hrefs) || {});

  if (kind === 'city-home') {
    const marketLabel = escapeHtml(String((opts && opts.marketLabel) || 'this market'));
    const verticalLabel = escapeHtml(String((opts && opts.verticalLabel) || 'local services'));
    // The answer leads with what is true of this city (city_local_facts.js);
    // the generic comparison sentence is the fallback only. The three
    // paragraphs and the hidden key points that followed were the same on every
    // city page of a site (Search Readiness q1, 7 Nov 2026).
    const local = String((opts && opts.localAnswer) || '').trim();
    const keyPoints = Array.isArray(opts && opts.keyPoints) ? opts.keyPoints.filter(Boolean) : [];
    return (
      '<section class="section citation-summary answer-block" data-citation-summary="true" data-short-answer="true" data-citation-summary-type="city-home">' +
      '<h2 id="citation-summary">How do you compare ' + verticalLabel + ' options in ' + marketLabel + '?</h2>' +
      '<p data-citation-summary-lede="true" data-citation-summary-answer="true">' + (local || composeAnswerSpan([
        'When people compare ' + verticalLabel + ' options in <strong>' + marketLabel + '</strong>, four things narrow the field fastest, listed below.',
        'Convenience and price alone rarely settle the choice.',
        'Costs, timelines, and verification steps vary by market.',
        'Ask each provider about all four before you compare prices.'
      ])) + '</p>' +
      (local ? '' : '<ul data-citation-factors="true"><li>Fit for the specific situation</li><li>Verification that the provider is authorized to do the work</li><li>How clearly the process and paperwork are explained</li><li>What follow-up is included</li></ul>') +
      (keyPoints.length
        ? '<ul data-citation-key-points="true">' + keyPoints.map((k) => '<li>' + k + '</li>').join('') + '</ul>'
        : '<ul class="visually-hidden" data-citation-key-points="true"><li>Use an official verification source when licensing, credentials, or lookup requirements need to be confirmed.</li></ul>') +
      '<p class="muted" data-citation-routing-links="true">More: <a href="' + escapeHtml(hrefs.guides) + '">guides</a> · <a href="' + escapeHtml(hrefs.faq) + '">FAQ</a> · <a href="' + escapeHtml(hrefs.methodology) + '">methodology</a> · <a href="' + escapeHtml(hrefs.requestAssistance) + '">send a request</a>.</p>' +
      '</section>'
    );
  }


  if (kind === 'state-home') {
    // The state name is what a searcher types, not the page's full title
    // ("USCIS Exam Guides in Georgia — state hub"). Take it from the caller
    // where it is passed, and recover it from the title otherwise so the
    // heading is still a question rather than a label.
    const stateName = escapeHtml(String((opts && opts.stateName) || '').trim())
      || (title.split(/\s+in\s+/i)[1] || title).split(/\s*(?:&mdash;|—|-)\s*/)[0].trim();
    const stateVerticalLabel = escapeHtml(String((opts && opts.verticalLabel) || 'local service').trim());
    const stateLocal = String((opts && opts.localAnswer) || '').trim();
    if (stateLocal) {
      return (
        '<section class="section citation-summary answer-block" data-citation-summary="true" data-short-answer="true" data-citation-summary-type="state-home">' +
        '<h2 id="citation-summary">How do you compare ' + stateVerticalLabel + ' options across ' + stateName + '?</h2>' +
        '<p data-citation-summary-lede="true" data-citation-summary-answer="true">' + stateLocal + '</p>' +
        '</section>'
      );
    }
    return (
      '<section class="section citation-summary answer-block" data-citation-summary="true" data-short-answer="true" data-citation-summary-type="state-home">' +
      '<h2 id="citation-summary">How do you compare ' + stateVerticalLabel + ' options across ' + stateName + '?</h2>' +
      '<p data-citation-summary-lede="true" data-citation-summary-answer="true">' + composeAnswerSpan([
        'Across <strong>' + stateName + '</strong> the same comparison holds in every market: confirm the provider is licensed and authorized to do the work, check the official state or agency lookup rather than a directory listing, compare what a quoted price actually covers, and ask how long each step takes.',
        'Statewide rules set the floor; the local market sets the rest.',
        'Licensing and disciplinary history are worth reviewing before any of that.'
      ]) + '</p>' +
      '<p class="answer-when">Use the state layer to compare firms, review official resources, and evaluate licensing or disciplinary history; however, the right choice depends on your case and priorities.</p>' +
      '<p class="answer-boundary">This page is educational and is designed to help you evaluate statewide options before you decide what to do next.</p>' +
      '</section>'
    );
  }

  if (kind === 'guide-detail') {
    const guideLabel = escapeHtml(inferGuideLabelFromRoute(route));
    const guideEntry = loadGuideEnhancementRegistry()[String(route || '')] || null;
    const sourceAnswer = guideContent.answerFromSource(opts && opts.sourceHtml);
    const lede = composeAnswerSpan([
        guideEntry && guideEntry.definition ? escapeHtml(guideEntry.definition) : sourceAnswer || (guideEntry && guideEntry.best ? escapeHtml(guideEntry.best) : ''),
        guideEntry && guideEntry.key ? escapeHtml(guideEntry.key) : '',
        guideEntry && guideEntry.mistake ? 'The common mistake: ' + escapeHtml(guideEntry.mistake) : '',
        description,
        '<strong>' + title + '</strong> is a guide for ' + guideLabel + '.',
        'Use it when you have one question and a city or state page is too general.'
      ]);
    // Each curated sentence is printed once in the opening. The lede, the key
    // points and the opening FAQ all printed `mistake` (and the last two `good`),
    // so with the top module's row one sentence stood on the page four times and
    // the Monday sample read the guide as template filler (Search Readiness q1,
    // 17 Nov 2026: dentistryguides.com dental-implant-and-oral-surgery-cost,
    // "treating a figure from a lead-generation site as" x4).
    const printed = [lede];
    const once = (s) => {
      if (!s) return '';
      const e = escapeHtml(s);
      if (printed.some((h) => guideContent.alreadyPrinted(h, e))) return '';
      printed.push(e);
      return e;
    };
    const keyPoints = [guideEntry && guideEntry.good, guideEntry && guideEntry.mistake].map(once).filter(Boolean);
    return (
      '<section class="section citation-summary guide-opening-block answer-block" data-guide-opening="true" data-citation-summary="true" data-short-answer="true" data-citation-summary-type="guide-detail">' +
      '<h2 id="citation-summary">' + escapeHtml(guideQuestionHeading(route, String((opts && opts.title) || ''))) + '</h2>' +
      // The curated per-guide sentences in the enhancement registry are the
      // page's own answer, written by a human for this exact guide. Preferring
      // them over the generic template is what makes eight guide answers eight
      // different answers rather than one sentence with the title swapped in.
      '<p data-citation-summary-lede="true" data-citation-summary-answer="true">' + lede + '</p>' +
      '<p class="answer-when">' + (guideEntry && guideEntry.ask ? escapeHtml(guideEntry.ask) : guideContent.recommendationFromSource(opts && opts.sourceHtml)) + '</p>' +
      '<ul data-citation-key-points="true">' +
      keyPoints.map((s) => '<li>' + s + '</li>').join('') +
      '</ul>' +
      guideContent.openingFaqFromSource(opts && opts.sourceHtml, guideEntry, printed) +
      '<p data-citation-routing-links="true"><a href="' + escapeHtml(hrefs.guides) + '">Related guides</a> · <a href="/next-steps/">Next steps</a> · <a href="' + escapeHtml(hrefs.methodology) + '">Sources and method</a></p>' +
      '</section>'
    );
  }

  if (kind === 'guides-hub') {
    return (
      '<section class="section citation-summary answer-block" data-citation-summary="true" data-short-answer="true" data-citation-summary-type="guides-hub">' +
      '<h2 id="citation-summary">Which guide should you open first?</h2>' +
      '<p data-citation-summary-lede="true" data-citation-summary-answer="true">' + composeAnswerSpan([
        'Open the guide that matches whatever is still unsettled: cost, requirements, what documents to bring, what to ask a provider, or what happens after.',
        // The page title carries a " | Brand" suffix; a sentence should not.
        '<strong>' + title.replace(/\s*\|.*$/, '') + '</strong> lists those guides. Start here while your question is still broad.',
        'Each guide gives the comparison, the cautions, and the next step for its topic.'
      ]) + '</p>' +
      '<p class="answer-when">Most people use this page to narrow a broad topic into cost, red flags, questions to ask, requirements, or next steps, but the best next click depends on what still feels unclear.</p>' +
      '<p class="answer-tradeoff">This list is only a starting point; open the one guide closest to your question.</p>' +
      '<p class="answer-boundary">This page is educational and is designed to help you choose which guide to open next.</p>' +
      '<ul class="visually-hidden" data-citation-key-points="true">' +
      '<li>Use this page when the question is still broad and needs to be narrowed into a single guide.</li>' +
      '<li>Each guide covers pricing, trust, red flags, requirements, or next steps for its topic.</li>' +
      '<li>The FAQ and methodology pages explain definitions and how to read this site.</li>' +
      '</ul>' +
      '<p class="visually-hidden" data-citation-routing-links="true">More help: <a href="' + escapeHtml(hrefs.faq) + '">FAQ</a>, <a href="' + escapeHtml(hrefs.methodology) + '">methodology</a>, and <a href="' + escapeHtml(hrefs.requestAssistance) + '">send a request</a>.</p>' +
      '</section>'
    );
  }

  return '';
}



function outPathFor(city, route) {
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (!r) return path.join(OUT_DIR, city.slug, "index.html");
  return path.join(OUT_DIR, city.slug, r, "index.html");
}
function outPathForGlobal(route) {
  const r = (route || "").replace(/^\/+|\/+$/g, "");
  if (!r) return path.join(OUT_DIR, "index.html");
  return path.join(OUT_DIR, r, "index.html");
}

function build() {
  const site = readJson(SITE_PATH);
  const states = readJson(STATES_PATH);
const ALL_US_STATES = readJson(path.join(DATA_DIR, "us_states.json"));

  const ads = readJson(ADS_PATH);

  const pageSetFile = site.pageSetFile;
  if (!pageSetFile) {
    console.error("ERROR: data/site.json is missing pageSetFile. Run prepare/build with PAGE_SET_FILE set.");
    process.exit(1);
  }
  const pageSet = loadPageSet(pageSetFile);
  pageSet.__pageSetFile = pageSetFile;
  const verticalKey = deriveVerticalKey(pageSetFile);
  const retired = new Set((pageSet.legacyRedirects || []).map((r) => String(r.from).replace(/\/+$/, '')));
  const candidateDir = loadGlobalPagesDir(pageSet);
  const candidates = listJsonFiles(candidateDir).map(readJson);
  if (['trt', 'pi', 'dentistry', 'neuro', 'uscis_medical', 'senior_living'].includes(verticalKey)) guideContent.assertDistinctGuides(candidates);
  for (const candidate of candidates) {
    const candidateRoute = '/' + String(candidate.route || '').replace(/^\/+|\/+$/g, '');
    if (retired.has(candidateRoute)) throw new Error('Retired page source would be recreated: ' + candidateRoute);
  }
  for (const row of pageSet.legacyRedirects || []) {
    if (retired.has(String(row.to).replace(/\/+$/, ''))) throw new Error('Redirect chain: ' + row.from + ' -> ' + row.to);
  }
  // Fail before dist is cleared or any page is written.
  if (senior.isSeniorLiving(verticalKey)) seniorBinders.verifyPdfs();

  // City page feature toggles (future-proof): directory vs state lookup (mutually exclusive).
  pageSet.__cityFeatures = getCityFeatures(pageSet, verticalKey);
  pageSet.__verticalKey = verticalKey;


  const packSite = getPackSiteConfig(site.pageSetFile || process.env.PAGE_SET_FILE || pageSetFile || '');
  const brandName = String(site.brandName || packSite?.brandName || "Local Guides").trim();
  const siteUrl = String(site.siteUrl || packSite?.siteUrl || "").trim();
  if (!siteUrl || /placeholder-domain\.invalid/i.test(siteUrl)) {
    throw new Error(`Invalid siteUrl for pack ${site.pageSetFile || process.env.PAGE_SET_FILE || pageSetFile || 'unknown'}: ${siteUrl || '(empty)'}`);
  }
  const fanoutRecords = [];

  const cities = loadCities(pageSet, verticalKey).map((c) => {
    const st = states[c.state] || {};
    return {
      ...c,
      stateName: c.stateName || st.stateName || "",
      stateSlug: c.stateSlug || st.stateSlug || "",
      licenseLookupUrl: c.licenseLookupUrl || st.licenseLookupUrl || ""
    };
  });

  const globalPagesDir = loadGlobalPagesDir(pageSet);

  // Templates
  const baseTemplate = applySiteChromeToBase(fs.readFileSync(path.join(TEMPLATES_DIR, "base.html"), "utf8"), verticalKey, brandName, pageSet);
  const footerHtmlRaw = fs.readFileSync(path.join(TEMPLATES_DIR, "partials", "footer.html"), "utf8");
  const connectionBubbleTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, 'partials', 'connection_bubble.html'), 'utf8');
  const primaryConversionTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, 'partials', 'primary_conversion_cta.html'), 'utf8');
  const inlineConversionTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, 'partials', 'inline_conversion_cta.html'), 'utf8');
  const footerHtmlShared = footerHtmlRaw
    .replace(/%%CURRENT_YEAR%%/g, String(new Date().getFullYear()))
    .replace(/%%BRAND_NAME%%/g, escapeHtml(brandName))
    .replace(/%%PARENT_COMPANY%%/g, escapeHtml(PARENT_COMPANY))
    .replace(/%%CONTACT_EMAIL%%/g, escapeHtml(CONTACT_EMAIL))
    // PI (theaccidentguides.com): every page carries her R-LEAD-06 sentence, word for word
    // (pi_offer.PI_LISTING_DISCLOSURE; spry brain 1 Nov 2026, her call 27 Nov 2026);
    // scripts/validation/pi_trust_tone_contract.js checks it on the built pages.
    .replace("We do not guarantee outcomes and do not endorse providers.", isPersonalInjury(verticalKey) ? PI_NO_ENDORSE_LINE : "We do not guarantee outcomes and do not endorse providers.");
  // neuroevalguides: the 988 line on every page (lib/site_terms.js).
  const footerHtml = applySiteChromeToFooter(siteTerms.applyToFooter(senior.isSeniorLiving(verticalKey) ? senior.footerFor(footerHtmlShared) : footerHtmlShared, verticalKey), verticalKey, pageSet);
  if (/%%[A-Z_]+%%/.test(footerHtml)) throw new Error('footer.html has an unreplaced token: ' + footerHtml.match(/%%[A-Z_]+%%/)[0]);

  // Sponsors data (optional)
// Source of truth: data/sponsors/global.json and optional per-city files data/sponsors/<citySlug>.json
const sponsorsGlobalPath = path.join(DATA_DIR, "sponsors", "global.json");
const globalSponsorsByStack = fs.existsSync(sponsorsGlobalPath) ? readJson(sponsorsGlobalPath) : {};
function loadCitySponsorsByStack(citySlug) {
  const p = path.join(DATA_DIR, "sponsors", `${citySlug}.json`);
  const citySpecific = fs.existsSync(p) ? readJson(p) : {};
  return { ...globalSponsorsByStack, ...citySpecific };
}

// Listings per city (optional)
// Preferred structure: data/listings/<citySlug>.json ({ sponsor, listings }) or legacy array
// Back-compat: data/listings.json with { byCity: { slug: [...] } } or { slug: [...] }
const listingsByCity = {};
const sponsorByCity = {};
const listingsDir = path.join(DATA_DIR, "listings");
if (fs.existsSync(listingsDir)) {
  for (const f of fs.readdirSync(listingsDir)) {
    if (!f.endsWith(".json")) continue;
    const slug = f.replace(/\.json$/i, "");
    try {
      const raw = readJson(path.join(listingsDir, f));
      // New schema: { sponsor: {...}, listings: [...] }
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.listings)) {
        listingsByCity[slug] = raw.listings;
        sponsorByCity[slug] = raw.sponsor || {};
      } else {
        // Legacy schema: [...] (array of listings)
        listingsByCity[slug] = Array.isArray(raw) ? raw : [];
        sponsorByCity[slug] = {};
      }
    } catch (e) {
      throw new Error(`Failed to parse listings file: ${path.join(listingsDir, f)} (${e.message})`);
    }
  }
}
const listingsPath = path.join(DATA_DIR, "listings.json");
if (fs.existsSync(listingsPath)) {
  const legacy = readJson(listingsPath);
  const legacyByCity = legacy && legacy.byCity ? legacy.byCity : legacy;
  if (legacyByCity && typeof legacyByCity === "object") {
    for (const [slug, arr] of Object.entries(legacyByCity)) {
      if (!listingsByCity[slug]) listingsByCity[slug] = Array.isArray(arr) ? arr : [];
    }
  }
}

// Optional: sponsor object for next-steps without requiring a listings directory.
// If present, place it at data/sponsors/<citySlug>.json under key "nextStepsSponsor".
function loadNextStepsSponsor(citySlug) {
  // Priority 1: listings sponsor (PI or any vertical using data/listings/<city>.json)
  if (sponsorByCity && sponsorByCity[citySlug]) return sponsorByCity[citySlug];

  // Priority 2: explicit sponsor object in data/sponsors/<city>.json
  try {
    const p = path.join(DATA_DIR, 'sponsors', `${citySlug}.json`);
    if (!fs.existsSync(p)) return {};
    const raw = readJson(p);
    if (raw && typeof raw === 'object' && raw.nextStepsSponsor && typeof raw.nextStepsSponsor === 'object') {
      return raw.nextStepsSponsor;
    }
  } catch (e) {
    // ignore
  }
  return {};
}

// Clean dist

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  // The last pack's staff files must not satisfy this pack's checks.
  fs.rmSync(path.join(REPO_ROOT, "dist-ops"), { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Copy assets (static)
  const assetsSrc = path.join(REPO_ROOT, "assets");
  const assetsDst = path.join(OUT_DIR, "assets");
  fs.cpSync(assetsSrc, assetsDst, { recursive: true });
  if (senior.isSeniorLiving(verticalKey)) { senior.copySeatFile(OUT_DIR); senior.publishFacilities(OUT_DIR); }
  // Copy sponsor assets into public assets/sponsors/<slug>/
  require("./helpers/sponsor_catalog").publishSponsorAssets(
    path.join(DATA_DIR, "sponsor_intake", "sponsors"),
    path.join(assetsDst, "sponsors")
  );
  // Build global pages
  // Global pages are industry-agnostic by default. Packs may override only selected routes
  // (home/faq/methodology + guides_*), while core policy pages remain shared.
  const baseGlobalPagesDir = path.join(DATA_DIR, 'global_pages');
  const packGlobalPagesDir = globalPagesDir;

  const sharedRoutes = new Set([
    'about',
    'contact',
    'disclaimer',
    'editorial-policy',
    'privacy',
    'terms',
    'for-providers'
  ]);

  let marketsStatusListHtml = buildMarketsStatusListHtml(cities);

  function buildStatesStatusListHtml(statesObj) {
    const entries = Object.entries(statesObj || {});
    entries.sort((a,b)=>String((a[1]||{}).stateName||a[0]).localeCompare(String((b[1]||{}).stateName||b[0])));
    const cards = entries.map(([abbr, st])=>{
      const name = String((st||{}).stateName||abbr);
      return (
        '<div class="card">' +
        '<h3 style="margin:0 0 6px 0"><a href="/' + stateRoute(abbr) + '/">' + escapeHtml(name) + '</a></h3>' +
        '<p class="muted" style="margin:0">State hub</p>' +
        '</div>'
      );
    }).join("\n");

    return '<div class="grid" data-markets-status-list="states">' + cards + '</div>';
  }

  if (isPersonalInjury(verticalKey)) {
    marketsStatusListHtml = buildStatesStatusListHtml(ALL_US_STATES);
  } else {
    const coveredStates = {};
    cities.forEach((c) => {
      const ab = String(c.state || '').toUpperCase();
      if (!ab) return;
      const canonical = (ALL_US_STATES && ALL_US_STATES[ab] && ALL_US_STATES[ab].stateName) || '';
      coveredStates[ab] = { stateName: String(c.stateName || canonical || ab) };
    });
    // State hubs kept as 301 targets for folded city pages are listed too (see the state-hub loop).
    for (const row of (Array.isArray(pageSet.legacyRedirects) ? pageSet.legacyRedirects : [])) {
      const abbr = stateAbbrFromRoute(row?.to);
      if (abbr && !coveredStates[abbr]) coveredStates[abbr] = { stateName: String(ALL_US_STATES[abbr] || abbr) };
    }
    marketsStatusListHtml = buildStatesStatusListHtml(coveredStates);
  }

  function loadPagesFromDir(dirPath) {
    return listJsonFiles(dirPath).map(readJson);
  }

  const basePages = loadPagesFromDir(baseGlobalPagesDir);
  const packPages = (packGlobalPagesDir && packGlobalPagesDir !== baseGlobalPagesDir) ? loadPagesFromDir(packGlobalPagesDir) : [];

  // Hybrid guide discovery (pack-only):
  // - Taxonomy is canonical when present (pageSet.guides)
  // - Auto-discovery fills missing items only (never deletes)
  // - IMPORTANT: Do NOT scan base data/global_pages for guides.
  function normalizeGuideRoute(r) {
    var s = String(r || "").trim();
    if (!s) return "";
    if (!s.startsWith("/")) s = "/" + s;
    if (!s.endsWith("/")) s = s + "/";
    return s;
  }
  function discoverGuidesFromPackPages(pages) {
    var out = [];
    var seen = new Set();
    for (const gp of (pages || [])) {
      var rawRoute = (gp && gp.route) ? String(gp.route) : "";
      var route = rawRoute.replace(/^\/+|\/+$/g, "");
      if (!route) continue;
      if (route === "guides") continue; // hub page
      if (!route.startsWith("guides/")) continue;
      var href = normalizeGuideRoute(route);
      if (!href) continue;
      if (seen.has(href)) continue;
      seen.add(href);
      out.push({
        route: href,
        title: String(gp.title || "").trim() || href,
        description: String(gp.description || "").trim()
      });
    }
    return out;
  }
  function mergeGuidesHybrid(taxonomyGuides, discoveredGuides) {
    var out = [];
    var seen = new Set();

    function addOne(g) {
      if (!g) return;
      var href = normalizeGuideRoute(g.route);
      if (!href) return;
      if (seen.has(href)) return;
      seen.add(href);
      out.push({
        route: href,
        title: String(g.title || "").trim() || href,
        description: String(g.description || "").trim()
      });
    }

    if (Array.isArray(taxonomyGuides)) {
      for (const g of taxonomyGuides) addOne(g);
    }
    if (Array.isArray(discoveredGuides)) {
      for (const g of discoveredGuides) addOne(g);
    }
    return out;
  }

  const discoveredGuides = discoverGuidesFromPackPages(packPages);
  pageSet.guides = mergeGuidesHybrid(pageSet.guides, discoveredGuides);

  // Route map: base first, then pack overrides where allowed
  const byRoute = new Map();
  for (const gp of basePages) {
    const r = (gp.route || '').replace(/^\/+|\/+$/g, '');
    byRoute.set(r, gp);
  }
  for (const gp of packPages) {
    const r = (gp.route || '').replace(/^\/+|\/+$/g, '');
    // The senior-living site keeps its own /for-providers/ (listing help, no
    // sales), /about/ (who reads a request) and /privacy/ (what it stores).
    if (sharedRoutes.has(r) && !(['for-providers', 'about', 'privacy'].includes(r) && senior.isSeniorLiving(verticalKey))) continue;
    byRoute.set(r, gp);
  }

  const globalPages = Array.from(byRoute.values());

  for (const sharedGp of globalPages) {
    const route = (sharedGp.route || '').replace(/^\/+|\/+$/g, '');
    // /admin/ is the owner's sales sheet (which places are sold, and to whom). These are static
    // files with no human sign-in, so it is not published: retired, not deleted
    // (data/global_pages/admin.json and its builders stay). admin_page_contract holds it out.
    if (/^admin(\/|$)/i.test(route)) continue;
    // The PI site's offer to law firms is statewide, per firm, and never exclusive (scripts/lib/pi_offer.js).
    const gp = route === 'for-providers' && String(verticalKey || '').toLowerCase() === 'pi' ? piOffer.applyToForProvidersPage(sharedGp) : sharedGp;
    const html = renderGlobalPage(
      baseTemplate,
      footerHtml,
      connectionBubbleTemplate,
      primaryConversionTemplate,
      inlineConversionTemplate,
      gp,
      siteUrl,
      brandName,
      pageSet,
      globalSponsorsByStack,
      marketsStatusListHtml,
      ads,
      verticalKey
    );
    writeFileEnsured(outPathForGlobal(route), trtAffiliates.applyToPageHtml(seatAnswerShape(html, route), { verticalKey, kind: 'global', route }));
    fanoutRecords.push(fanout.buildFanoutCluster({
      verticalKey,
      pageKind: fanout.classifyPageKind({ route: route ? ('/' + route + '/') : '/' }),
      route: route ? ('/' + route + '/') : '/',
      title: String(gp.title || '').split('%%BRAND_NAME%%').join(brandName),
      description: String(gp.description || '')
    }, pageSet));
  }

  // Build city pages
  for (const city of cities) {
    const cityListings = listingsByCity ? (listingsByCity[city.slug] || []) : [];
    for (const p of (pageSet.pages || [])) {
      const route = applyCityTokens(p.route || "", city).replace(/^\/+|\/+$/g, "");

      // --- A1: Remove redundant /orphan city page families ---
      // City hubs already contain the FAQ accordion + Guides block, and PI hubs contain directory-like zones.
      // We do NOT emit separate:
      // - /<city>/faq/
      // - /<city>/guides/
      // - /<city>/directory/
      // This prevents orphan pages and ensures the canonical city hub is the single entrypoint.
      if (route === 'faq' || route === 'guides' || route === 'directory') {
        continue;
      }

      if (route === 'directory' && !(pageSet.__cityFeatures && pageSet.__cityFeatures.directory)) {
        continue;
      }
      const cityData = (loadNextStepsSponsor(city.slug) || {});
      if (route === 'next-steps' && !shouldRenderDeterministicNextSteps(pageSet, { pageType: 'city', route: '/' + (cityData.city_slug || cityData.slug || city.slug) + '/' })) {
        continue;
      }

      const html = renderPage(
        baseTemplate,
        footerHtml,
        connectionBubbleTemplate,
        primaryConversionTemplate,
        inlineConversionTemplate,
        p,
        city,
        siteUrl,
        brandName,
        pageSet,
        loadCitySponsorsByStack(city.slug),
        loadNextStepsSponsor(city.slug) || {},
        cityListings,
        ads,
        verticalKey
      );
      writeFileEnsured(outPathFor(city, route), trtAffiliates.applyToPageHtml(seatAnswerShape(html, route), { verticalKey, kind: 'city', route, citySlug: city.slug }));
      fanoutRecords.push(fanout.buildFanoutCluster({
        verticalKey,
        pageKind: 'city',
        route: route ? `/${city.slug}/${route}/` : `/${city.slug}/`,
        title: applyCityTokens(p.title, city).split('%%MARKET_LABEL%%').join(city.marketLabel),
        marketLabel: city.marketLabel
      }, pageSet));
    }
  }



  if (!isPersonalInjury(verticalKey)) {
    function outPathForState(abbr) {
      return path.join(OUT_DIR, stateRoute(abbr), 'index.html');
    }
    const stateMap = new Map();
    for (const city of cities) {
      const ab = String(city.state || '').toUpperCase();
      if (!ab) continue;
      if (!stateMap.has(ab)) stateMap.set(ab, { abbr: ab, name: String(city.stateName || ALL_US_STATES[ab] || ab), cities: [] });
      stateMap.get(ab).cities.push(city);
    }
    // A state a folded city page 301s to keeps its hub even with no researched
    // city left in it (dentistry, 26 Oct 2026: unresearched placeholder cities
    // were folded into /states/<ST>/). The redirect target must stay a page.
    for (const row of (Array.isArray(pageSet.legacyRedirects) ? pageSet.legacyRedirects : [])) {
      const abbr = stateAbbrFromRoute(row?.to);
      if (abbr && !stateMap.has(abbr)) stateMap.set(abbr, { abbr, name: String(ALL_US_STATES[abbr] || abbr), cities: [] });
    }
    function renderGenericStatePageHtml(stateInfo) {
      const ab = String(stateInfo.abbr || '').toUpperCase();
      const stateName = String(stateInfo.name || ALL_US_STATES[ab] || ab);
      const stateStrength = searchBlocks.stateHubStrengthening(siteUrl, pageSet, ab, stateName);
      const title = stateStrength ? stateStrength.title : brandName + ' in ' + stateName + ' — state hub';
      const headTitle = brandedTitle((stateStrength && stateStrength.meta_title) || title, siteUrl, brandName);
      const description = 'Use this state hub to narrow into covered cities, provider examples, official verification resources, and next steps in ' + stateName + '.';
      const cityLinks = stateInfo.cities.slice().sort((a,b)=>String(a.marketLabel||a.slug).localeCompare(String(b.marketLabel||b.slug))).map((c) => ({ href: '/' + c.slug + '/', label: c.linkLabel || c.marketLabel || c.slug }));
      const stateFacts = cityLocalFacts.forState(verticalKey, ab, stateName, stateInfo.cities);
      const stateLead = renderCitationSummaryZoneHtml({ kind: 'state-home', title, description, stateName, verticalLabel: verticalLabelFor(verticalKey), localAnswer: stateFacts ? stateFacts.answer : '', hrefs: { guides: '/guides/', faq: '/faq/', methodology: '/methodology/' } }) + (stateFacts ? stateFacts.html : '');
      // A state hub carries what is true of that state and nothing every hub
      // prints: the four national guide titles, the "lighter support path" links
      // and the hero's routing sentence were the same on all 50 and are in the
      // site nav already (Search Readiness q1, 24 Nov 2026: uscisexam NH/NC/KS,
      // neuroevalguides MT/MA, hormonesivhair KY/NJ/NE more than half identical).
      // cross_page_similarity_contract.js now measures every pair of state hubs.
      // selectPriorityGuideSummaries fills four fixed topical buckets - cost,
      // questions, red-flags, after - so a state page can only ever surface the
      // four medical-exam guides that match them. The naturalization cluster
      // (N-400, the civics test, the exemptions, N-648, the interview) matches
      // none of those buckets, and was reachable only from inside /guides/.
      // The 56-city x 50-state geo fan-out is the one mechanism on this domain
      // with a measured citation return; a cluster the fan-out does not link is
      // outside it. This routes into it without changing the shared selector.
      const naturalizationStateGuides = renderStateNaturalizationGuidesHtml(verticalKey, globalPagesDir);
      let mainHtml = (
        (isStarterTrainingPack(pageSet) ? renderTrainingBannerHtml('Sandbox state page. Use this to practice state-level audits and city coverage checks.') : '') +
        '<section class="hero" data-state-hero="true"><p class="kicker">' + escapeHtml(brandName) + ' · State hub</p><h1>' + escapeHtml(stateStrength ? stateStrength.h1 : brandName + ' in ' + stateName) + '</h1></section>' +
        searchBlocks.renderStateStrengtheningHtml(stateStrength) +
        '%%AD:state_hub_top%%' +
        stateLead +
        searchBlocks.renderAudienceBlockHtml(siteUrl, verticalKey, ab, stateName) +
        '%%PRIMARY_CTA%%' +
        '%%AD:state_hub_mid%%' +
        renderStateAuthorityBlockHtml(stateName, cityLinks.length, verticalKey) +
        renderStateCityGridHtml(stateName, cityLinks) +
        renderRequestCitySectionHtml(brandName, stateName) +
        naturalizationStateGuides +
        '%%MID_NEXT_STEPS%%'
      );
      mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
        pageType: 'state-primary', src: '/' + stateRoute(ab) + '/', marketLabel: stateName, intentType: 'direct_match', buttonSource: 'primary_cta'
      });
      mainHtml = injectInlineConversionCta(mainHtml, inlineConversionTemplate, verticalKey, {
        pageType: 'state-inline', src: '/' + stateRoute(ab) + '/', marketLabel: stateName, intentType: 'decision_hub', buttonSource: 'inline_conversion_cta'
      });
      const stateFanoutCluster = fanout.buildFanoutCluster({ verticalKey, pageKind: 'state', route: '/' + stateRoute(ab) + '/', title, stateName }, pageSet);
      const stateFanoutHtml = fanout.renderFanoutClusterHtml(stateFanoutCluster);
      if (stateFanoutHtml && !mainHtml.includes('data-fanout-query-cluster="true"')) mainHtml += '\n' + stateFanoutHtml;
      const connectionBubbleHtml = shouldRenderConnectionBubble({ pageKind: 'state', route: stateRoute(ab) }) ? renderConnectionBubbleHtml(connectionBubbleTemplate, verticalKey, { src: '/' + stateRoute(ab) + '/' }) : '';
      let mapped = replaceAll(baseTemplate, {
        '%%TITLE%%': headTitle,
        '%%DESCRIPTION%%': description,
        '%%DATA_CITY%%': 'state-' + ab,
        '%%SLUG%%': stateRoute(ab),
        '%%MARKET_LABEL%%': escapeHtml(stateName),
        '%%MARKET_NAV%%': '<a href="/">Home</a> · <a href="/' + stateRoute(ab) + '/">' + escapeHtml(stateName) + '</a>',
        '%%MAIN_HTML%%': mainHtml,
        '%%INLINE_SCRIPTS%%': '',
        '%%CANONICAL%%': buildCanonicalGlobal(siteUrl, stateRoute(ab)),
        '%%HEAD_META%%': renderHeadMeta({ pageType: 'state-home', title: headTitle, description, canonical: buildCanonicalGlobal(siteUrl, stateRoute(ab)), brandName, section: 'State hub', keywords: [verticalKey, stateName, 'state hub'] }),
        '%%HEAD_JSON_LD%%': searchBlocks.mergeFaqIntoJsonLd(renderHeadJsonLdGlobal(siteUrl, brandName, stateRoute(ab), headTitle, description, pageSet), stateStrength && { search_strengthening: stateStrength }),
        '%%FOOTER%%': footerHtml,
        '%%CONNECTION_BUBBLE%%': connectionBubbleHtml,
        '%%BRAND_NAME%%': escapeHtml(brandName),
        '%%OPTIONAL_TOP_NAV%%': ''
      });
      mapped = injectAdPlacements(mapped, ads, { verticalKey, stateAbbr: ab, pageType: 'state' });
      mapped = applyExplicitSponsorSurfaceOverrides(mapped, { pageKind: 'state', route: stateRoute(ab), verticalKey, stateAbbr: ab });
      mapped = reorderMainSections(mapped, 'state');
      return mapped;
    }
    for (const stateInfo of Array.from(stateMap.values()).sort((a,b)=>String(a.name).localeCompare(String(b.name)))) {
      const html = renderGenericStatePageHtml(stateInfo);
      writeFileEnsured(outPathForState(stateInfo.abbr), html);
      fanoutRecords.push(fanout.buildFanoutCluster({ verticalKey, pageKind: 'state', route: '/' + stateRoute(stateInfo.abbr) + '/', title: brandName + ' in ' + stateInfo.name + ' — state hub', stateName: stateInfo.name }, pageSet));
    }
  }

  // PI: build 50 state hub pages + optional /personal-injury/ hub
  if (isPersonalInjury(verticalKey)) {
    const disciplineLinksPath = path.join(DATA_DIR, 'pi_state_disciplinary_links.json');
    const disciplineLinks = fs.existsSync(disciplineLinksPath) ? readJson(disciplineLinksPath) : {};

    function outPathForPiState(abbr) {
      return path.join(OUT_DIR, stateRoute(abbr), 'index.html');
    }

    function outPathForPiStateNextSteps(abbr) {
      // Same predicate the CTA href is gated on. If this branch ever stops
      // writing these pages, packBuildsStateNextStepsPages must stop returning
      // true for the pack, or the state CTA becomes a 404 again.
      if (!packBuildsStateNextStepsPages(verticalKey)) {
        throw new Error('build_city_sites: state next-steps pages written for a pack packBuildsStateNextStepsPages() says does not build them: ' + verticalKey);
      }
      return path.join(OUT_DIR, stateRoute(abbr, 'next-steps'), 'index.html');
    }

    // Select a sponsor for a PI state by choosing the first live sponsor from any city in that state.
    // This supports sponsor-driven next-steps on state pages with no new data requirements.
    function selectPiStateSponsor(stateAbbr) {
      const ab = String(stateAbbr).toUpperCase();

      // Priority 0 (PI state buyout): explicit state sponsor file, if present and LIVE.
      try {
        const p = path.join(DATA_DIR, 'state_sponsors', `${ab.toLowerCase()}.json`);
        if (fs.existsSync(p)) {
          const s0 = readJson(p) || {};
          if (sponsorship.isSponsorLive(s0)) return s0;
        }
      } catch (_) {
        // ignore
      }

      const cityRows = cities.filter(c => String(c.state).toUpperCase() == ab);
      for (const c of cityRows) {
        const s = loadNextStepsSponsor(c.slug) || {};
        if (sponsorship.isSponsorLive(s)) return s;
      }
      return {};
    }

    function renderPiStateNextStepsPageHtml(stateAbbr, sponsorObj) {
      const ab = String(stateAbbr).toUpperCase();
      const st = states[ab] || {};
      const stateName = String(st.stateName || ALL_US_STATES[ab] || ab);
      const title = 'Next steps — ' + stateName + ' personal injury';
      const headTitle = brandedTitle('Next Steps: ' + stateName, siteUrl, brandName);
      const description = 'Next steps for a personal injury claim in ' + stateName + ': a preparation checklist, the questions to ask a lawyer first, and a sponsor contact route.';
      const stateFacts = cityLocalFacts.piState(ab, stateName, new Set(cities.map((c) => String(c.slug || '')).filter((slug) => slug && !isFoldedRoute(slug))));

      const mainHtml = (isStarterTrainingPack(pageSet) ? renderTrainingBannerHtml('Sandbox next-steps page. Use this to practice conversion-flow audits.') : '') + renderDedicatedNextStepsHubHtml({
        marketLabel: stateName,
        pageTitle: title,
        compareHref: '/guides/?intent=decision_hub&button=next_steps_page_compare&vertical=pi&page_kind=next_steps&page_slug=states-' + String(ab).toLowerCase() + '-next-steps&market=' + String(ab).toLowerCase(),
        toolsHref: '/faq/?intent=self_serve&button=next_steps_page_tools&vertical=pi&page_kind=next_steps&page_slug=states-' + String(ab).toLowerCase() + '-next-steps&market=' + String(ab).toLowerCase(),
        requestAssistanceHtml: extractRequestAssistanceHtml(pageSet, 'pi'),
        sponsorRouting: getSponsorRoutingForContext({ pageKind: 'state', route: stateRoute(ab, 'next-steps'), verticalKey: 'pi', stateAbbr: ab }),
        // The state's own FARS figures and attorney lookup (Search Readiness q1,
        // 10 Nov 2026): without them the 50 pages were one page with 50 names.
        localDefinition: stateFacts ? stateFacts.answer : '',
        localLead: stateFacts ? stateFacts.lead : '',
        localHtml: stateFacts ? stateFacts.html : ''
      });

      const mapped = replaceAll(baseTemplate, {
        '%%TITLE%%': headTitle,
        '%%DESCRIPTION%%': description,
        '%%DATA_CITY%%': 'state-' + ab,
        '%%SLUG%%': stateRoute(ab, 'next-steps'),
        '%%MARKET_LABEL%%': escapeHtml(stateName),
        '%%MARKET_NAV%%': '<a href="/">Home</a> · <a href="/' + stateRoute(ab) + '/">' + escapeHtml(stateName) + '</a> · <span>Next steps</span>',
        '%%MAIN_HTML%%': mainHtml,
        '%%INLINE_SCRIPTS%%': '',
        '%%CANONICAL%%': buildCanonicalGlobal(siteUrl, stateRoute(ab, 'next-steps')),
        '%%HEAD_META%%': renderHeadMeta({ pageType: 'state-next-steps', title: headTitle, description, canonical: buildCanonicalGlobal(siteUrl, stateRoute(ab, 'next-steps')), brandName, section: 'State next steps', keywords: ['state next steps', stateName, 'personal injury'] }),
        // Was ''. A page that ships an empty JSON-LD slot has no Organization,
        // no WebPage and no BreadcrumbList, which is Search Readiness items c1
        // and c2 failing on every /states/<ST>/next-steps/ page at once
        // (theaccidentguides.com, 25 Oct 2026). The state hub one branch up
        // already renders the global block for its own route; this is the same
        // call for this route, so the two pages cannot drift apart again.
        '%%HEAD_JSON_LD%%': renderHeadJsonLdGlobal(siteUrl, brandName, stateRoute(ab, 'next-steps'), title, description, pageSet),
        '%%FOOTER%%': footerHtml,
        '%%CONNECTION_BUBBLE%%': '',
        '%%BRAND_NAME%%': escapeHtml(brandName),
        '%%OPTIONAL_TOP_NAV%%': (isPersonalInjury(verticalKey) ? '<a href="/personal-injury/">Personal Injury</a>' : '')
      });
      // Last-mile safety: ensure footer disclosure exists on every page.
  // Some regressions have produced city pages without the shared footer injection.
  let out = mapped;
  out = reorderMainSections(out, 'state');
  if (!hasSharedFooter(out)) {
    // Inject footerHtml immediately before </body> if missing.
    out = out.replace(/<\/body>/i, "\n" + footerHtml + "\n</body>");
  }
  return out;
    }

    function renderPiStatePageHtml(stateAbbr) {
      const ab = String(stateAbbr).toUpperCase();
      const st = states[ab] || {};
      const stateName = String(
        (ALL_US_STATES && (ALL_US_STATES[ab].name || ALL_US_STATES[ab])) ||
        st.stateName ||
        ab
      );
      // A state hub in a strengthened demand family (search_intelligence/demand_families.js)
      // takes the pack's search_strengthening.state_hub: title, H1, top section, FAQ.
      const stateStrength = searchBlocks.stateHubStrengthening(siteUrl, pageSet, ab, stateName);
      const title = stateStrength ? stateStrength.title : 'Personal Injury Lawyers in ' + stateName + ': State Guide';
      const headTitle = brandedTitle('Injury Lawyers: ' + stateName, siteUrl, brandName);
      const description = 'Use this state guide to compare firms, check official resources, and understand what to look for before contacting a personal injury lawyer in ' + stateName + '.';

      const cityRows = cities.filter(c => String(c.state).toUpperCase() == ab);
      const cityLinks = cityRows.map((c) => ({ href: '/' + String(c.slug || '').replace(/^\/+|\/+$/g, '') + '/', label: String(c.city || c.marketLabel || c.slug || '').split(',')[0].trim() || String(c.marketLabel || c.slug || 'City') }));
      let listingsAgg = [];
      const stateFirmPath = path.join(DATA_DIR, 'pi_state_firms', String(ab).toLowerCase() + '.json');
      if (fs.existsSync(stateFirmPath)) {
        const stateFirmData = readJson(stateFirmPath) || {};
        const firms = Array.isArray(stateFirmData.firms) ? stateFirmData.firms : [];
        listingsAgg = firms.map((it) => ({ ...it, __marketLabel: String(it.city_label || '').trim() }));
      } else {
        const seenFirm = new Set();
        for (const c of cityRows) {
          const arr = (listingsByCity && listingsByCity[c.slug]) ? listingsByCity[c.slug] : [];
          for (const it of (Array.isArray(arr) ? arr : [])) {
            const key = String((it && (it.firm_name || it.name)) || '').trim().toLowerCase();
            if (!key) continue;
            if (seenFirm.has(key)) continue;
            seenFirm.add(key);
            listingsAgg.push({ ...it, __marketLabel: c.marketLabel, __citySlug: c.slug });
          }
        }
      }

      listingsAgg.sort((a, b) => {
        const an = String((a && (a.firm_name || a.name)) || '').toLowerCase();
        const bn = String((b && (b.firm_name || b.name)) || '').toLowerCase();
        return an.localeCompare(bn);
      });

      // Name and city only. A "Listed in this state directory" line under every
      // card put the same 8-word phrase on Utah's hub four times (Search
      // Readiness q1, 24 Nov 2026: theaccidentguides.com/states/UT/).
      const directoryCards = listingsAgg.slice(0, 40).map(it => {
        const name = String((it.firm_name || it.name || '')).trim();
        const loc = String(it.__marketLabel || '').trim();
        return (
          '<div class="card">' +
          '<h3 style="margin:0 0 6px 0">' + escapeHtml(name) + '</h3>' +
          (loc ? ('<p class="muted" style="margin:0">' + escapeHtml(loc) + '</p>') : '') +
          '</div>'
        );
      }).join("\n");

      // The state's own FARS census (the same facts its /next-steps/ page
      // carries): what only this state can say, in place of the fee and
      // checklist answers all 50 hubs printed, which the national guides own.
      const stateFacts = cityLocalFacts.piState(ab, stateName, new Set(cities.map((c) => String(c.slug || '')).filter((slug) => slug && !isFoldedRoute(slug))));
      const disciplineUrl = disciplineLinks[ab] ? String(disciplineLinks[ab]) : '';
      const stateFaqItems = [
        ...((stateFacts && stateFacts.faq) || []),
        {
          q: `How do I check a lawyer's licence and discipline in ${String(stateName)}?`,
          a: `Look the lawyer up in the official ${String(stateName)} licensing and discipline lookup linked on this page; it shows current status and any public discipline. Fees and what to ask a firm are in the personal injury guides.`
        }
      ];
      const stateFaqAccordion = (
        '<details class="accordion" id="state-faq">' +
        '<summary>FAQs <span class="accordion-meta">Optional quick answers</span></summary>' +
        '<div class="accordion-panel">' +
        '<div class="faq-accordion" data-faq-accordion="state">' + renderFaqCardsHtml(stateFaqItems) + '</div>' +
        '</div>' +
        '</details>'
      );
      // State directories own local listings and verification; the national guides
      // own the shared fee/checklist advice. Repeating that advice in several
      // blocks made unrelated states more than half identical (q1, Nov 2026).
      let mainHtml = (
        '<section class="hero" data-state-hero="true" data-pi-state-page="true">' +
        '<p class="kicker">' + escapeHtml(brandName) + '</p><h1>' + escapeHtml(stateStrength ? stateStrength.h1 : stateName + ' personal injury guide') + '</h1>' +
        '<p data-state-definition="true">' + (stateFacts && stateFacts.answer ? stateFacts.answer : 'This is the ' + escapeHtml(stateName) +
        ' directory for personal injury lawyers. It brings together firms listed in ' + escapeHtml(stateName) +
        ', covered cities and the state licensing lookup. Listings are alphabetical, not recommendations; use the official record to check a lawyer before discussing your case or signing an agreement.') + '</p></section>' +
        searchBlocks.renderStateStrengtheningHtml(stateStrength) +
        '%%AD:pi_state_top%%' +
        '<section class="section state-authority-block" data-state-authority-block="true" data-state-authority-dominance="true" data-state-authority-strength="true">' +
        '<h2>Where can you verify a lawyer in ' + escapeHtml(stateName) + '?</h2>' +
        '<p data-disciplinary-lookup="true"><a href="' + escapeHtml(disciplineUrl) + '" rel="nofollow">Official ' + escapeHtml(stateName) + ' licensing and discipline lookup</a></p></section>' +
        (stateFacts && stateFacts.html ? '<section class="section" data-pi-state-fars="true">' + stateFacts.html + '</section>' : '') +
        '<section class="section answer-block" data-pi-best-lawyer-answer="true" data-pi-how-to-choose="true" data-citation-summary-type="state-home">' +
        '<h2>How should you compare ' + escapeHtml(stateName) + ' firms?</h2>' +
        '<ol class="neutral-list"><li>Check the license first.</li><li>Then compare <a href="/guides/personal-injury-fees-explained/">written fees</a>.</li><li>Compare <a href="/guides/questions-to-ask-a-personal-injury-lawyer/">who handles the case</a>.</li></ol><p>No firm is ranked or endorsed.</p></section>' +
        renderStateCityGridHtml(stateName, cityLinks) +
        '%%AD:pi_state_mid%%' +
        '<section class="section" id="state-directory" data-pi-state-directory="true"><h2>Directory Listings (Firms listed for ' + escapeHtml(stateName) + ')</h2><div class="grid">' + directoryCards + '</div></section>' +
        '<section class="section" data-pi-state-faq="true"><h2>What should you check before contacting a firm?</h2>' + stateFaqAccordion + '</section>'
      );

      mainHtml = injectPrimaryConversionCta(mainHtml, primaryConversionTemplate, verticalKey, {
        pageType: 'state-primary',
        src: '/' + stateRoute(ab) + '/',
        marketLabel: stateName,
        intentType: 'direct_match',
        buttonSource: 'primary_cta'
      });
      mainHtml = injectInlineConversionCta(mainHtml, inlineConversionTemplate, verticalKey, {
        pageType: 'state-inline',
        src: '/' + stateRoute(ab) + '/',
        marketLabel: stateName,
        intentType: 'direct_match',
        buttonSource: 'inline_conversion_cta'
      });

      const stateSponsor = selectPiStateSponsor(ab);
      // Inline next-steps hub removed from state pages; dedicated state /next-steps/ pages own the full experience.

      const stateFanoutCluster = fanout.buildFanoutCluster({
        verticalKey,
        pageKind: 'state',
        route: '/' + stateRoute(ab) + '/',
        title,
        stateName
      }, pageSet);
      const stateFanoutHtml = fanout.renderFanoutClusterHtml(stateFanoutCluster);
      if (stateFanoutHtml && !mainHtml.includes('data-fanout-query-cluster="true"')) {
        mainHtml += '\n' + stateFanoutHtml;
      }

      const connectionBubbleHtml = shouldRenderConnectionBubble({ pageKind: 'state', route: stateRoute(ab) })
        ? renderConnectionBubbleHtml(connectionBubbleTemplate, verticalKey, { src: '/' + stateRoute(ab) + '/' })
        : '';

      let mapped = replaceAll(baseTemplate, {
        '%%TITLE%%': headTitle,
        '%%DESCRIPTION%%': description,
        '%%DATA_CITY%%': 'state-' + ab,
        '%%SLUG%%': stateRoute(ab),
        '%%MARKET_LABEL%%': escapeHtml(stateName),
        '%%MARKET_NAV%%': '<a href="/">Home</a> · <a href="/' + stateRoute(ab) + '/">' + escapeHtml(stateName) + '</a>',
        '%%MAIN_HTML%%': mainHtml,
        '%%INLINE_SCRIPTS%%': '',
        '%%CANONICAL%%': buildCanonicalGlobal(siteUrl, stateRoute(ab)),
        '%%HEAD_META%%': renderHeadMeta({ pageType: 'state-home', title: headTitle, description, canonical: buildCanonicalGlobal(siteUrl, stateRoute(ab)), brandName, section: 'State directory', keywords: [stateName, 'personal injury', 'directory'] }),
        '%%HEAD_JSON_LD%%': searchBlocks.mergeFaqIntoJsonLd(renderHeadJsonLdPiStateDirectory(siteUrl, brandName, ab, stateName, title, description, pageSet, listingsAgg, stateFaqItems), stateStrength && { search_strengthening: stateStrength }),
        '%%FOOTER%%': footerHtml,
        '%%CONNECTION_BUBBLE%%': connectionBubbleHtml,
        '%%BRAND_NAME%%': escapeHtml(brandName),
        '%%OPTIONAL_TOP_NAV%%': (isPersonalInjury(verticalKey) ? '<a href="/personal-injury/">Personal Injury</a>' : '')
      });
      mapped = injectAdPlacements(mapped, ads, {
        verticalKey: 'pi',
        stateAbbr: ab,
        pageType: 'state'
      });
      mapped = applyExplicitSponsorSurfaceOverrides(mapped, { pageKind: 'state', route: stateRoute(ab), verticalKey: 'pi', stateAbbr: ab });
      mapped = reorderMainSections(mapped, 'state');
      return mapped;
    }

    // Write all 50 state pages (unconditional)
    const piStateAbbrs = Object.keys(ALL_US_STATES || {});
    for (const ab of piStateAbbrs) {
      const html = renderPiStatePageHtml(ab);
      writeFileEnsured(outPathForPiState(ab), html);
      const stateName = String((ALL_US_STATES && ALL_US_STATES[ab] && ALL_US_STATES[ab].name) || ((states[ab] || {}).stateName) || ab);
      fanoutRecords.push(fanout.buildFanoutCluster({ verticalKey, pageKind: 'state', route: '/' + stateRoute(ab) + '/', title: 'Personal injury lawyers in ' + stateName + ' — guide by city', stateName }, pageSet));
    }

    // Write PI state next-steps pages when enabled (sponsor-driven or global switch).
    for (const ab of piStateAbbrs) {
      const s = selectPiStateSponsor(ab);
      if (!shouldRenderDeterministicNextSteps(pageSet, { pageType: 'state', route: '/' + stateRoute(ab) + '/' })) continue;
      // Folded into the state hub and 301'd there (consolidation ledger).
      if (isFoldedRoute(stateRoute(ab, 'next-steps'))) continue;
      const html = renderPiStateNextStepsPageHtml(ab, s);
      writeFileEnsured(outPathForPiStateNextSteps(ab), html);
    }

    // Optional PI hub route (/personal-injury/)
    const PI_HUB_DESCRIPTION = 'Browse personal injury guides by U.S. state: each state page links its covered cities, official bar and court resources, and a lawyer comparison checklist.';
    const piHubFanoutCluster = fanout.buildFanoutCluster({ verticalKey, pageKind: 'global-detail', route: '/personal-injury/', title: 'Personal injury: browse by state' }, pageSet);
    const piHubFanoutHtml = fanout.renderFanoutClusterHtml(piHubFanoutCluster);
    const piHubRoutingHtml = renderInternalDistributionZoneHtml({
      kind: 'home',
      title: 'Personal injury: browse by state',
      buildIso: BUILD_ISO,
      guideLinks: selectPriorityGuideSummaries(globalPagesDir, 4).map((g) => ({ href: g.route, label: g.title, description: g.description })),
      primaryLinks: [
        { href: '/guides/', label: 'Guides hub', description: 'Start with the main decision paths.' },
        { href: '/faq/', label: 'FAQ', description: 'Clarify common PI questions quickly.' },
        { href: '/methodology/', label: 'Methodology', description: 'See neutrality and verification rules.' }
      ],
      cityLinks: []
    });
    const piHubMainHtml = (
      '<section class="section answer-block" data-home-answer="true" data-short-answer="true"><p class="kicker">Browse by state</p><h1>Personal injury: browse by state</h1><p class="muted">Educational only. No rankings. No endorsements.</p><h2>Short answer</h2><p>This page is for personal injury questions that are still broad: it lists every state guide, the main personal injury guides, and the local market pages, so you can move to the right state or topic before you start comparing firms.</p><p class="answer-when"><strong>Use this page when:</strong> you need to move from a broad question into the right state guide or personal injury guide.</p><p class="answer-tradeoff"><strong>Common mistake:</strong> treating a list of states as a final answer instead of a starting point.</p></section>' +
      '<section class="section pi-hub-compare-block" data-pi-hub-compare="true"><h2>How to use this page</h2><ol><li>Start with your state page if you are comparing firms.</li><li>Use the main personal injury guides if your question is about fees, evidence, consultations, or insurance calls.</li><li>Use official verification resources before contacting a firm.</li></ol></section>' +
      marketsStatusListHtml +
      piHubRoutingHtml +
      (piHubFanoutHtml ? ('\n' + piHubFanoutHtml) : '')
    );
    const piHubHtml = replaceAll(baseTemplate, {
      '%%TITLE%%': brandedTitle('Personal Injury by State', siteUrl, brandName),
      '%%DESCRIPTION%%': PI_HUB_DESCRIPTION,
      '%%DATA_CITY%%': '',
      '%%SLUG%%': 'personal-injury',
      '%%MARKET_LABEL%%': '',
      '%%MARKET_NAV%%': '',
      '%%MAIN_HTML%%': piHubMainHtml,
      '%%INLINE_SCRIPTS%%': '',
      '%%CANONICAL%%': buildCanonicalGlobal(siteUrl, 'personal-injury'),
      '%%HEAD_META%%': renderHeadMeta({ pageType: 'pi-hub', title: brandedTitle('Personal Injury by State', siteUrl, brandName), description: PI_HUB_DESCRIPTION, canonical: buildCanonicalGlobal(siteUrl, 'personal-injury'), brandName, section: 'Personal injury hub', keywords: ['personal injury', 'states', 'browse by state'] }),
      '%%HEAD_JSON_LD%%': renderHeadJsonLdGlobal(siteUrl, brandName, 'personal-injury', 'Personal injury: browse by state', 'Browse personal injury by state.', pageSet),
      '%%FOOTER%%': footerHtml,
      '%%CONNECTION_BUBBLE%%': '',
      '%%BRAND_NAME%%': escapeHtml(brandName),
      '%%OPTIONAL_TOP_NAV%%': (isPersonalInjury(verticalKey) ? '<a href="/personal-injury/">Personal Injury</a>' : '')
    });
    writeFileEnsured(outPathForGlobal('personal-injury'), piHubHtml);
    fanoutRecords.push(piHubFanoutCluster);
  }

  // senior-living: one record per authored query, routed to the one page that
  // answers it (data/fanout/senior_living_query_universe.json).
  if (senior.isSeniorLiving(verticalKey)) fanoutRecords.push(...seniorFanout.fanoutRecords());
  fanout.writeFanoutExport(OUT_DIR, fanoutRecords, pageSet, verticalKey);

  linkOrphanChildPages(OUT_DIR);
  seatEditorialBylines(OUT_DIR);

  // Write build meta
  const coveragePlanningMeta = loadCoveragePlanningMeta();
  writeFileEnsured(path.join(OUT_DIR, "_build.json"), JSON.stringify({ buildIso: BUILD_ISO, pageSetFile, cities: cities.length, ...coveragePlanningMeta }, null, 2));

  console.log(`Built dist with pageSetFile=${pageSetFile}, cities=${cities.length}`);
}

build();
