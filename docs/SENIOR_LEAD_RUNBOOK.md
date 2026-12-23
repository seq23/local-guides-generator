# Senior lead runbook (memphisseniorcarehomes.com)

D1 database `senior-leads` (id `e36cb56a-6d35-400c-b28f-cd0a148d2e83`) is the system of record; branch previews use `senior-leads-preview`. Code: `lib/senior/`, routes `functions/api/senior-*.js`, wizard `assets/senior-intake.js`. Every new request is emailed to `LEAD_TO` (hello@theindustryguides.com).

Run the queries below with:
`npx wrangler d1 execute senior-leads --remote --config migrations/senior/wrangler.toml --command "<SQL>"`

## A request today (sharing with communities is off)
`lib/senior/sharing.mjs` has `SHARING = false`: no request reaches a community and nothing is sold. A person on our team writes back by hand.
- **Nothing is saved, emailed or logged until the person presses Send.** The questions run on their phone. The only thing posted before Send is the step count to `/api/senior-event` (a random id for the visit, the screen number and the page), with no answers and no contact details.
- A request needs a phone number or an email, and the consent box. It is stored as `received` and you get an email headed "write back to this family". If they gave an email address they get "We have your request" with their reference.
- Medicaid only, or five or more daily tasks, shows the public services screen. They can still ask for a person: that is stored as `unsellable` and emailed to you the same way.
- If storage is down, the person is offline or the form's script is blocked, the screen shows hello@theindustryguides.com. Those messages arrive by email only and are not in the database.
- Every post needs a Cloudflare Turnstile token (`assets/lead-guard.js` adds it; `lib/lead_guard.mjs` checks it) and is limited per IP and per site per day (KV `LEAD_LIMITS`). Secret: `LOCAL_GUIDES_TURNSTILE_SECRET_KEY` (vault and Pages); `scripts/bind_lead_guard.sh` re-applies both bindings.

## Writing back, and the reminder
- Write to the family from hello@theindustryguides.com with licensed communities that may fit. No reply time is promised on the site.
- A request more than one business day old (24 hours, carried past Saturday and Sunday; holidays are not counted) and not marked is named in one email a weekday, "Senior leads waiting for a written reply". It gives the reference and the day it arrived, no family details.
- **After you write back, open the link under that reference and press "I have written back".** Opening the link alone marks nothing. The request keeps its status; the mark is a row in `sends` with `kind = 'answered'`.
- The reminder rides the senior tick (8am Central or later; GitHub often runs the tick hours apart, so it can arrive later in the day). If it cannot be sent, the tick run goes red.
- Everything not yet marked: `SELECT id, created_at, status FROM leads l WHERE status IN ('received','unsellable') AND NOT EXISTS (SELECT 1 FROM sends s WHERE s.lead_id = l.id AND s.kind = 'answered') ORDER BY created_at`

## A family asks to correct or delete
Find the row by its reference or contact: `SELECT * FROM leads WHERE id = '<reference>'`. To delete: `DELETE FROM leads WHERE id = '<reference>'` and `DELETE FROM recipients WHERE email = '<their address>'`, and remove the Airtable row if the mirror is on.

The sections on the seat, invoices and confirmation links below apply only if sharing is switched on again. While it is off, old links say they are closed.

## If sharing is on: confirmation (double opt-in)
- A sellable lead is stored as `pending_confirm`. The family gets one email with a "Confirm my request" link (`/api/senior-confirm`). Nothing goes to any community and no follow-up is scheduled until they press it; then the lead is routed and you get a "Senior lead confirmed" email.
- A phone-only lead cannot be confirmed by email: the lead notice says NOT ROUTED YET and carries the same link. Call the family, then open the link and press Confirm.
- Waiting leads: `SELECT id, created_at, email <> '' AS has_email FROM leads WHERE status = 'pending_confirm'`. Links expire after 14 days.

## Switch the exclusive seat on or off
1. The community pays through `POST /api/senior-seat-checkout {"facility_id":"<id>"}`. That returns a Stripe link for $249/month with 60 free days. It is limited per IP and per site per day (`CAPS['seat-checkout']` in `lib/abuse_guard.mjs`; over is 429, no `LEAD_LIMITS` store is 503 and Stripe is never called), and asking twice the same day for the same community and email returns the same Stripe session. When they pay, you get a "Seat paid" email with the exact line to paste, and Stripe ends the subscription after 6 months on its own (`cancel_at`).
2. Edit `data/senior_seat.json`. To switch it on: `{"active":true,"facility_id":"<id>","start":"YYYY-MM-DD","end":"YYYY-MM-DD"}` (6 months at most; there is no lead cap). To switch it off: `{"active":false}`. Merge the change and the deploy follows on its own. `senior_seat_schema_contract.js` rejects a malformed file or a term longer than 6 months.
3. While a seat is on, each lead that fits the seat holder goes to them alone, in full. If they click **Pass**, or do not click within 72 hours, the lead goes to the open round. It also goes to the open round if they click **Working it** and the family says "not yet" at day 30.

## Read the invoice evidence
- Accepts (who took a lead, on which terms, and when): `SELECT lead_id, facility_id, option, status, accepted_at, released_at, stripe_session_id, refund_id FROM accepts ORDER BY id DESC`. `option='rent'` means you invoice one month's rent when the resident moves in. `flat` was already paid by card. `late` means they clicked after five communities had accepted; a late payment is refunded automatically.
- Move-ins (the invoice trigger): `SELECT id, outcome, outcome_facility_id, outcome_at FROM leads WHERE outcome = 'moved_in'`. The "Move-in reported" email says whether to invoice.
- Seat history: `SELECT * FROM seat_events ORDER BY id DESC`. Every email attempt: `SELECT * FROM sends ORDER BY id DESC`. Teasers: `SELECT lead_id, facility_id, sent_at, send_error FROM teasers`.
- Unsellable leads (Medicaid only, or tier 3, which is a skilled-nursing level of care): `SELECT id, unsellable_reason, created_at FROM leads WHERE status = 'unsellable'`.

## Funnel numbers
`curl -s -H "x-senior-tick-token: <SENIOR_TICK_TOKEN>" "https://memphisseniorcarehomes.com/api/senior-funnel?days=7"` returns counts with no personal details. It covers intake starts, results shown, leads, unsellable leads and their reasons, teasers, accepts (flat, rent, late), releases, passes, follow-up outcomes and the seat state. It also gives per-screen drop-off and leads grouped by page_kind/page_slug and by src.
Screen numbers: the family flow runs 1-11 (who → contact), the off-ramp is 12, off-ramp done is 13 and thanks is 14. The discharge-planner flow runs 21-26.

## A community says "no referral fees"
In `data/listings/senior-living/facilities.json`, add `"no_teasers": true` to that community's row, then merge. The community stays in the list families see, but it gets no more teasers. Anyone who uses an email's unsubscribe link is also suppressed at once (`recipients.unsubscribed_at`).

## Facility fields the matcher reads (`assets/senior-match.js`)
- **id:** `id`, then `slug`, then `license_number`, then name + ZIP.
- **Contact and location:** `name`, `phone`, `email`, `zip`, `lat`/`lng`.
- **Memory care:** `memory_care`, or a `care_types` or `services` list that includes "memory care".
- **Monthly rate:** `rate_min`/`rate_max`. A blank rate never excludes a community.
- **Teasers:** `no_teasers`.

The site publishes this file at `/data/facilities.json`.

## Clock, secrets, setup
- **Clock:** `.github/workflows/senior_tick.yml` POSTs `/api/senior-tick` every 15 minutes. It sends the weekday reminder above and, only while sharing is on, handles 72-hour releases, teaser retries and the day 30/60/90 follow-ups.
- **Checkout health (18 Dec 2026):** `GET /api/senior-checkout-health` answers 200 `{"status":"OK","mode":"live","checked":2,"broken":[]}` only while both products (flat $800 lead, $249/month seat) have an active price found by lookup key with the exact amount and billing shape, an active product, and `livemode` matching the key. `BROKEN` or `UNKNOWN` (Stripe unreachable) is 503. `scripts/ops/live_check.mjs` reads it after every deploy and fails with `NAMED STOP [CHECKOUT_NOT_CONFIGURED]`. A new product on sale goes into `CHECKOUT_PRODUCTS` in `lib/senior/checkout_health.mjs`; a new selling host into `CHECKOUT_HOSTS`.
- **Pages secrets:** `STRIPE_SECRET_KEY` (live in production, test in preview), `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `SENIOR_POSTAL_ADDRESS` and `SENIOR_TICK_TOKEN` (also a GitHub secret). `lib/senior/env.mjs` explains each name. The D1 binding and `LEAD_TO` are set by `scripts/senior/bind_pages.sh`.
- **Stripe:** `scripts/senior/stripe_setup.mjs` is idempotent and safe to re-run. The webhook signing secret is in the vault as `stripe-industry-guides-webhook-secret`.
