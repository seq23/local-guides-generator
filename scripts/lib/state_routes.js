'use strict';

function stateRoute(abbr, child) {
  const hub = 'states/' + String(abbr).toUpperCase(); // live state URLs are uppercase (/states/TX/); changing case needs 301s first
  return child ? hub + '/' + child : hub;
}

function stateAbbrFromRoute(route) {
  const match = String(route || '').match(/^\/?states\/([a-z]{2})\/?$/i);
  return match ? match[1].toUpperCase() : null;
}

module.exports = { stateRoute, stateAbbrFromRoute };
