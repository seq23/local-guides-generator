#!/usr/bin/env node

/**
 * Build all supported vertical packs in a deterministic sequence.
 *
 * Purpose:
 * - Rebuild each canonical pack one at a time using the same pipeline.
 * - Intentionally overwrite ./dist for each pass so pack-specific breakage is exposed.
 *
 * Inputs:
 * - Explicit PACKS array of page-set files.
 * - Optional environment overrides such as PAGE_SET_FILE and LKG_ENV.
 *
 * Outputs:
 * - Fresh dist/ output for the active pack during each pass.
 * - Generated artifacts such as sitemap files, llms.txt, redirects, and release snapshots.
 *
 * Side effects:
 * - Rewrites data/site.json through scripts/prepare_site.js.
 * - Rewrites dist/.
 * - Calls validation entrypoints for each pack.
 *
 * Use this when:
 * - You need full cross-pack build and validation confidence before release.
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');

function die(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function info(msg) {
  console.log(`INFO: ${msg}`);
}

function run(cmd, args, envExtras = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...envExtras },
  });
  if (res.status !== 0) {
    const pretty = [cmd, ...args].join(' ');
    die(`Command failed (${res.status}): ${pretty}`);
  }
}

// Canonical packs to build.
// We keep this explicit (not globbed) to avoid surprising builds.
// `--refresh-ledger` (npm run lastmod:refresh): build every pack so the lastmod
// ledger is regenerated for all six sites, with only the ledger-currency
// contract stood down. Without it a content change could never be committed
// correctly: that contract fails the first pack (the ledger is not committed
// yet), the build stops there, and the other five packs' entries are never
// written. Every other hard-fail validator still runs. In CI only the Rotating
// Refresh record step passes the flag (the contract refuses it in any other
// workflow), and it builds again without it before pushing.
const REFRESH_LEDGER = process.argv.includes('--refresh-ledger');

const PACKS = [
  'data/page_sets/examples/trt_v1.json',
  'data/page_sets/examples/pi_v1.json',
  'data/page_sets/examples/dentistry_v1.json',
  'data/page_sets/examples/neuro_v1.json',
  'data/page_sets/examples/uscis_medical_v1.json',
  'data/page_sets/examples/senior_living_v1.json',
];

// Basic sanity: ensure these files exist.
for (const p of PACKS) {
  const abs = path.join(process.cwd(), p);
  const fs = require('node:fs');
  if (!fs.existsSync(abs)) {
    die(`Missing pack pageset: ${p}`);
  }
}

info(`Building all packs (${PACKS.length}): ${PACKS.join(', ')}`);

for (const pageSetFile of PACKS) {
  info(`\n=== PACK: ${pageSetFile} ===`);

  // Always prepare for this pack.
  run('node', ['scripts/prepare_site.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Build + postbuild audits for this pack.
  run('node', ['scripts/build_city_sites.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Seat the recommendation_summary block on the rendered pages. It has to run
  // here - after the renderer, before install_clarity.js - for the same reason
  // install_clarity.js has to run before lastmod_apply.js: every step that
  // mutates a rendered page must run before anything hashes it, and both
  // pipelines must hash at the same point. `npm run build` runs this in the same
  // position within its `build` script.
  run('node', ['scripts/retrofit_recommendation_summary.js', '--apply'], {
    PAGE_SET_FILE: pageSetFile,
    PAGES_OUT_DIR: 'dist',
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Install the Microsoft Clarity tag before anything snapshots dist, so the
  // snapshot matches what actually ships. `npm run build` installs it too; this
  // path bypasses that script, and a pack built without the tag is a pack whose
  // Clarity project silently records nothing.
  //
  // It has to run here rather than after the emitters: lastmod_apply.js hashes
  // the rendered page to decide whether its content changed, and `npm run build`
  // installs the tag as part of `build`, before `postbuild` hashes anything. If
  // the two pipelines hashed the page at different points, every page would look
  // changed whenever the other pipeline had produced the previous ledger entry.
  run('node', ['scripts/install_clarity.js'], {
    PAGE_SET_FILE: pageSetFile,
    PAGES_OUT_DIR: 'dist',
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Favicon, web manifest and the 1200x630 social card for this pack's host,
  // plus their head tags on every page. Head-only, so lastmod is unaffected;
  // `npm run build` runs it in the same position.
  run('node', ['scripts/install_site_head_assets.js'], {
    PAGE_SET_FILE: pageSetFile,
    PAGES_OUT_DIR: 'dist',
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Order matters, and this is the order `npm run build` uses - the pipeline the
  // deploy actually runs (.github/workflows/deploy-distribution.yml). Every step
  // that mutates a rendered page must run BEFORE lastmod_apply.js hashes it, or
  // the two pipelines hash the same page at different points and disagree about
  // which pages changed.
  //
  // What that cost: apply_robots_policy.js rewrites <main> - it unlinks internal
  // links pointing at the city pages it noindexes - and it used to run here AFTER
  // lastmod_apply.js. So `npm run lastmod:refresh` (this file) recorded the hash of
  // the still-linked page, while the deploy hashed the unlinked one. 67 dentistry
  // /next-steps/ and /states/ pages could therefore never match the committed
  // ledger: every deploy advanced them to the deploy date, discarded the result,
  // and did it again the next day - Search Readiness item a6, uniform <lastmod>,
  // on all six hosts. scripts/validation/lastmod_hash_point_contract.js now pins
  // this ordering in both pipelines so it cannot drift apart again.
  // The invariant that makes the robots policy and the coverage contract compatible:
  // a promoted city must have research behind it. Checked before either runs, so the
  // failure names the cause (a city promoted without research) rather than the
  // symptom (a sitemap that cannot satisfy both rules). This is what broke main.
  // Read this site's built pages before the next pack overwrites dist/.
  run('node', ['scripts/validation/internal_text_contract.js'], {});

  run('node', ['scripts/validation/promoted_city_research_contract.js'], {});

  // Robots policy BEFORE sitemap_emit, so a noindexed page is never advertised.
  //
  // The gap this closes: build_all_packs.js -- the path behind build:dist,
  // distribution:prepare and CI, the one that ships -- had zero references to
  // apply_robots_policy.js. The noindex policy was enforced only by `npm run
  // build`, which nothing deploys from. So template-fallback pages shipped
  // index,follow while build_city_sites.js:858 commented they were "no longer
  // indexable".
  //
  // A first attempt at this was reverted (e431a33): with 42 promoted
  // uscis_medical cities still template-fallback, "every promoted city in the
  // sitemap" and "no noindexed page in the sitemap" were mutually unsatisfiable,
  // so the policy broke the coverage contract one way and sitemap parity the
  // other. Those 42 are now researched (5c9d3cb) and the conflict is vacuous:
  // 0 unresearched uscis_medical city pages remain.
  //
  // Still true and worth knowing: dentistry has 52 unresearched pages this
  // policy will noindex. Harmless today only because dentistry has no promoted
  // cities, so its coverage contract SKIPs. Promote a dentistry city later and
  // the same conflict reappears there.
  run('node', ['scripts/apply_robots_policy.js'], {
    PAGE_SET_FILE: pageSetFile,
    PAGES_OUT_DIR: 'dist',
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Freshness dates next. build_city_sites.js stamps the build timestamp into
  // every page's citation_modified_date, and sitemap_emit.js reads that field
  // for <lastmod> - so without this step every URL in every sitemap claims to
  // have been refreshed on the build day. This replaces those stamps with the
  // date each page's content actually last changed, before anything reads them.
  run('node', ['scripts/lastmod_apply.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  // Postbuild artifacts required by dist-dependent validators.
  run('node', ['scripts/sitemap_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  run('node', ['scripts/llms_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  run('node', ['scripts/citation_manifest_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  run('node', ['scripts/indexnow_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  // Serve the IndexNow key file from this host, as `npm run build`'s postbuild
  // does, so validate_indexnow.js checks the same output that ships.
  run('node', ['scripts/copy_indexnow_key_to_dist.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  run('node', ['scripts/distribution_manifest_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });
  run('node', ['scripts/redirects_emit.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Ensure release snapshots/audits are produced.
  run('node', ['scripts/snapshot_lkg.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // TBS audit (non-core) and core validation.
  run('node', ['scripts/validate_tbs.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  run('node', ['scripts/validate_core.js'], {
    PAGE_SET_FILE: pageSetFile,
    LKG_ENV: process.env.LKG_ENV || 'baseline',
  });

  // Run the hard-fail tier HERE, against this pack's dist, not once after the loop.
  //
  // Each pass intentionally overwrites ./dist so pack-specific breakage is
  // exposed -- but `validate:all` runs after the loop, so 27 of the 30 hard-fail
  // validators only ever saw whichever pack built last. Four of five verticals'
  // rendered pages were never checked by them. That is how a PI answer_shape
  // hard-fail sat invisible, and why the multi-vertical citation contract failed
  // in CI while passing locally: a different pack was left standing.
  //
  // validate_core already covers 72 checks per pack; this closes the other 27.
  //
  // LKG_BROWSER_BUILD=1 is for a browser-test job that only needs the built pages
  // (search readiness h5, 25 Dec 2026): the tier is ~27 of each pack's ~30 seconds,
  // and Validate's `validate` job runs it on every pull request. Nothing that
  // blocks a merge on the validators or deploys may set it
  // (tests/workflows/merge_gate.test.mjs).
  if (process.env.LKG_BROWSER_BUILD !== '1') {
    run('node', ['scripts/validation/run_validator_tier.js', 'hard_fail'], {
      PAGE_SET_FILE: pageSetFile,
      LKG_VALIDATE_DIST: '1',
      LKG_ENV: process.env.LKG_ENV || 'baseline',
      ...(REFRESH_LEDGER ? { LKG_LEDGER_REFRESH: '1' } : {}),
    });
  }

  // Kept for tests/e2e/request_forms.e2e.mjs, which fills every pack's forms in a browser.
  if (process.env.LKG_KEEP_PACK_DISTS) {
    require('node:fs').cpSync('dist', path.join(process.env.LKG_KEEP_PACK_DISTS, path.basename(pageSetFile, '.json')), { recursive: true });
  }
}

info(process.env.LKG_BROWSER_BUILD === '1'
  ? '\nALL PACKS: BUILD PASS (hard-fail validators not run: browser-test build)'
  : '\nALL PACKS: BUILD + VALIDATION PASS');
