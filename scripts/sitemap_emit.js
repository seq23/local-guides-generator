#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

function isCi() {
  return String(process.env.CI || '').toLowerCase() === 'true';
}

function getBaseUrl() {
  const fromEnv = String(process.env.SITE_URL || '').trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const site = readJson(path.join(process.cwd(), 'data', 'site.json'));
  const fromSite = site && typeof site.siteUrl === 'string' ? site.siteUrl.trim() : '';
  if (fromSite) return fromSite.replace(/\/+$/, '');
  return '';
}

function walkIndexFiles(dir, acc) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkIndexFiles(full, acc);
    else if (st.isFile() && name.toLowerCase() === 'index.html') acc.push(full);
  }
}

function toRoute(distDir, filePath) {
  const rel = path.relative(distDir, filePath).replace(/\\/g, '/');
  if (rel === 'index.html') return '/';
  if (!rel.endsWith('/index.html')) return null;
  return `/${rel.slice(0, -'/index.html'.length)}/`;
}

function normalizeSpace(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function firstMatch(text, re) {
  const m = String(text || '').match(re);
  return m ? normalizeSpace(m[1]) : '';
}

function parseMeta(html, name) {
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${quoted}["'][^>]+content=["']([^"']*)["'][^>]*>`, 'i');
  return firstMatch(html, re);
}

function classify(route, pageFamily) {
  const family = String(pageFamily || '').trim();
  if (family === 'home') return 'core';
  if (family === 'guides-hub') return 'guides';
  if (family === 'guide-detail' || family === 'guide') return 'guides';
  if (family === 'city-home' || family === 'city_hub' || family === 'city') return 'cities';
  if (family === 'pi-state' || family === 'state-surface' || family === 'state') return 'states';

  if (route === '/' || route === '/guides/' || route === '/faq/' || route === '/request-assistance/' || route === '/next-steps/') return 'core';
  if (/^\/guides\/.+\/$/.test(route)) return 'guides';
  if (/^\/states\/$/i.test(route) || /^\/states\/[a-z]{2}\/$/i.test(route) || /^\/personal-injury\/[a-z]{2}\/$/i.test(route)) return 'states';
  if (/^\/[a-z0-9-]+\/$/.test(route) && !['/about/','/contact/','/methodology/','/editorial-policy/','/privacy/','/terms/','/disclaimer/','/for-providers/'].includes(route)) return 'cities';
  return 'core';
}

function priorityFor(route, pageFamily, bucket, fresh) {
  if (route === '/') return 1.0;
  if (pageFamily === 'guides-hub' || route === '/guides/') return 0.95;
  if (pageFamily === 'guide-detail' || bucket === 'guides') return fresh ? 0.92 : 0.9;
  if (pageFamily === 'city-home' || bucket === 'cities') return fresh ? 0.87 : 0.85;
  if (bucket === 'states') return fresh ? 0.78 : 0.75;
  return fresh ? 0.68 : 0.6;
}

function changefreqFor(route, pageFamily, bucket, fresh) {
  if (route === '/' || route === '/guides/') return 'daily';
  if (fresh && (bucket === 'guides' || bucket === 'cities')) return 'daily';
  if (bucket === 'guides' || bucket === 'cities' || bucket === 'states') return 'weekly';
  return 'monthly';
}

function isoDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function urlEntry(record, baseUrl) {
  const loc = `${baseUrl}${record.route === '/' ? '/' : record.route}`;
  const parts = [
    '  <url>',
    `    <loc>${xmlEscape(loc)}</loc>`,
    record.lastmod ? `    <lastmod>${xmlEscape(record.lastmod)}</lastmod>` : '',
    `    <changefreq>${record.changefreq}</changefreq>`,
    `    <priority>${record.priority.toFixed(1)}</priority>`,
    '  </url>'
  ].filter(Boolean);
  return parts.join('\n');
}

function buildUrlSet(records, baseUrl) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${records.map((r) => urlEntry(r, baseUrl)).join('\n')}\n</urlset>\n`;
}

function buildIndex(baseUrl, files) {
  // An index lastmod describes when the child FEED changed, not when this
  // build ran or its newest page changed. We do not persist feed-change
  // history, so omit this optional field rather than restamp unchanged feeds.
  // Page content dates remain in each child sitemap's <url><lastmod>.
  // Guarded by scripts/validation/sitemap_freshness_contract.js.
  const items = files.map((name) => {
    const loc = `${baseUrl}/${name}`;
    return `  <sitemap>\n    <loc>${xmlEscape(loc)}</loc>\n  </sitemap>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`;
}

function buildRecord(distDir, filePath) {
  const route = toRoute(distDir, filePath);
  if (!route) return null;
  const html = fs.readFileSync(filePath, 'utf8');
  // A sitemap is a request to index. Listing a page that tells the crawler not
  // to index it is a contradiction: Search Console reports it as "Submitted URL
  // marked noindex", and the crawl budget is spent to be told no. This walked
  // every index.html in dist/ with no robots check, which is how the /admin/
  // operator panel ended up in the public sitemap of all five vertical domains.
  if (/\bnoindex\b/i.test(parseMeta(html, 'robots'))) return null;
  const st = fs.statSync(filePath);
  const pageFamily = parseMeta(html, 'page-family');
  const modified = parseMeta(html, 'citation_modified_date') || parseMeta(html, 'article:modified_time') || parseMeta(html, 'citation_publication_date');
  const lastmod = isoDate(modified) || new Date(st.mtimeMs || st.mtime).toISOString().slice(0, 10);
  const bucket = classify(route, pageFamily);
  const ageMs = Date.now() - new Date(`${lastmod}T00:00:00Z`).getTime();
  const fresh = ageMs <= 14 * 24 * 60 * 60 * 1000;
  return {
    route,
    filePath,
    bucket,
    pageFamily,
    lastmod,
    fresh,
    priority: priorityFor(route, pageFamily, bucket, fresh),
    changefreq: changefreqFor(route, pageFamily, bucket, fresh)
  };
}

function run() {
  const distDir = path.join(process.cwd(), 'dist');
  if (!fs.existsSync(distDir)) {
    console.error('sitemap_emit: dist/ not found. Run a build first.');
    process.exit(1);
  }

  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    const msg = 'sitemap_emit: Missing SITE_URL (or data/site.json siteUrl).';
    if (isCi()) {
      console.error(msg + ' Refusing to ship a broken sitemap in CI.');
      process.exit(1);
    }
    console.warn(msg + ' Skipping sitemap generation locally.');
    return;
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    const msg = `sitemap_emit: SITE_URL is not a valid URL: ${baseUrl}`;
    if (isCi()) {
      console.error(msg);
      process.exit(1);
    }
    console.warn(msg + ' Skipping locally.');
    return;
  }

  const files = [];
  walkIndexFiles(distDir, files);
  const records = files.map((fp) => buildRecord(distDir, fp)).filter(Boolean).sort((a, b) => a.route.localeCompare(b.route));

  const guides = records.filter((r) => r.bucket === 'guides');
  const cities = records.filter((r) => r.bucket === 'cities');
  const states = records.filter((r) => r.bucket === 'states');
  const core = records.filter((r) => r.bucket === 'core');

  function routeRank(route) {
    return {
      '/': 100,
      '/guides/': 95,
      '/faq/': 40,
      '/request-assistance/': 35,
      '/next-steps/': 20,
    }[route] || 0;
  }

  function byFreshPriority(a, b) {
    return (
      Number(b.fresh) - Number(a.fresh) ||
      b.priority - a.priority ||
      routeRank(b.route) - routeRank(a.route) ||
      b.lastmod.localeCompare(a.lastmod) ||
      a.route.localeCompare(b.route)
    );
  }

  const uniqueByRoute = (items) => {
    const seen = new Set();
    return items.filter((item) => {
      if (seen.has(item.route)) return false;
      seen.add(item.route);
      return true;
    });
  };

  const freshCoreRoutes = new Set(['/', '/guides/', '/faq/', '/request-assistance/']);
  const freshCore = core
    .filter((r) => freshCoreRoutes.has(r.route))
    .sort(byFreshPriority)
    .slice(0, 4);

  const freshGuidesHub = guides
    .filter((r) => r.pageFamily === 'guides-hub' || r.route === '/guides/')
    .sort(byFreshPriority)
    .slice(0, 1);

  const freshGuides = guides
    .filter((r) => r.pageFamily === 'guide-detail')
    .sort(byFreshPriority)
    .slice(0, 15);

  const freshCities = cities
    .filter((r) => r.pageFamily === 'city-home')
    .sort(byFreshPriority)
    .slice(0, 20);

  const fresh = uniqueByRoute([
    ...freshCore,
    ...freshGuidesHub,
    ...freshGuides,
    ...freshCities,
  ]).slice(0, 60);

  // Every URL is listed in exactly one sub-sitemap. sitemap-fresh.xml used to
  // repeat up to 60 URLs that their bucket sitemap also listed, and Ahrefs
  // (14 Oct 2026) reported 39 theaccidentguides URLs as "Page in multiple
  // sitemaps". A fresh URL now leaves its bucket for as long as it is fresh.
  // Guarded by scripts/validation/sitemap_distribution_contract.js.
  const freshRoutes = new Set(fresh.map((r) => r.route));

  // A bucket that has URLs must never be emptied by the fresh list.
  //
  // What went wrong. sitemap-fresh.xml takes up to 15 guide pages and up to 20
  // city pages. uscisexam.com has exactly 15 guide pages and dentistryguides.com
  // has exactly 6 indexable city pages, so the fresh list took every one of them
  // and sitemap-guides.xml / sitemap-cities.xml went out with 0 URLs. The block
  // below then deleted both files from dist/ - but a file deleted from dist/ is
  // not deleted from the deployed site, so both kept answering 200 with an empty
  // <urlset>, and Search Console - which has each sub-sitemap on record as a
  // submitted sitemap - reported one error against each (verified live
  // 26 Oct 2026: https://uscisexam.com/sitemap-guides.xml and
  // https://dentistryguides.com/sitemap-cities.xml, both 200, both 0 <loc>).
  // Search Readiness item e2 fails on both sites for that reason.
  //
  // Why it is fixed here rather than by deleting harder. Not listing an empty
  // bucket in the index (below) stops a NEW empty submission; it cannot withdraw
  // one Search Console already holds. Keeping the bucket non-empty does, and it
  // is also the truthful shape: a site with guide pages has a guides sitemap.
  // The least fresh member of a bucket stays behind - the one with the least to
  // gain from the fresh lane - so freshness still works for everything else.
  // Guarded by scripts/validation/sitemap_bucket_not_emptied_contract.js.
  const keepBucketNonEmpty = (items) => {
    if (!items.length) return;
    const left = items.filter((r) => !freshRoutes.has(r.route));
    if (left.length) return;
    const stay = items.slice().sort(byFreshPriority).pop();
    freshRoutes.delete(stay.route);
  };
  for (const bucket of [guides, cities, states, core]) keepBucketNonEmpty(bucket);
  const freshFinal = fresh.filter((r) => freshRoutes.has(r.route));

  const notFresh = (items) => items.filter((r) => !freshRoutes.has(r.route));
  const outputs = {
    'sitemap-guides.xml': notFresh(guides),
    'sitemap-cities.xml': notFresh(cities),
    'sitemap-states.xml': notFresh(states),
    'sitemap-core.xml': notFresh(core),
    'sitemap-fresh.xml': freshFinal
  };

  // The index lists only sub-sitemaps that carry URLs. When every guide or city
  // is fresh, sitemap-fresh.xml takes them all and the bucket would be empty:
  // memphisseniorcarehomes.com shipped an index naming sitemap-guides.xml and
  // sitemap-cities.xml with 0 URLs each (25 Oct 2026), which Search Console
  // reads as a broken submission. An empty bucket is neither written nor
  // listed (a stale file from an earlier build is removed).
  // Guarded by scripts/validation/sitemap_index_no_empty_contract.js.
  const ORDER = ['sitemap-core.xml', 'sitemap-guides.xml', 'sitemap-cities.xml', 'sitemap-states.xml', 'sitemap-fresh.xml'];
  const indexFiles = [];
  for (const name of ORDER) {
    const file = path.join(distDir, name);
    if (outputs[name].length) {
      fs.writeFileSync(file, buildUrlSet(outputs[name], parsed.origin), 'utf8');
      indexFiles.push(name);
    } else if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), buildIndex(parsed.origin, indexFiles), 'utf8');
  console.log(`sitemap_emit: wrote sitemap index + ${indexFiles.length} sub-sitemaps (${records.length} urls) base=${parsed.origin}`);
}

if (require.main === module) run();

module.exports = { run };
