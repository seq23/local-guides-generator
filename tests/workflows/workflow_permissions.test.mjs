// Every workflow must declare its GITHUB_TOKEN permissions (least privilege), either once at
// the top level or on every job. A workflow without a block runs with the repo default, which
// can be write-all: CodeQL actions/missing-workflow-permissions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.github', 'workflows');

export function missingPermissions(text) {
  const lines = text.split('\n');
  if (lines.some((l) => /^permissions:/.test(l))) return [];
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return ['<no jobs: block>'];
  const jobs = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l)) break; // next top-level key
    const job = l.match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (job) jobs.push({ name: job[1], perms: false });
    else if (jobs.length && /^    permissions:/.test(l)) jobs[jobs.length - 1].perms = true;
  }
  if (!jobs.length) return ['<no jobs found>'];
  return jobs.filter((j) => !j.perms).map((j) => j.name);
}

test('the checker catches a workflow with no permissions and passes top-level or per-job blocks', () => {
  assert.deepEqual(missingPermissions('on: push\njobs:\n  a:\n    runs-on: x\n'), ['a']);
  assert.deepEqual(missingPermissions('on: push\njobs:\n  a:\n    permissions:\n      contents: read\n  b:\n    runs-on: x\n'), ['b']);
  assert.deepEqual(missingPermissions('on: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: x\n'), []);
  assert.deepEqual(missingPermissions('on: push\n'), ['<no jobs: block>']);
});

test('every workflow in .github/workflows declares its token permissions', () => {
  const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0, 'read no workflow files: this check would pass on nothing');
  const bad = files
    .map((f) => [f, missingPermissions(fs.readFileSync(path.join(DIR, f), 'utf8'))])
    .filter(([, jobs]) => jobs.length);
  assert.deepEqual(bad, [], `workflows without permissions: ${JSON.stringify(bad)}`);
});
