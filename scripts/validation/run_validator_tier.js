const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const tier = process.argv[2];
if (!tier || !['hard_fail','warning','developer'].includes(tier)) {
  console.error('Usage: node scripts/validation/run_validator_tier.js <hard_fail|warning|developer>');
  process.exit(1);
}

const repoRoot = path.resolve(__dirname, '..', '..');
const reportsDir = path.join(repoRoot, 'reports');
fs.mkdirSync(reportsDir, { recursive: true });
const policy = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data', 'contracts', 'validator_tiering_policy.json'), 'utf8'));
const validators = policy[tier] || [];
// The one registry. A registered file that does not exist, or a file registered in two tiers,
// fails the run in any tier (folded in from phase8_validator_tiering_contract.js, 1 Nov 2026).
const tiers = ['hard_fail', 'warning', 'developer'];
const everywhere = tiers.flatMap((t) => policy[t] || []);
const missing = validators.filter((f) => !fs.existsSync(path.join(repoRoot, f)));
const twice = [...new Set(everywhere.filter((f, i) => everywhere.indexOf(f) !== i))];
if (missing.length || twice.length || !validators.length) {
  for (const f of missing) console.error(`VALIDATOR REGISTRY FAIL: ${f} is registered in ${tier} but does not exist`);
  for (const f of twice) console.error(`VALIDATOR REGISTRY FAIL: ${f} is registered in more than one tier`);
  if (!validators.length) console.error(`VALIDATOR REGISTRY FAIL: tier ${tier} lists no validators`);
  process.exit(1);
}
const results = [];
let failed = 0;

for (const file of validators) {
  const started = new Date().toISOString();
  const run = cp.spawnSync(process.execPath, [path.join(repoRoot, file)], { cwd: repoRoot, encoding: 'utf8' });
  const stdout = String(run.stdout || '');
  const stderr = String(run.stderr || '') + (run.error ? `\n${run.error.message}` : '');
  // Soft limits on our own copy (lib/soft_limit.js) never fail, but a passing
  // validator's output is otherwise swallowed here, so their lines are shown.
  const soft = `${stdout}\n${stderr}`.split('\n').filter((line) => line.startsWith('SOFT LIMIT '));
  if (soft.length) {
    console.log(`${file}: ${soft.length} soft limit warning(s), not blocking`);
    for (const line of soft.slice(0, 10)) console.log(`  ${line}`);
  }
  if (run.status === 0 && !run.error) {
    results.push({ file, tier, status: 'pass', started_at: started, soft_limits: soft.length });
  } else {
    failed += 1;
    results.push({
      file,
      tier,
      status: 'fail',
      started_at: started,
      code: run.status || 1,
      stdout: stdout.slice(0, 24000),
      stderr: stderr.slice(0, 24000)
    });
  }
}

const summary = { tier, total: validators.length, passed: validators.length - failed, failed };
fs.writeFileSync(path.join(reportsDir, `phase8_${tier}_run.json`), JSON.stringify({ summary, results }, null, 2));
console.log(JSON.stringify(summary, null, 2));
for (const result of results.filter((entry) => entry.status === 'fail')) {
  console.error(`VALIDATOR FAILED: ${result.file} (exit ${result.code})`);
  if (result.stderr) console.error(result.stderr);
  if (result.stdout) console.error(result.stdout);
}
if (tier === 'hard_fail' && failed > 0) process.exit(1);
