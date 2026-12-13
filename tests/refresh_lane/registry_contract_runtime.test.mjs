// The site hygiene contract runs on every Node the repo allows (engines: >=20). RegExp.escape
// is Node 24+, so a validator that calls it crashes on 20 and 22.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { gitAdds } = createRequire(import.meta.url)('../../scripts/lib/workflow_text.js');

test('the contract passes where RegExp.escape does not exist (Node 20 and 22)', () => {
  const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,delete RegExp.escape', 'scripts/validation/site_hygiene_registry_contract.js'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr.slice(-600));
});

test('a committed path is matched as text, special characters included', () => {
  const wf = ['      run: |', '          git add data/signals/ data/a+b (c)/[x].json', '          echo data/other/'].join('\n');
  assert.equal(gitAdds(wf, 'data/signals/'), true);
  assert.equal(gitAdds(wf, 'data/a+b (c)/[x].json'), true);
  assert.equal(gitAdds(wf, 'data/a+b (c)/.x..json'), false, 'a dot is a dot, not any character');
  assert.equal(gitAdds(wf, 'data/other/'), false, 'a path on another line is not committed');
  assert.equal(gitAdds('data/signals/ && git add CHANGELOG.md', 'data/signals/'), false, 'named before git add is not added');
  assert.equal(gitAdds('', 'data/signals/'), false);
});
