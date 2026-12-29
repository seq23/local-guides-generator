# 08 — Citation probe and answer shape

## Why this exists

Every statement this repo could make about AI visibility was inference from
proxies. Nothing had ever asked an answer engine a question and recorded whether
it cited us. `scripts/llm_citation_probe.mjs` is that measurement.

Alongside it, `scripts/validation/answer_shape_contract.js` enforces the shape an
answer engine can actually lift from a page. Before it, every answer block on
every page opened with the heading `Short answer`, which matches no query, and
the span underneath it was 33 words on a city page and 71 on the home page —
below the floor where a quote stands on its own, and above the ceiling where an
extractor truncates it mid-clause.

## The answer shape contract

Four properties, checked on every rendered page that carries an answer surface:

1. the heading directly above the span ends in `?` — it is the searcher's
   question, not a label;
2. the span is 40–60 words;
3. it begins inside the first 100 words of `<main>`;
4. it does not open with a pronoun pointing outside itself.

It also asserts that every page with an answer surface carries a
`recommendation_summary` block, since the same pass seats both.

Pages with no answer surface — the legal, contact and operator pages — are
counted and exempted. They have no searcher question, and inventing one for them
would be filler.

```bash
npm run validate:answer-shape        # against dist/
```

It runs in the `hard_fail` tier, so `npm run validate:all` and `npm run qa:final`
both cover it.

The spans themselves are emitted by `renderCitationSummaryZoneHtml` and
`renderDedicatedNextStepsHubHtml` in `scripts/build_city_sites.js`, composed by
`composeAnswerSpan` from sentences the page already carries. For guide pages
those sentences are the curated per-guide entries in
`data/contracts/guide_enhancement_registry.json`, which is why eight guides carry
eight different answers rather than one sentence with the title swapped in.

## The recommendation_summary block

`scripts/retrofit_recommendation_summary.js` seats a short statement of what the
page recommends, high on the page, built entirely from that page's own content.

Two rules are load-bearing:

- `BLOCK_RE` is anchored to the block's own closing `div`. A greedy version of
  this pattern in a sibling repo deleted real page content and stripped 30
  disclosed affiliate links. Do not loosen that anchor.
- Nothing is generated. A page whose recommendation cannot be located is
  reported and skipped, never given a placeholder.

It runs after `build_city_sites.js` and **before** `install_clarity.js` in both
`scripts/build_all_packs.js` and the `build` npm script. That ordering is not
cosmetic: `lastmod_apply.js` hashes the rendered page to decide whether its
content changed, so every step that mutates a page must run before the hash, and
both pipelines must hash at the same point. Running `build_all_packs.js` and then
`npm run build` must report `0 advanced` — if it reports otherwise, a mutating
step has moved.

```bash
npm run retrofit:recommendation-summary   # dry run, reports coverage and skips
```

## The citation probe

```bash
npm run probe:queries      # recompile the existing target queries
node scripts/citation_probe_queries_emit.js --check   # verify the committed fixture
```

- `data/signals/citation_probe_config.json` lists all six canonical production
  hosts. `local-guides-generator.pages.dev` is the starter pack training sandbox,
  not a production site.
- The fixture is compiled from `data/community/query_compiler/` and the
  source-backed `data/fanout/senior_living_query_universe.json`. It interleaves
  the six packs so the existing 25-query sample includes Memphis. The
  fixture and sample composition changed; compare historic results with
  that difference in mind.
- `data/signals/llm_citation_observations.json` and the status receipt record
  observations or named stops. The free knowledge-mode signal is an unprompted
  brand/domain mention only, not evidence of a live web citation.

### Zero-spend and retrieval boundary (owner policy, 11 Oct 2026)

The probe is **dispatch-only**: `.github/workflows/citation_probe.yml` has a
`confirm_paid` input which defaults to false and is required even for the
allowed $0 knowledge-mode model panel. Grounded web requests, paid fallback
and scheduled probes are refused by the zero-paid router and validation.
Do not add a probe step to Rotating Refresh; no paid or grounded run is
authorized. A human can separately check fresh ChatGPT Search responses for
verifiable citations without invoking the probe workflow.

## Freshness dates

`scripts/reseed_lastmod_from_git.js` reseeds `data/cadence/lastmod_ledger.json`
from real git history — `lastmod` from the newest commit that touched the files a
page is rendered from, `first_seen` from the oldest commit that added one. It
refuses to run against a shallow clone, because `git log` there returns the graft
boundary for every path and would stamp one wrong date across the whole library.

It never invents a date: a URL whose sources cannot be resolved keeps its
existing entry and is listed in the report.

```bash
npm run reseed:lastmod            # dry run
npm run reseed:lastmod -- --apply
```
