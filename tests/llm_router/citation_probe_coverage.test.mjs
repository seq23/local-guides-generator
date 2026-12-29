import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { PACK_SITE_CONFIG } = require('../../scripts/lib/pack_site_config.js');
const senior = require('../../scripts/lib/senior_fanout.js');
const json = rel => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
const config = json('data/signals/citation_probe_config.json');
const fixture = json(config.queries_file);
const production = Object.entries(PACK_SITE_CONFIG).filter(([k]) => k !== 'starter');
const hosts = production.map(([, v]) => new URL(v.siteUrl).hostname).sort();

test('citation probe covers every production pack, never a preview or starter host', () => {
  assert.deepEqual([...config.owned_domains].sort(), hosts);
  assert.equal(fixture.queries.length, fixture.per_pack * production.length);
  for (const [key, v] of production) {
    const rows = fixture.queries.filter(r => r.pack === key);
    assert.equal(rows.length, fixture.per_pack, key);
    assert.ok(rows.every(r => r.host === new URL(v.siteUrl).hostname));
    assert.equal(new Set(rows.map(r => r.query.toLowerCase())).size, rows.length);
  }
});

test('the existing 25-query manual budget includes all six packs and Memphis queries are real targets', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/citation_probe.yml'), 'utf8');
  assert.match(workflow, /llm_citation_probe\.mjs --limit 25\b/);
  const first = fixture.queries.slice(0, 25);
  assert.deepEqual([...new Set(first.map(r => r.host))].sort(), hosts);
  const seniorQueries = new Set(senior.expandQueries().map(q => q.query));
  assert.ok(first.filter(r => r.pack === 'senior_living').length >= 4);
  for (const row of fixture.queries.filter(r => r.pack === 'senior_living')) {
    assert.ok(seniorQueries.has(row.query), row.query + ' is outside the existing fanout universe');
  }
});

test('query fixture is reproduced by the actual entry point without writes', () => {
  const result = spawnSync(process.execPath, ['scripts/citation_probe_queries_emit.js', '--check'], {
    cwd: root, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /36 queries verified/);
});
