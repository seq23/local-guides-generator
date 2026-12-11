const fs = require('fs');
const path = require('path');

function fail(msg) {
  console.error(`WORKFLOW INTEGRITY FAIL: ${msg}`);
  process.exit(1);
}

function mustExist(rel) {
  const abs = path.join(process.cwd(), rel);
  if (!fs.existsSync(abs)) fail(`missing required file: ${rel}`);
  return abs;
}

function run() {
  const root = process.cwd();

  const requiredWorkflows = [
    '.github/workflows/distribution.yml',
    '.github/workflows/integrity_build.yml',
    '.github/workflows/search-loop.yml',
    '.github/workflows/refresh-verification-page.yml',
    '.github/workflows/rotating_refresh.yml',
    '.github/workflows/validate.yml',
  ];
  requiredWorkflows.forEach(mustExist);

  mustExist('scripts/automation/refresh_verification_page.sh');
  mustExist('scripts/automation/refresh_verification_page.js');
  mustExist('scripts/automation/rotate_vertical_refresh.js');

  const refreshWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/refresh-verification-page.yml'),
    'utf8'
  );

  const rotatingWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/rotating_refresh.yml'),
    'utf8'
  );

  const rotateScript = fs.readFileSync(
    path.join(root, 'scripts/automation/rotate_vertical_refresh.js'),
    'utf8'
  );

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (!pkg.scripts || !pkg.scripts['refresh:verification']) {
    fail('package.json missing refresh:verification script');
  }

  // refresh-verification workflow must use the safe pipeline
  if (!/npm run refresh:verification/.test(refreshWorkflow)) {
    fail('refresh-verification workflow must call npm run refresh:verification');
  }

  // rotating workflow must not call the raw refresh script directly
  if (/node scripts\/automation\/refresh_verification_page\.js/.test(rotatingWorkflow)) {
    fail('rotating_refresh.yml must not call refresh_verification_page.js directly; use npm run refresh:verification');
  }

  // rotating workflow must still invoke the rotating entrypoint
  if (!/node scripts\/automation\/rotate_vertical_refresh\.js/.test(rotatingWorkflow)) {
    fail('rotating_refresh.yml must invoke rotate_vertical_refresh.js');
  }

  // The record step commits search data that renders into pages, so it must commit the
  // lastmod ledger with it and prove that commit before pushing: refresh, stage the ledger,
  // plain build, push - in that order, after the rebase. 30 Oct 2026, #92.
  {
    const publish = fs.readFileSync(mustExist('scripts/automation/publish_refresh.sh'), 'utf8');
    const order = [
      ['fetch destination', /git fetch origin "\$branch"/],
      ['start at fetched tip', /git switch --detach "\$base"/],
      ['replay observation', /git cherry-pick "\$observation"/],
      ['ledger refresh build', /node scripts\/build_all_packs\.js --refresh-ledger/],
      ['ledger staged', /git add data\/cadence\/lastmod_ledger\.json/],
      ['plain build (ledger currency proof)', /node scripts\/build_all_packs\.js\s*\n/],
      ['push', /git push origin/],
    ];
    let at = 0;
    for (const [label, re] of order) {
      const m = re.exec(publish.slice(at));
      if (!m) fail(`rotating_refresh.yml record step: "${label}" missing or out of order (want rebase -> --refresh-ledger build -> git add ledger -> plain build -> push)`);
      at += m.index + m[0].length;
    }
  }

  // Successful measurement must reach a durable push before optional rotation.
  // Rotation's content validation failed three days in a row while fresh reads
  // were discarded; collection freshness must not depend on that content lane.
  {
    const steps = rotatingWorkflow.split(/^      - /m).slice(1);
    const measure = steps.findIndex(s => s.includes('name: Measure Search Console truth per site'));
    const record = steps.findIndex(s => s.includes('name: Record the observation'));
    const rotate = steps.findIndex(s => s.includes('name: Rotate one vertical'));
    // Each site has a durable checkpoint. An editorial failure on one property
    // must not cancel other properties or collect the same 150-URL quota six times.
    if (!/fail-fast:\s*false/.test(rotatingWorkflow) || !/max-parallel:\s*1\b/.test(rotatingWorkflow) ||
        !steps[measure]?.includes('collect_gsc.py --only "${{ matrix.host }}"') ||
        !/ref: \$\{\{ github.ref_name \}\}/.test(steps[0])) {
      fail('Search Console checkpoints must isolate each host, continue after failures, serialize writes and check out the latest branch tip');
    }
    const hosts = rotatingWorkflow.match(/matrix:\s*\n\s+host:\s*\n((?:\s+- [a-z0-9.-]+\n)+)/)?.[1].match(/[a-z0-9-]+\.[a-z.]+/g) || [];
    const expectedHosts = JSON.parse(fs.readFileSync(path.join(root, 'data/search_intelligence/sites.json'), 'utf8')).sites.map(s => s.host);
    if (hosts.length !== expectedHosts.length || expectedHosts.some(h => !hosts.includes(h))) {
      fail('Search Console checkpoint matrix must cover every configured host exactly once');
    }
    for (const name of ['Rotate one vertical', 'LLM cost receipt (zero-paid policy)', 'Record the rotation']) {
      const step = steps.find(s => s.includes('name: ' + name));
      if (!step?.includes("!inputs.search_only && matrix.host == 'memphisseniorcarehomes.com'")) {
        fail('Optional rotation and its receipt must run once, never once per host');
      }
    }
    if (measure < 0 || record <= measure || rotate <= record ||
        ![steps[record], steps.find(s => s.includes('name: Record the rotation'))].every(step => step?.includes('bash scripts/automation/publish_refresh.sh "$GITHUB_REF_NAME"'))) {
      fail('Search Console measurements must be recorded and pushed before rotation can fail');
    }
  }

  // rotate script must not call the raw refresh script directly
  if (/node scripts\/automation\/refresh_verification_page\.js/.test(rotateScript)) {
    fail('rotate_vertical_refresh.js must not call refresh_verification_page.js directly; use npm run refresh:verification');
  }

  // rotate script must use the safe refresh pipeline
  if (!/npm run refresh:verification/.test(rotateScript)) {
    fail('rotate_vertical_refresh.js must call npm run refresh:verification');
  }

  // rotate script must materialize the CHOSEN pack before refresh. It builds with
  // `npm run build` and PAGE_SET_FILE set to the chosen page set: prepare_site.js
  // reads PAGE_SET_FILE, while the `--page-set` flag this used to require was never
  // read by build_city_sites.js, so the old form built whatever data/site.json held.
  // The ordering of the page mutators inside that build is pinned by
  // lastmod_hash_point_contract.js.
  const buildAt = rotateScript.search(/run\('npm run build', \{\s*PAGE_SET_FILE: pageSetFile,/);
  const refreshAt = rotateScript.indexOf("run('npm run refresh:verification'");
  if (buildAt === -1 || refreshAt === -1 || buildAt > refreshAt) {
    fail('rotate_vertical_refresh.js must build the chosen page set (npm run build with PAGE_SET_FILE: pageSetFile) before refresh:verification');
  }

  // rotate script must define page-set mappings for rotating verticals
  if (!/const pageSetMap = \{/.test(rotateScript)) {
    fail('rotate_vertical_refresh.js must define pageSetMap for rotating verticals');
  }
  // ...and take the rotating verticals from the one pack list, so a new pack
  // cannot be deployed and never refreshed (senior_living, 13 Oct 2026).
  if (!/require\('\.\.\/lib\/pack_site_config'\)/.test(rotateScript) || !/PACK_SITE_CONFIG/.test(rotateScript.slice(rotateScript.indexOf('const rotation')))) {
    fail('rotate_vertical_refresh.js must build its rotation from scripts/lib/pack_site_config.js');
  }

  // rotate script must bootstrap site.json somehow when missing
  if (!/site\.json/.test(rotateScript)) {
    fail('rotate_vertical_refresh.js must handle bootstrapping data/site.json when missing');
  }

  // acceptable controlled bootstrap sources:
  // 1) data/site.template.json
  // 2) hardcoded pack config map / JSON write path
  const usesTemplateBootstrap = /site\.template\.json/.test(rotateScript);
  const usesControlledPackBootstrap =
    /JSON\.stringify\(/.test(rotateScript) &&
    /brandName/.test(rotateScript) &&
    /siteUrl/.test(rotateScript) &&
    /pageSetFile/.test(rotateScript);

  if (!usesTemplateBootstrap && !usesControlledPackBootstrap) {
    fail('rotate_vertical_refresh.js must bootstrap data/site.json from a controlled source when missing');
  }

  // refresh workflow should still indicate dependent artifact regeneration path
  if (!/refresh:verification|sitemap_emit/.test(refreshWorkflow)) {
    fail('refresh-verification workflow does not regenerate dependent artifacts');
  }

  // Every workflow must run the same Node major.
  //
  // build_starter_pack.yml pinned '20' while the other ten pinned '24'. Nothing
  // failed, which is exactly why it survived: one lane quietly ran `npm ci` and
  // the build scripts on a different major from every other lane, so a script
  // using anything newer than Node 20 would break there and nowhere else. Two
  // components each keeping their own version, with nothing linking them.
  const wfDir = path.join(root, '.github/workflows');
  const versions = new Map();
  let wfWithNode = 0;
  for (const name of fs.readdirSync(wfDir)) {
    if (!/\.ya?ml$/.test(name)) continue;
    const body = fs.readFileSync(path.join(wfDir, name), 'utf8');
    for (const m of body.matchAll(/node-version:\s*['"]?([\w.]+)['"]?/g)) {
      wfWithNode += 1;
      if (!versions.has(m[1])) versions.set(m[1], []);
      versions.get(m[1]).push(name);
    }
  }
  if (wfWithNode === 0) {
    fail('no workflow pins a node-version; the node consistency check examined nothing');
  }
  if (versions.size > 1) {
    const detail = [...versions.entries()]
      .map(([v, files]) => `${v}: ${files.join(', ')}`)
      .join(' | ');
    fail(
      'workflows disagree on the Node major they run. A lane on a different major ' +
      `runs npm ci and the build scripts differently from every other lane. ${detail}`
    );
  }

  // The warning tier must be invoked by a workflow. It is defined in
  // data/contracts/validator_tiering_policy.json and has a runner, but nothing
  // in .github/workflows ran it: its 8 validators were reachable only through
  // `npm run qa:final`, which no workflow runs either. A warning tier nothing
  // runs emits no warnings, which is the only thing it is for.
  //
  // Comment lines are stripped before matching. The first version of this check
  // did not strip them, and its own explanatory comment in validate.yml
  // contained the string it searched for -- so it passed by reading its own
  // description of the problem instead of an actual invocation. A guard
  // satisfied by a comment about the thing it guards.
  const allWorkflows = fs.readdirSync(wfDir)
    .filter((n) => /\.ya?ml$/.test(n))
    .map((n) => fs.readFileSync(path.join(wfDir, n), 'utf8'))
    .join('\n')
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  if (!/validate:tier:warning|run_validator_tier\.js warning|qa:final/.test(allWorkflows)) {
    fail(
      'no workflow invokes the warning validator tier. It is declared in ' +
      'data/contracts/validator_tiering_policy.json with a runner behind it, so leaving it ' +
      'uninvoked means those validators never report anything.'
    );
  }

  // ...and .nvmrc must name that same major, or local development runs a
  // different Node from every CI lane. It said 20.20.0 while CI ran 24.
  const ciMajor = [...versions.keys()][0].split('.')[0];
  const nvmrcPath = path.join(root, '.nvmrc');
  if (fs.existsSync(nvmrcPath)) {
    const nvmrcMajor = fs.readFileSync(nvmrcPath, 'utf8').trim().replace(/^v/, '').split('.')[0];
    if (nvmrcMajor && nvmrcMajor !== ciMajor) {
      fail(
        `.nvmrc pins Node ${nvmrcMajor} but every workflow runs Node ${ciMajor}. Local development ` +
        'would run a different major from CI, so a break can only ever show up on one side.'
      );
    }
  }

  console.log(
    `✅ WORKFLOW INTEGRITY CONTRACT PASS (${wfWithNode} node-version pins + .nvmrc, all node ${ciMajor})`
  );
}

module.exports = { run };
