#!/usr/bin/env node
/**
 * Emits dist/_redirects so friendly paths resolve:
 *  - /sitemap   -> /sitemap.xml
 *  - /indexnow  -> /indexnow.txt
 * Also supports .well-known/ for indexnow key discovery.
 *
 * Plus the active pack's `legacyRedirects` ([{ from, to }] in its page set): retired URLs that
 * search engines still hold (Bing Webmaster 404 list, 25 Sep 2026) sent with a 301 to the live
 * page on the same topic. Fails before write if a target is not a page this build produced, is
 * the homepage, or if a `from` path would shadow a live page. Guarded after the build by
 * scripts/validation/legacy_redirects_contract.js.
 *
 * Plus one 302 to the home page for each public address that was taken down (REMOVED_ADDRESSES).
 * Pages can keep serving a file for up to a week after it leaves the build
 * (developers.cloudflare.com/pages/configuration/serving-pages/), and a redirect is followed
 * whether or not a file answers (.../pages/configuration/redirects/). _redirects cannot say 404.
 *
 * Works on Cloudflare Pages + Netlify-style redirects.
 */
const fs = require("fs");
const path = require("path");
const { existsExactCase } = require("./lib/state_routes");
const { shadowed } = require("./lib/redirect_shadow");

// Taken down from all six sites on 23 Dec 2026. The splat is last: static rules go first.
const REMOVED_ADDRESSES = [
  "/distribution-readme.txt",
  "/distribution-checklist.txt",
  "/distribution-summary.txt",
  "/assets/sponsors/acme-law/PLACE_ASSETS_HERE.txt",
  "/assets/sponsors/acme-law/directory-cta.jpg",
  "/assets/sponsors/acme-law/hero.jpg",
  "/assets/sponsors/acme-law/logo.png",
  "/admin",
  "/admin/",
  "/admin/*"
];

// 302, so a real page can live at one of these later. A build that publishes something there
// again (a page, or the example sponsor images in a training build) gets no rule over it.
function removedAddressRedirects(distDir) {
  return REMOVED_ADDRESSES.map((from) => from + " / 302").filter((line) => shadowed(distDir, [line]).length === 0);
}

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

function loadLegacyRedirects(distDir) {
  const sitePath = path.join(process.cwd(), "data", "site.json");
  if (!fs.existsSync(sitePath)) return [];
  const site = JSON.parse(fs.readFileSync(sitePath, "utf8"));
  const pageSetFile = String(site.pageSetFile || "").trim();
  if (!pageSetFile) return [];
  const abs = path.isAbsolute(pageSetFile) ? pageSetFile : path.join(process.cwd(), pageSetFile);
  if (!fs.existsSync(abs)) throw new Error("redirects_emit: page set not found: " + pageSetFile);
  const pageSet = JSON.parse(fs.readFileSync(abs, "utf8"));
  const rows = Array.isArray(pageSet.legacyRedirects) ? pageSet.legacyRedirects : [];
  const problems = [];
  const out = [];
  for (const row of rows) {
    const from = String((row && row.from) || "").trim().replace(/\/+$/, "");
    const to = String((row && row.to) || "").trim();
    if (!from.startsWith("/") || from === "") problems.push("bad from: " + JSON.stringify(row));
    if (!/^\/[^\s]*\/$/.test(to)) problems.push("to must be a site path with a trailing slash: " + JSON.stringify(row));
    if (to === "/" || to === "") problems.push("never redirect to the homepage: " + JSON.stringify(row));
    if (!existsExactCase(distDir, path.join(to.replace(/^\/+/, ""), "index.html"))) problems.push("target is not a built page: " + to);
    if (existsExactCase(distDir, path.join(from.replace(/^\/+/, ""), "index.html"))) problems.push("from path is a live page and would be shadowed: " + from);
    out.push(from + " " + to + " 301", from + "/ " + to + " 301");
  }
  if (problems.length) throw new Error("redirects_emit: invalid legacyRedirects in " + pageSetFile + "\n  " + problems.join("\n  "));
  return out;
}

// Lowercase state URLs (Search Readiness b11): legacy uppercase /states/XX/ and
// /states/XX/next-steps/ URLs 301 permanently to their lowercase canonical URLs.
function stateCaseRedirects(distDir, existingLines) {
  const statesDir = path.join(distDir, "states");
  if (!fs.existsSync(statesDir)) return [];
  const seenFrom = new Set(
    (existingLines || []).map((l) => String(l).trim().split(/\s+/)[0]).filter(Boolean)
  );
  const out = [];
  const pushPair = (from, to) => {
    for (const variant of [from, from + "/"]) {
      if (seenFrom.has(variant)) continue;
      seenFrom.add(variant);
      out.push(variant + " " + to + " 301");
    }
  };
  const entries = fs.readdirSync(statesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^[a-z]{2}$/.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const st of entries) {
    const upper = st.toUpperCase();
    if (existsExactCase(distDir, path.join("states", st, "index.html"))) {
      pushPair("/states/" + upper, "/states/" + st + "/");
    }
    if (existsExactCase(distDir, path.join("states", st, "next-steps", "index.html"))) {
      pushPair("/states/" + upper + "/next-steps", "/states/" + st + "/next-steps/");
    }
  }
  return out;
}

// Kindle book companions: the URL printed in a book ends in a slash, and a reader may type it without
// one. Pages would answer the bare form 308; these lines answer it 200 with the same page instead.
function bookCompanionRewrites(distDir) {
  const dir = path.join(distDir, "amazon");
  if (!fs.existsSync(dir)) return [];
  const slugs = fs.readdirSync(dir).filter((s) => fs.existsSync(path.join(dir, s, "index.html"))).sort();
  return slugs.length ? ["# Kindle book companions: bare form answers the page (200)"].concat(slugs.map((s) => "/amazon/" + s + " /amazon/" + s + "/ 200")) : [];
}

function main() {
  const distDir = path.join(process.cwd(), "dist");
  ensureDir(distDir);
  const legacy = loadLegacyRedirects(distDir);
  const stateCase = stateCaseRedirects(distDir, legacy);

  const lines = [
    "# Generated by scripts/redirects_emit.js",
    "/sitemap /sitemap.xml 301",
    "/sitemap.xml /sitemap.xml 200",
    "/indexnow /indexnow.txt 301",
    "/indexnow.txt /indexnow.txt 200",
    "/.well-known/indexnow.txt /indexnow.txt 301",
    ...bookCompanionRewrites(distDir),
    ...(stateCase.length ? ["# Legacy uppercase state URLs -> lowercase canonical state routes (301)"].concat(stateCase) : []),
    ...(legacy.length ? ["# Retired URLs -> live page on the same topic (page set legacyRedirects)"].concat(legacy) : []),
    "# Public addresses that were taken down -> home (302)",
    ...removedAddressRedirects(distDir),
    ""
  ];

  fs.writeFileSync(path.join(distDir, "_redirects"), lines.join("\n"), "utf8");
  console.log("redirects_emit: wrote dist/_redirects");
}

main();
