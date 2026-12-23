#!/usr/bin/env node
/**
 * Post-deploy live check: what the edge actually serves.
 *
 * Why this exists. The build can pass every validator and the edge can still
 * serve the wrong thing - a Worker that 301'd robots.txt did exactly that, and
 * `dist/` looked perfect throughout. Nothing in this repository ever looked at
 * the live sites after a deploy, so Search Readiness item h4 ("post-deploy live
 * check: crawl files, icons, og image, schema types, redirects of measured
 * URLs, IndexNow key") failed on all six canonical hosts at once.
 *
 * What it checks, per host in distribution.config.json (one source of truth for
 * the host list, so a seventh site is covered the day it is added):
 *   - robots.txt            200, names a sitemap, does not disallow everything
 *   - sitemap.xml           200, parses, lists at least one sub-sitemap or URL
 *   - every sub-sitemap     200, parses, carries at least one <loc>
 *                           (an empty sitemap is what Search Console counts as
 *                           an error, and it is how two hosts got there)
 *   - llms.txt              200
 *   - icon-512.png, og.png  200 and an image content-type (the Organization
 *                           logo and the social card are claims about files)
 *   - IndexNow key file     200 and its body is the key name
 *   - homepage JSON-LD      parses, and carries Organization and WebSite
 *   - the canonical host    answers 200 without redirecting away from itself
 *   - checkout (only the host that sells, CHECKOUT_HOSTS): GET /api/senior-checkout-health
 *                           says OK in live mode for every product on sale; anything
 *                           else fails with NAMED STOP [CHECKOUT_NOT_CONFIGURED]
 *                           (lib/senior/checkout_health.mjs; added 18 Dec 2026)
 *   - /admin/, the plain address with no query tag: a redirect home or a 404,
 *                           never the operator page (NAMED STOP [OPERATOR_PAGE_SERVED]).
 *                           Pages can keep serving a file for a week after it leaves
 *                           the build, so only the live address can prove it is gone.
 *
 * What it deliberately does not do. It never writes, never deploys and never
 * calls a model (the repo's zero-paid policy: see CLAUDE.md). A 401/403/429
 * from a third party is not consulted at all, because nothing here is a third
 * party - every URL is one of ours.
 *
 * Exit code 1 on any failure, with every failure printed, so a red run names
 * the host and the file rather than "live check failed".
 *
 * Usage: node scripts/ops/live_check.mjs [--host <host>] [--timeout-ms 15000]
 *        node scripts/ops/live_check.mjs --checkout-only [--checkout-origin <origin>] [--checkout-retry-ms 30000]
 *        node scripts/ops/live_check.mjs --admin-only [--host <host>] [--admin-origin <origin>]
 *   (--checkout-only runs just the checkout check; --checkout-origin points it at another
 *   origin, which the test uses to prove the exit code against a local server.)
 */
import fs from 'node:fs';
import { CHECKOUT_HOSTS, judgeCheckoutHealth } from '../../lib/senior/checkout_health.mjs';

const UA = 'local-guides-live-check/1.0 (+https://theindustryguides.com)';
const args = process.argv.slice(2);
const onlyHost = (() => { const i = args.indexOf('--host'); return i >= 0 ? args[i + 1] : ''; })();
const TIMEOUT = (() => { const i = args.indexOf('--timeout-ms'); return i >= 0 ? Number(args[i + 1]) : 20000; })();

const checkoutOnly = args.includes('--checkout-only');
const checkoutOrigin = (() => { const i = args.indexOf('--checkout-origin'); return i >= 0 ? args[i + 1] : ''; })();

const cfg = JSON.parse(fs.readFileSync('distribution.config.json', 'utf8'));
const hosts = (cfg.indexnow?.hosts || []).filter((h) => !onlyHost || h === onlyHost);
if (!hosts.length && !checkoutOnly) {
  console.error('live_check: no hosts to check (distribution.config.json indexnow.hosts).');
  process.exit(1);
}

const adminOnly = args.includes('--admin-only');
const adminOrigin = (() => { const i = args.indexOf('--admin-origin'); return i >= 0 ? args[i + 1] : ''; })();

const failures = [];
const notes = [];
let checks = 0;

const fail = (host, what, why) => failures.push(`${host}: ${what} — ${why}`);

/** One GET with a timeout and two retries: a flake is not a defect. */
async function get(url, { method = 'GET' } = {}) {
  let last;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), TIMEOUT);
    try {
      const res = await fetch(url, { method, redirect: 'follow', signal: ac.signal, headers: { 'user-agent': UA } });
      const body = method === 'GET' ? await res.text() : '';
      return { status: res.status, url: res.url, type: res.headers.get('content-type') || '', body };
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    } finally {
      clearTimeout(t);
    }
  }
  return { status: 0, url, type: '', body: '', error: last ? String(last.message || last) : 'unreachable' };
}

/**
 * Checkout health of a selling host: the route's verdict. Cloudflare Pages builds on push, in
 * parallel with the workflow that triggers this check, so a route that is missing or unreadable
 * is retried (6 tries, 30 s apart, --checkout-retry-ms) before it counts: a deploy still
 * landing is not a defect, a route still missing after 2.5 minutes is. A readable BROKEN or
 * UNKNOWN verdict is Stripe's real answer and is never retried away.
 */
const RETRY_MS = (() => { const i = args.indexOf('--checkout-retry-ms'); return i >= 0 ? Number(args[i + 1]) : 30000; })();
async function checkCheckout(host, origin) {
  checks += 1;
  let why = '';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const r = await get(`${origin}/api/senior-checkout-health`);
    let readable = false;
    try { readable = typeof JSON.parse(r.body).status === 'string'; } catch { readable = false; }
    why = r.status === 0 ? `the health route is unreachable (${r.error})` : judgeCheckoutHealth({ httpStatus: r.status, body: r.body });
    if (!why || readable) break;
    if (attempt < 5) await new Promise((res) => setTimeout(res, RETRY_MS));
  }
  if (why) fail(host, '/api/senior-checkout-health', `NAMED STOP [CHECKOUT_NOT_CONFIGURED]: ${why}`);
}

// The plain address only: a query tag is a different cache key and hid this once.
async function checkOperatorPage(host, origin) {
  checks += 1;
  const r = await get(`${origin}/admin/`);
  if (/data-admin-[a-z-]+=/i.test(r.body || '')) fail(host, '/admin/', 'NAMED STOP [OPERATOR_PAGE_SERVED]: the plain address still shows the operator page');
  else if (r.status !== 200 && r.status !== 404) fail(host, '/admin/', `NAMED STOP [OPERATOR_PAGE_UNKNOWN]: could not be read (${r.status || r.error})`);
}

const locs = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);

async function checkHost(host) {
  const base = `https://${host}`;

  await checkOperatorPage(host, base);

  // The canonical host must answer for itself, not hand the reader somewhere else.
  checks += 1;
  const home = await get(`${base}/`);
  if (home.status !== 200) fail(host, '/', `answered ${home.status || home.error}`);
  else {
    try {
      const landed = new URL(home.url).hostname.replace(/^www\./, '');
      if (landed !== host.replace(/^www\./, '')) fail(host, '/', `redirected to ${landed}`);
    } catch { /* unparseable final URL is covered by the status check */ }
  }

  // robots.txt
  checks += 1;
  const robots = await get(`${base}/robots.txt`);
  if (robots.status !== 200) fail(host, 'robots.txt', `answered ${robots.status || robots.error}`);
  else {
    if (!/sitemap:/i.test(robots.body)) fail(host, 'robots.txt', 'names no Sitemap:');
    if (/^\s*user-agent:\s*\*\s*$\s*^\s*disallow:\s*\/\s*$/im.test(robots.body)) {
      fail(host, 'robots.txt', 'disallows the whole site for every crawler');
    }
  }

  // sitemap index and every sub-sitemap it names
  checks += 1;
  const index = await get(`${base}/sitemap.xml`);
  if (index.status !== 200) fail(host, 'sitemap.xml', `answered ${index.status || index.error}`);
  else {
    const children = locs(index.body);
    if (!children.length) fail(host, 'sitemap.xml', 'lists no sub-sitemaps and no URLs');
    const subs = children.filter((u) => /\.xml(\?|$)/i.test(u));
    for (const sub of subs) {
      checks += 1;
      const r = await get(sub);
      const name = sub.replace(base, '');
      if (r.status !== 200) { fail(host, name, `answered ${r.status || r.error}`); continue; }
      const urls = locs(r.body);
      // An empty sub-sitemap is a submission Search Console reports as an error.
      if (!urls.length) fail(host, name, 'is listed in the index but carries 0 URLs');
      const foreign = urls.filter((u) => { try { return new URL(u).hostname.replace(/^www\./, '') !== host; } catch { return true; } });
      if (foreign.length) fail(host, name, `${foreign.length} URL(s) are not on ${host}, e.g. ${foreign[0]}`);
    }
  }

  // llms.txt, the logo and the social card
  for (const [file, wantImage] of [['/llms.txt', false], ['/icon-512.png', true], ['/og.png', true]]) {
    checks += 1;
    const r = await get(`${base}${file}`);
    if (r.status !== 200) { fail(host, file, `answered ${r.status || r.error}`); continue; }
    if (wantImage && !/^image\//i.test(r.type)) fail(host, file, `content-type is ${r.type || 'unset'}, not an image`);
  }

  // IndexNow key: the file has to exist and contain the key it is named for.
  checks += 1;
  const keyName = (cfg.indexnow?.key_file || '').replace(/^\//, '') || `${(cfg.indexnow?.key || '')}.txt`;
  if (!keyName || keyName === '.txt') {
    notes.push(`${host}: IndexNow key file not named in distribution.config.json; skipped`);
  } else {
    const r = await get(`${base}/${keyName}`);
    if (r.status !== 200) fail(host, `/${keyName}`, `IndexNow key file answered ${r.status || r.error}`);
    else if (r.body.trim() !== keyName.replace(/\.txt$/, '')) {
      fail(host, `/${keyName}`, 'IndexNow key file does not contain its own key');
    }
  }

  // The homepage's structured data, which is what the entity checks read.
  checks += 1;
  if (home.status === 200) {
    const blocks = [...home.body.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    if (!blocks.length) fail(host, '/', 'homepage carries no JSON-LD');
    const types = new Set();
    for (const b of blocks) {
      let parsed;
      try { parsed = JSON.parse(b); } catch { fail(host, '/', 'a homepage JSON-LD block does not parse'); continue; }
      const walk = (n) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (n && typeof n === 'object') {
          const t = n['@type'];
          (Array.isArray(t) ? t : [t]).filter(Boolean).forEach((x) => types.add(String(x)));
          Object.values(n).forEach(walk);
        }
      };
      walk(parsed);
    }
    if (blocks.length) {
      for (const want of ['Organization', 'WebSite']) {
        if (!types.has(want)) fail(host, '/', `homepage JSON-LD has no ${want} (saw: ${[...types].join(', ') || 'nothing'})`);
      }
    }
  }
}

if (checkoutOnly) {
  await checkCheckout('checkout', checkoutOrigin || `https://${CHECKOUT_HOSTS[0]}`);
} else if (adminOnly) {
  for (const host of hosts) await checkOperatorPage(host, adminOrigin || `https://${host}`);
} else for (const host of hosts) {
  // Sequential on purpose: six hosts is small, and a burst of parallel requests
  // against our own edge is the kind of thing that produces a flake and then a
  // false red.
  // eslint-disable-next-line no-await-in-loop
  await checkHost(host);
  if (CHECKOUT_HOSTS.includes(host)) await checkCheckout(host, `https://${host}`);
}

notes.forEach((n) => console.log(`  !! ${n}`));
if (failures.length) {
  console.error(`❌ LIVE CHECK FAIL — ${failures.length} problem(s) across ${hosts.length} host(s), ${checks} checks run:`);
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exit(1);
}
const passed = checkoutOnly ? 'every product on sale can open a live checkout.' : adminOnly ? 'the plain /admin/ address shows no operator page.' : null;
console.log(`✅ LIVE CHECK PASS — ${checkoutOnly ? 'checkout only' : `${hosts.length} host(s)`}, ${checks} checks: ${passed || 'no operator page, checkout health, crawl files, icons, og image, IndexNow key, sitemaps non-empty and on-host, homepage Organization + WebSite.'}`);
