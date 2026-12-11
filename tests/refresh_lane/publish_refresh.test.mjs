import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publish = fileURLToPath(new URL('../../scripts/automation/publish_refresh.sh', import.meta.url));
test('an advancing branch receives both writers and a ledger proved on their combined tree', () => {
  const root = mkdtempSync(join(tmpdir(), 'refresh-race-'));
  const remote = join(root, 'remote.git');
  const writer = join(root, 'writer');
  const peer = join(root, 'peer');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(root, 'init', '--bare', '--initial-branch=main', remote);
  git(root, 'clone', remote, writer);
  const identity = dir => {
    git(dir, 'config', 'user.name', 'Fixture');
    git(dir, 'config', 'user.email', 'fixture@example.test');
  };
  identity(writer);
  mkdirSync(join(writer, 'scripts'));
  mkdirSync(join(writer, 'data/cadence'), { recursive: true });
  writeFileSync(join(writer, 'data/cadence/lastmod_ledger.json'), 'initial');
  writeFileSync(join(writer, 'scripts/build_all_packs.js'), `
    const fs = require('node:fs');
    const { execFileSync } = require('node:child_process');
    const ledger = 'data/cadence/lastmod_ledger.json';
    const value = ['observation', 'peer-change'].filter(name => fs.existsSync(name)).join('+');
    if (process.argv.includes('--refresh-ledger')) fs.writeFileSync(ledger, value);
    else {
      if (fs.readFileSync(ledger, 'utf8') !== value) process.exit(1);
      if (!fs.existsSync('peer-change')) execFileSync('git', ['-C', process.env.FIXTURE_PEER, 'push', 'origin', 'main']);
    }
  `);
  git(writer, 'add', 'scripts', 'data');
  git(writer, 'commit', '-m', 'Seed build and ledger');
  git(writer, 'push', 'origin', 'main');
  git(root, 'clone', remote, peer);
  identity(peer);
  writeFileSync(join(peer, 'peer-change'), 'upstream');
  git(peer, 'add', 'peer-change');
  git(peer, 'commit', '-m', 'Concurrent observation');
  writeFileSync(join(writer, 'observation'), 'local');
  git(writer, 'add', 'observation');
  git(writer, 'commit', '-m', 'Local observation');
  const result = spawnSync('bash', [publish, 'main'], { cwd: writer, env: { ...process.env, FIXTURE_PEER: peer }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(remote, 'show', 'main:data/cadence/lastmod_ledger.json'), 'observation+peer-change');
});
