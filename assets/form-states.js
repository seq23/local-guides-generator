/**
 * Sending, sent and not-sent states for every form that posts to /api/request-assistance
 * (request page, next-steps pages, homepage callback). One file; the build adds it to each
 * page that has such a form. With it missing or blocked the form still posts natively
 * (lib/plain_form.mjs).
 *
 * lead-guard.js wraps window.fetch and may spend seconds on the human check before the post
 * leaves, so every send carries an abort signal: one we have called failed never leaves later.
 * Nothing is ever sent again by itself, and nothing typed goes anywhere but the post body.
 */
(function () {
  'use strict';
  if (!window.fetch || !window.FormData) return;

  var WAIT_MS = 20000;
  var EMAIL = 'hello@theindustryguides.com';
  var UNKNOWN = 'Could not submit right now. Please try again later or email ' + EMAIL + '.';
  var UNREAD = 'We could not confirm that your request was saved. Please email ' + EMAIL + '.';
  var NO_ANSWER = 'No answer came back, so we cannot confirm it arrived. Everything you typed is still here. Please try again, or email ' + EMAIL + '.';
  // Refusals the server answers with a code and no sentence: the same words the no-JavaScript
  // answer page uses (MESSAGES in lib/plain_form.mjs; tests/request_form/plain_post.test.mjs).
  var WORDS = {
    email: 'Please check your email address, then send it again.',
    contact_required: 'Please add an email address or a phone number, then send it again.',
    consent: 'Please tick the box so we can contact you, then send it again.',
    service_needed: 'Please choose evaluation, therapy or both, then send it again.',
    storage_unavailable: 'We could not save your request just now. Please send it again in a minute.',
    server_error: 'Something went wrong on our side and your request was not saved. Please send it again in a minute.'
  };
  var CHECK = '<svg class="fs-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="24" r="22" fill="#15803d"/><path d="M13 25l7.5 7.5L35.5 17" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var WARN = '<svg class="fs-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M24 3L46 43H2z" fill="#b91c1c"/><path d="M24 18v12" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="24" cy="36.5" r="3" fill="#fff"/></svg>';

  function enhance(form, n) {
    var button = form.querySelector('button[type="submit"]');
    if (!button) return;
    var status = form.querySelector('[role="status"]');
    var label = button.textContent;
    var sending = null; // the send in flight; its stop() ends it as unanswered

    var error = document.createElement('div');
    error.className = 'fs-error';
    error.setAttribute('role', 'alert');
    error.tabIndex = -1;
    error.hidden = true;
    var row = button.closest('.ra-submit-row') || button;
    row.parentNode.insertBefore(error, row);

    var panel = document.createElement('div');
    panel.className = 'fs-panel';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-labelledby', 'fs-title-' + n);
    panel.setAttribute('aria-describedby', 'fs-text-' + n);
    panel.hidden = true;
    panel.innerHTML = CHECK +
      '<h3 id="fs-title-' + n + '">We have your request</h3>' +
      '<p id="fs-text-' + n + '">A person will read it. To delete it, email <a href="mailto:' + EMAIL + '">' + EMAIL + '</a>.</p>' +
      '<button type="button" class="fs-again">Send another request</button>';
    form.parentNode.insertBefore(panel, form.nextSibling);

    function idle() {
      sending = null;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = label;
      if (status) status.textContent = '';
    }

    function failed(words) {
      idle();
      error.innerHTML = WARN + '<div><strong>Your request did not go through</strong><p></p></div>';
      error.querySelector('p').textContent = words;
      error.hidden = false;
      error.focus({ preventScroll: true });
      error.scrollIntoView({ block: 'nearest' });
    }

    function succeeded() {
      idle();
      form.reset();
      form.hidden = true;
      panel.hidden = false;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'center' });
    }

    panel.querySelector('.fs-again').addEventListener('click', function () {
      panel.hidden = true;
      form.hidden = false;
      var first = form.querySelector('select:not([disabled]), input:not([type="hidden"])');
      if (first) first.focus();
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (sending) return;
      var payload = {};
      new FormData(form).forEach(function (v, k) { payload[k] = String(v || ''); });
      error.hidden = true;
      error.textContent = '';
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = 'Sending\u2026';
      if (status) status.textContent = 'Sending your request\u2026';

      var abort = window.AbortController ? new AbortController() : null;
      var timer = null;
      var askedForTick = false;
      var send = {};
      sending = send;

      function answer(outcome, words) {
        if (sending !== send) return; // already given up on
        clearTimeout(timer);
        outcome(words);
      }
      send.stop = function () {
        answer(failed, NO_ANSWER);
        if (abort) abort.abort();
      };
      function wait() {
        timer = setTimeout(function () {
          // The human check is showing a box to tick: that wait is on the visitor, once.
          var box = document.querySelector('.lead-guard');
          if (!askedForTick && box && box.offsetHeight > 0) {
            askedForTick = true;
            if (status) status.textContent = 'Please tick the check box below to send.';
            box.scrollIntoView({ block: 'nearest' });
            wait();
            return;
          }
          send.stop();
        }, WAIT_MS);
      }
      wait();

      fetch('/api/request-assistance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abort ? abort.signal : null
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          // Sent means the server said so. A page or a cut-off body with a 200 is not that.
          if (r.ok && j && j.ok === true) return answer(succeeded);
          answer(failed, (j && (j.message || WORDS[j.error])) || (r.ok ? UNREAD : UNKNOWN));
        });
      }).catch(function () {
        answer(failed, UNKNOWN);
      });
    });

    // Coming back with the Back button can restore a page frozen mid-send.
    window.addEventListener('pageshow', function (event) {
      if (event.persisted && sending) sending.stop();
    });
    idle(); // a browser may restore a disabled button across a reload
  }

  Array.prototype.forEach.call(document.querySelectorAll('form[action="/api/request-assistance"]'), enhance);
})();
