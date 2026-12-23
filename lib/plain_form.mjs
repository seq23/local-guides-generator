/**
 * The second way in to POST /api/request-assistance: an ordinary browser form
 * post, for when the page's submit script did not run (a build dropped it, an ad
 * blocker or a flaky phone connection lost it, an old cached page).
 *
 * The post goes through the SAME pipeline as the script's JSON post (bot check,
 * state stops, limits, storage); this file only reads the fields and turns the
 * JSON answer into a page a person can read. A native post carries no bot-check
 * token, so the first answer is one more step: the same request, the Turnstile
 * box, and a Send button. The bot check is never skipped. If it cannot run (no
 * JavaScript, or Cloudflare blocked), the page says to email us.
 *
 * Nothing typed here is ever put in a URL or a log, and the pages are no-store.
 */

import { CONTACT, PREVIEW_HOST } from './lead_guard.mjs';

// Same two keys and same preview rule as assets/lead-guard.js (tests/request_form/plain_post.test.mjs compares them).
export const LIVE_SITEKEY = '0x4AAAAAAFx6PYhiV4u_BR22';
export const TEST_SITEKEY = '1x00000000000000000000AA';

const MAX_BODY = 20000;
const FIELDS = [
  'provider_type', 'service_needed', 'email', 'phone', 'zip', 'consent', 'website', 'src', 'intent_type', 'button_source',
  'vertical_key', 'page_kind', 'page_slug', 'market_slug', 'sponsor_slug', 'sponsor_scope', 'campaign_slug', 'lead_target'
];
// Shown as inputs she can correct; every other field rides along hidden.
const VISIBLE = new Set(['service_needed', 'email', 'phone', 'zip', 'consent', 'website']);

const MESSAGES = {
  email: 'Please check your email address, then send it again.',
  contact_required: 'Please add an email address or a phone number, then send it again.',
  consent: 'Please tick the box so we can contact you, then send it again.',
  service_needed: 'Please choose evaluation, therapy or both, then send it again.',
  provider_type: 'Please go back to the form, choose what you need, and send it again.',
  bot_check: 'The check did not pass or it expired. Please send it again.',
  storage_unavailable: 'We could not save your request just now. Please send it again in a minute.',
  server_error: 'Something went wrong on our side and your request was not saved. Please send it again in a minute.',
  rate_limited: 'Too many requests from here today.',
  too_large: 'That was too much text for this form.',
  cross_site: 'Please send your request from our own form.'
};
// Answers that sending again cannot change: no form on the page, only the way to reach us.
const FINAL = new Set(['provider_type', 'state_not_served', 'rate_limited', 'too_large', 'cross_site']);

export function isPlainPost(contentType) {
  return String(contentType || '').toLowerCase().startsWith('application/x-www-form-urlencoded');
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function crossSite(request) {
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return false;
  try { return new URL(origin).host !== new URL(request.url).host; } catch (_) { return true; }
}

const CONTACT_LINE = `<p>You can also email us at <a href="mailto:${CONTACT}">${CONTACT}</a> and a person will read it.</p>`;

function page(status, title, inner) {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' +
    `<title>${esc(title)}</title><style>` +
    ':root{color-scheme:light dark;--bg:#fff;--fg:#17202a;--line:#8a94a0;--btn:#14532d;--btnfg:#fff}' +
    '@media(prefers-color-scheme:dark){:root{--bg:#11161c;--fg:#eef1f4;--line:#7d8894;--btn:#86d6a4;--btnfg:#0b1f12}}' +
    'body{margin:0;padding:24px 10px;background:var(--bg);color:var(--fg);font:17px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:break-word}' +
    'main{max-width:460px;margin:0 auto}h1{font-size:1.4rem;line-height:1.25}a{color:inherit}' +
    'label{display:block;margin:14px 0}input,select{box-sizing:border-box;width:100%;margin-top:4px;padding:11px;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px}' +
    'label.tick{display:flex;gap:10px;align-items:flex-start}label.tick input{width:22px;height:22px;flex:none;margin:2px 0 0}' +
    'button{width:100%;margin-top:14px;padding:14px;font:inherit;font-weight:700;color:var(--btnfg);background:var(--btn);border:0;border-radius:8px}' +
    'button[disabled]{opacity:.6}.alert{font-weight:700}' +
    `</style></head><body><main><h1>${esc(title)}</h1>${inner}<p><a href="/">Back to the guide</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'x-frame-options': 'DENY'
    }
  });
}

function confirmForm(request, body) {
  const sitekey = PREVIEW_HOST.test(new URL(request.url).hostname) ? TEST_SITEKEY : LIVE_SITEKEY;
  const hidden = FIELDS.filter((n) => !VISIBLE.has(n) && body[n])
    .map((n) => `<input type="hidden" name="${n}" value="${esc(body[n])}">`).join('');
  const service = body.service_needed !== undefined || /evaluation or therapy/.test(body.provider_type || '')
    ? '<label>Are you looking for an evaluation, therapy, or both?<select name="service_needed" required><option value="">Choose one</option>' +
      [['evaluation', 'Evaluation'], ['therapy', 'Therapy'], ['both', 'Both']]
        .map(([v, t]) => `<option value="${v}"${body.service_needed === v ? ' selected' : ''}>${t}</option>`).join('') +
      '</select></label>'
    : '';
  const field = (name, label, attrs) => `<label>${label}<input name="${name}" ${attrs} value="${esc(body[name])}"></label>`;
  return (body.provider_type ? `<p>You asked for: <strong>${esc(body.provider_type)}</strong></p>` : '') +
    '<form id="confirm-form" method="post" action="/api/request-assistance">' + hidden +
    '<input type="hidden" name="confirm_step" value="1">' +
    '<input type="text" name="website" value="" style="display:none" tabindex="-1" autocomplete="off" aria-hidden="true">' +
    service +
    field('email', 'Email', 'type="email" autocomplete="email"') +
    field('phone', 'Phone (optional)', 'type="tel" autocomplete="tel"') +
    field('zip', 'ZIP', 'inputmode="numeric" autocomplete="postal-code"') +
    `<label class="tick"><input type="checkbox" name="consent" value="on" required${body.consent ? ' checked' : ''}><span>Email or call me about this request. I understand this site gives general information, not medical or legal advice.</span></label>` +
    `<div class="cf-turnstile" data-sitekey="${sitekey}" data-size="flexible" data-theme="auto"></div>` +
    '<p class="alert" id="check-note" role="alert"></p>' +
    '<button type="submit">Send my request</button>' +
    '</form>' +
    '<p><a href="/privacy/">Privacy</a></p>' +
    `<noscript><p class="alert">The last step needs JavaScript, which is off or blocked here. Your request has not been sent. Please email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p></noscript>` +
    '<script>(function(){var f=document.getElementById("confirm-form"),n=document.getElementById("check-note"),b=f.querySelector("button");' +
    `var blocked="The check could not load, so your request has not been sent. Please email ${CONTACT}.";` +
    'window.__checkBlocked=function(){n.textContent=blocked};' +
    'f.addEventListener("submit",function(e){var t=f.querySelector(\'[name="cf-turnstile-response"]\');' +
    `if(!t||!t.value){e.preventDefault();n.textContent=window.turnstile?"The check is not finished yet. Wait for it above the button, then press Send again. If it never appears, email ${CONTACT}.":blocked;return}` +
    'b.disabled=true});window.addEventListener("pageshow",function(){b.disabled=false})})();</script>' +
    '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer onerror="window.__checkBlocked()"></script>';
}

function answer(request, body, status, data, confirmStep) {
  if (data.ok) {
    return page(200, 'We have your request', `<p>A person will read it. To delete it, email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`);
  }
  const code = data.error;
  // The first tokenless post is the normal path without the page's script, not a failure.
  if (code === 'bot_check' && status === 400) {
    return confirmStep
      ? page(400, 'Your request is not sent yet', `<p class="alert">The check did not finish. Wait for it above the button, then press Send.</p>${confirmForm(request, body)}${CONTACT_LINE}`)
      : page(200, 'One last step', `<p>Your request is not sent yet. Complete the check below, then press Send.</p>${confirmForm(request, body)}${CONTACT_LINE}`);
  }
  const message = (code === 'bot_check' ? MESSAGES.bot_check : data.message || MESSAGES[code]) || MESSAGES.server_error;
  const form = FINAL.has(code) ? '' : confirmForm(request, body);
  // We cannot take a request from a stopped state by email either, so that page does not ask for one.
  const contact = code === 'state_not_served' ? '' : CONTACT_LINE;
  return page(status, 'Your request was not sent', `<p class="alert">${esc(message)}</p>${form}${contact}`);
}

/**
 * `handleLead(context, body)` is the endpoint's one pipeline; it answers with a JSON Response.
 * `stateRefusal(request, body)` is its ZIP stop, asked first: the check page offers our email
 * address, and someone we cannot take a request from must not be sent there.
 */
export async function handlePlainPost(context, handleLead, stateRefusal) {
  const request = context.request;
  try {
    if (crossSite(request)) return answer(request, {}, 403, { error: 'cross_site' });
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return answer(request, {}, 413, { error: 'too_large' });
    const raw = await request.text();
    if (raw.length > MAX_BODY) return answer(request, {}, 413, { error: 'too_large' });
    const params = new URLSearchParams(raw);
    const body = {};
    for (const name of FIELDS) if (params.has(name)) body[name] = params.get(name).slice(0, 240);
    const token = params.get('cf-turnstile-response');
    if (token) body['cf-turnstile-response'] = token.slice(0, 4096);
    const stopped = stateRefusal(request, body);
    if (stopped) return answer(request, body, 403, stopped);
    const res = await handleLead(context, body);
    return answer(request, body, res.status, await res.json(), params.has('confirm_step'));
  } catch (_) {
    return page(500, 'Your request was not sent', `<p class="alert">${MESSAGES.server_error}</p>${CONTACT_LINE}`);
  }
}
