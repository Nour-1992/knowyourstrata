/*
 * Install the site as an app (December 2026).
 *
 * The site is a progressive web app: /manifest.webmanifest names it, /sw.js
 * makes it installable and shows /offline when there is no connection. The
 * service worker never stores a page, so an installed app always shows the
 * live, checked page, the same as the website.
 *
 * This file does three things:
 *   1. registers /sw.js (not in embeds);
 *   2. makes the header "Get the app" button open the browser's install
 *      prompt where the browser offers one (Chrome, Edge, Android), and the
 *      /app instructions page everywhere else;
 *   3. shows a small bottom bar on phones, once, a few seconds after the page
 *      opens. "Not now" hides it for 30 days. The only thing stored is the
 *      time it was dismissed, in this browser's localStorage under
 *      "kys-app-dismissed". Installing sends one anonymous "app_installed"
 *      count to /api/event, like every other counter on the site.
 * Nothing here runs inside an embedded calculator or an installed app.
 */
(function () {
  var d = document, r = d.documentElement, w = window, nav = w.navigator;
  if (r.classList.contains('kys-embed')) return;

  var standalone = (w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  if (standalone) r.classList.add('kys-standalone');

  if ('serviceWorker' in nav && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    w.addEventListener('load', function () { nav.serviceWorker.register('/sw.js').catch(function () {}); });
  }
  if (standalone) return;

  var ua = nav.userAgent || '';
  var ios = /iPhone|iPad|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  var inApp = /FBAN|FBAV|Instagram|LinkedInApp|Line\//.test(ua);
  var mobile = ios || /Android|Mobi/.test(ua);
  var KEY = 'kys-app-dismissed', DAYS = 30, DELAY = 8000;
  var deferred = null, bar = null, timer = null;
  var quietPage = /starter-pack-full|^\/app(\.html)?$|^\/offline(\.html)?$/.test(location.pathname);

  function dismissedRecently() {
    try { var t = +localStorage.getItem(KEY); return !!t && (Date.now() - t) < DAYS * 864e5; } catch (e) { return false; }
  }
  function remember() { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }
  function countInstall() {
    // Same rule as kys-events.js: a privacy signal means nothing is counted.
    if (nav.globalPrivacyControl === true) return;
    if (nav.doNotTrack === '1' || window.doNotTrack === '1') return;
    try {
      var body = JSON.stringify({ name: 'app_installed', detail: '' });
      if (nav.sendBeacon) nav.sendBeacon('/api/event', new Blob([body], { type: 'application/json' }));
    } catch (e) {}
  }

  function install() {
    if (!deferred) return false;
    var p = deferred; deferred = null;
    p.prompt();
    if (p.userChoice) p.userChoice.then(function (c) { if (!c || c.outcome !== 'accepted') remember(); hideBar(); }).catch(function () {});
    return true;
  }
  w.kysApp = { install: install, canPrompt: function () { return !!deferred; }, ios: ios, inApp: inApp };

  w.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    try { w.dispatchEvent(new Event('kys-app-ready')); } catch (x) {}
    if (mobile) schedule();
  });
  w.addEventListener('appinstalled', function () {
    countInstall(); hideBar(); deferred = null; r.classList.add('kys-standalone');
  });

  d.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('#kysAppBtn') : null;
    if (a && install()) e.preventDefault();
  });

  function schedule() {
    if (bar || timer || quietPage || dismissedRecently()) return;
    timer = setTimeout(function () { timer = null; showBar(); }, DELAY);
  }
  function hideBar() { if (bar && bar.parentNode) bar.parentNode.removeChild(bar); bar = null; }

  function el(tag, attrs, text) {
    var n = d.createElement(tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  }
  function button(cls, text, fn) {
    var b = el('button', { type: 'button', 'class': 'kys-appbar-btn ' + cls }, text);
    b.addEventListener('click', fn);
    return b;
  }

  function showBar() {
    if (bar || dismissedRecently()) return;
    bar = el('div', { 'class': 'kys-appbar no-print', role: 'dialog', 'aria-label': 'Get the Know Your Strata app' });
    bar.appendChild(el('img', { src: '/assets/app/icon-192.png', alt: '', width: '48', height: '48' }));
    var txt = el('div', {});
    txt.appendChild(el('b', {}, 'Get the Know Your Strata app'));
    txt.appendChild(el('p', { 'class': 'kys-appbar-sub' }, 'Every calculator on your home screen, one tap away. Free, no account.'));
    bar.appendChild(txt);
    var act = el('div', { 'class': 'kys-appbar-act' });
    var later = button('kys-appbar-no', 'Not now', function () { remember(); hideBar(); });

    if (deferred) {
      act.appendChild(later);
      act.appendChild(button('kys-appbar-go', 'Install', function () { install(); }));
    } else if (ios) {
      var steps = el('ol', {});
      if (inApp) steps.appendChild(el('li', {}, 'Open this page in Safari first (the menu in the corner, then Open in Safari).'));
      steps.appendChild(el('li', {}, 'Tap the Share button (the square with an arrow).'));
      steps.appendChild(el('li', {}, 'Choose Add to Home Screen, then Add.'));
      bar.appendChild(steps);
      act.appendChild(button('kys-appbar-go', 'Got it', function () { remember(); hideBar(); }));
    } else {
      act.appendChild(later);
      var how = el('a', { href: '/app', 'class': 'kys-appbar-btn kys-appbar-go' }, 'How to install');
      act.appendChild(how);
    }
    bar.appendChild(act);
    d.body.appendChild(bar);
  }

  if (mobile && !quietPage) {
    if (ios) schedule();
    else w.addEventListener('load', function () { setTimeout(function () { if (!deferred) schedule(); }, 1500); });
  }
})();
