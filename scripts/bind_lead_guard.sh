#!/usr/bin/env bash
# Bind the lead gate (lib/lead_guard.mjs) to every Pages project that serves a lead form:
# the LEAD_LIMITS KV namespace (local-guides-lead-limits) and the Turnstile secret
# LOCAL_GUIDES_TURNSTILE_SECRET_KEY. Idempotent; PATCH merges, so other bindings and vars
# are untouched. Run from boss-os so the vault injects the keys:
#   cd ~/GitHub/boss-os && npm run -s vault:run -- bash ~/GitHub/local-guides-generator/scripts/bind_lead_guard.sh
# The Turnstile widget is "local-guides-leads" (site key in assets/lead-guard.js); its
# hostnames are the six guide domains, memphisseniorcarehomes.com and theindustryguides.com.
#
# Production gets the real secret only where it is missing (a bound live secret is never
# rewritten). Preview (28 Nov 2026), so a form change can be
# proven with a marked TEST submission before it lands:
#   - the five guide projects (request-assistance only) get Cloudflare's published
#     always-pass TEST secret plus the production lead table (base and table copied from
#     production, token AIRTABLE_LKG_LEADS_TOKEN). lib/lead_guard.mjs takes only leads whose
#     email local part has "+test" there, and the row's Notes say NOT A LEAD.
#   - senior-living and citation-velocity keep the real secret on preview (the senior
#     pipeline mails families and communities; it never runs with the bot check off).
set -euo pipefail
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN missing (vault)}"
: "${LOCAL_GUIDES_TURNSTILE_SECRET_KEY:?LOCAL_GUIDES_TURNSTILE_SECRET_KEY missing (vault)}"
: "${AIRTABLE_LKG_LEADS_TOKEN:?AIRTABLE_LKG_LEADS_TOKEN missing (vault)}"
export ACCOUNT=8d147e242033699dd37c6f5a451f48d2
export KV_ID=230f27631c07480a8a2b7b11362f53f7
python3 - <<'PY'
import json, os, sys, urllib.request
A, T, S, KV = os.environ['ACCOUNT'], os.environ['CLOUDFLARE_API_TOKEN'], os.environ['LOCAL_GUIDES_TURNSTILE_SECRET_KEY'], os.environ['KV_ID']
AT = os.environ['AIRTABLE_LKG_LEADS_TOKEN']
TEST_SECRET = '1x0000000000000000000000000000000AA'  # Cloudflare's published always-pass test secret (public by design)
preview_test = ['local-guides-generator-pi', 'local-guides-generator-dentistry', 'local-guides-generator-neuro',
                'local-guides-generator-trt', 'local-guides-generator-uscis-medical']
preview_real = ['local-guides-generator-senior-living', 'local-guides-citation-velocity']
if S.startswith(('1x0', '2x0', '3x0')):
    sys.exit('NAMED STOP [TURNSTILE_TEST_SECRET_ON_PRODUCTION]: the vault LOCAL_GUIDES_TURNSTILE_SECRET_KEY is a Cloudflare test secret')
def call(p, method='GET', body=None):
    req = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{A}/pages/projects/{p}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Bearer ' + T, 'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(req))
def secret(v): return {"type": "secret_text", "value": v}
kv = {"LEAD_LIMITS": {"namespace_id": KV}}
bad = 0
for p in preview_test + preview_real:
    prod = {"kv_namespaces": kv, "env_vars": {"LOCAL_GUIDES_TURNSTILE_SECRET_KEY": secret(S)}}
    prev = {"kv_namespaces": kv, "env_vars": {"LOCAL_GUIDES_TURNSTILE_SECRET_KEY": secret(S)}}
    have = call(p)['result']['deployment_configs']['production']
    live = have.get('env_vars') or {}
    if 'LEAD_LIMITS' in (have.get('kv_namespaces') or {}) and 'LOCAL_GUIDES_TURNSTILE_SECRET_KEY' in live:
        prod = {}  # already bound: a live secret is never rewritten by this script
    if p in preview_test:
        base, table = (live.get(k, {}).get('value', '') for k in ('AIRTABLE_BASE_ID', 'AIRTABLE_TABLE_NAME'))
        if not base or not table:
            print(p, 'FAILED: production has no AIRTABLE_BASE_ID/AIRTABLE_TABLE_NAME to copy'); bad += 1; continue
        prev["env_vars"] = {"LOCAL_GUIDES_TURNSTILE_SECRET_KEY": secret(TEST_SECRET), "AIRTABLE_API_TOKEN": secret(AT),
                            "AIRTABLE_BASE_ID": {"type": "plain_text", "value": base}, "AIRTABLE_TABLE_NAME": {"type": "plain_text", "value": table}}
    d = call(p, 'PATCH', {"deployment_configs": {**({"production": prod} if prod else {}), "preview": prev}})
    c = d['result']['deployment_configs']
    ok = d['success'] and all('LEAD_LIMITS' in (c[e].get('kv_namespaces') or {}) and 'LOCAL_GUIDES_TURNSTILE_SECRET_KEY' in (c[e].get('env_vars') or {}) for e in ('production', 'preview'))
    if p in preview_test: ok = ok and 'AIRTABLE_API_TOKEN' in (c['preview'].get('env_vars') or {})
    print(p, ('ok' if ok else 'FAILED') + (' (preview: test keys + lead table)' if p in preview_test else ' (preview: real secret)'))
    bad += 0 if ok else 1
sys.exit(1 if bad else 0)
PY
