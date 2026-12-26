# local-guides-generator — read this first

This repository is the **source** for six canonical guide sites. It renders them; it does not
host hand-written pages. The full working agreement is in [AGENTS.md](AGENTS.md) — read it before
changing anything. This file is the short version of the rules that are easiest to break.

## Company brain

Read `~/Brains/spry.md` before any work (business facts, priorities, voice, settled decisions). New business facts go to the brain via Boss OS, not into this repo or memory. Repo how-tos stay in `docs/`.

## Nothing paid

**Nothing paid.** No model call, probe, API or scheduled job in this repository may cost money.
Every model call goes through the free router (`scripts/lib/free_llm_router.mjs`). Which models
run is the model plan (boss-os `src/shared/models/chains.json`), read by the shared reader
`search-loop/free-reader`, kind 4, `$0` lanes only; `config/llm_routing.json` holds the policy
(`max_cost_usd` at `0`) and no model list (the router refuses one); citation probes are
dispatch-only behind a `confirm_paid` input that defaults to false.

The reasoning, what used to be paid, and the receipts are in
[docs/cost/zero-paid-llm.md](docs/cost/zero-paid-llm.md). The policy is enforced in code and
config by `npm run validate:zero-paid-llm` (scheduled workflows, the routing file, probe
gates), which replays hostile fixtures on every run, so the negative proof never goes stale.

## The sites this repo owns

The six canonical hosts are listed in [REPO_IDENTITY.md](REPO_IDENTITY.md) and configured in
`scripts/lib/pack_site_config.js`. `local-guides-citation-velocity` is a **different**
repository with an adjacent name; see REPO_IDENTITY.md before assuming the two overlap.

## Never edit `dist/`

`dist/` is generated. Fix the generator, the template (`templates/base.html`), the page set
(`data/page_sets/`) or the content data — never the rendered output, which the next build
overwrites. `REPO_IDENTITY.md` makes this a forbidden action, not a preference.

## Freshness dates come from content, never the build clock

`data/cadence/lastmod_ledger.json` records the hash and the real change date of every URL, and
`scripts/lastmod_apply.js` advances a date only when a page's content hash changed.

Site-wide attribution is not per-page content: an element the renderer marks
`data-shared-sources="true"` is normalised out of the hash, because swapping one dead registry
URL printed identically on 84 pages is a repair of the citation, not a refresh of 84 pages
(`npm run validate:shared-sources-hash` proves the marker is honest and the hash ignores it).

**If a build changes that ledger, commit the ledger in the same change.** Every deploy rebuilds
from the committed ledger and throws the working tree away, so an uncommitted ledger makes each
deploy restamp the same pages with the deploy date — which is what put a build date on ~95% of
every sitemap's URLs. Regenerate it for all six sites with `npm run lastmod:refresh`, commit it, and build again:
`npm run validate:lastmod-ledger-currency` fails the build if the
committed ledger no longer matches what the build produced.

## Search loop

The shared search loop runs here on the canonical side only: missing guides, check + repair,
report — never a daily new-page build (owner ruling 1 Nov 2026). See [docs/search-loop.md](docs/search-loop.md).

## Validators are the contract

Add a fix, add a validator, register it in `data/contracts/validator_tiering_policy.json`, and
prove it negatively (break it, watch it fail, restore it). `npm run validate:all` is what CI
runs; `.github/workflows/validate.yml` is the merge gate, three jobs side by side (`validate`,
`forms-browser`, `senior`) so each stays under five minutes; each is stopped at twelve.
`forms-browser` only builds (`LKG_BROWSER_BUILD=1`); `validate` is the job that runs the validators.
The phone walk (`phone-walk.yml`) runs on the pull request, before the merge, as seven jobs per site
side by side (the dead-end crawl in thirds, and the scroll check by browser and screen size).
