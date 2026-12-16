/*
 * Know Your Strata service worker (December 2026).
 *
 * Its only jobs are to make the site installable as an app and to show
 * /offline when a page cannot be reached. It deliberately caches no page:
 * every answer on this site must come from the live page that was checked
 * against the law, never from a stored copy that could be out of date.
 * Bump VERSION whenever /offline or the icons change.
 */
var VERSION = 'kys-sw-1';
var OFFLINE = '/offline';

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll([OFFLINE, '/assets/app/icon-192.png']);
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  e.respondWith(fetch(req).catch(function () {
    return caches.match(OFFLINE).then(function (r) { return r || new Response('You are offline.', { headers: { 'Content-Type': 'text/plain' } }); });
  }));
});
