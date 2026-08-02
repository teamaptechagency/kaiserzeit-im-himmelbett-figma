// Everything the generated pages need to behave like a site: fitting the
// fixed-width design to the window, the site-wide language choice, and turning
// the design's nav wording into real links.
(function () {
  'use strict';

  var DESKTOP = 1440, MOBILE = 390;

  // --- fit the fixed-width design to the viewport ---------------------------
  function fit() {
    var vps = document.querySelectorAll('.kz-viewport');
    for (var i = 0; i < vps.length; i++) {
      var vp = vps[i];
      var form = vp.getAttribute('data-form');
      var design = form === 'mobile' ? MOBILE : DESKTOP;
      var avail = document.documentElement.clientWidth;
      // Desktop never scales up past its design width; mobile always fills.
      var scale = form === 'mobile' ? avail / design : Math.min(1, avail / design);
      vp.style.zoom = scale;
    }
  }
  window.addEventListener('resize', fit);
  fit();

  // --- keep the few blocks that need an extra line inside their box ---------
  // Boxes carry the height Figma measured, so the layout cannot drift. A
  // handful of paragraphs still need marginally more room in a browser than
  // they did in Figma; nudge those down in size rather than let them spill
  // over whatever the designer placed underneath.
  function fitText() {
    var nodes = document.querySelectorAll('.kz-viewport h1, .kz-viewport h2, .kz-viewport h3, .kz-viewport h4, .kz-viewport p');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.dataset.kzFitted === '1' || !el.style.height && !el.offsetHeight) continue;
      var designed = el.offsetHeight;
      if (!designed) continue;
      var prev = el.style.height;
      el.style.height = 'auto';
      var natural = el.offsetHeight;
      el.style.height = prev;
      if (natural <= designed + 1) { el.dataset.kzFitted = '1'; continue; }
      // Never shrink far enough to be noticeable next to its neighbours.
      var ratio = Math.max(0.88, designed / natural);
      var base = parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = (base * ratio).toFixed(2) + 'px';
      el.dataset.kzFitted = '1';
    }
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitText);
  else window.addEventListener('load', fitText);

  // --- language ------------------------------------------------------------
  var LANGS = ['en', 'de'];
  var page = document.body.getAttribute('data-kz-page') || 'index';
  var lang = document.body.getAttribute('data-kz-lang') || 'en';

  function urlFor(target, targetLang) {
    var prefix = targetLang === 'en' ? '' : '/' + targetLang;
    return prefix + '/' + (target === 'index' ? '' : target);
  }

  function setLang(next) {
    if (LANGS.indexOf(next) < 0 || next === lang) return;
    try { localStorage.setItem('kz-lang', next); } catch (e) {}
    location.href = urlFor(page, next);
  }
  window.KZ = window.KZ || {};
  window.KZ.page = page;
  window.KZ.lang = lang;
  window.KZ.setLang = setLang;
  window.KZ.urlFor = urlFor;

  // A choice made on one page holds across the site.
  try {
    var saved = localStorage.getItem('kz-lang');
    if (saved && LANGS.indexOf(saved) >= 0 && saved !== lang) { location.replace(urlFor(page, saved)); return; }
  } catch (e) {}

  // --- links ---------------------------------------------------------------
  // The design carries its navigation as plain wording. Match on the text so a
  // German page links to German pages, and so nothing in the markup is rewritten.
  var NAV = {
    en: { 'home': 'index', 'apartments': 'apartments', 'about': 'about', 'about us': 'about', 'location': 'contact', 'contact': 'contact', 'reviews': 'ratings', 'ratings': 'ratings', 'your bookings': 'my-bookings', 'booking': 'booking', 'login / sign up': 'sign-in', 'my bookings': 'my-bookings' },
    de: { 'startseite': 'index', 'home': 'index', 'apartments': 'apartments', 'wohnungen': 'apartments', 'über uns': 'about', 'uber uns': 'about', 'about': 'about', 'kontakt': 'contact', 'contact': 'contact', 'standort': 'contact', 'bewertungen': 'ratings', 'reviews': 'ratings', 'ihre buchungen': 'my-bookings', 'buchung': 'booking', 'booking': 'booking', 'anmelden / registrieren': 'sign-in' },
  };
  var CTA = {
    en: { 'book direct & save 15%': 'booking', 'book this experience': 'booking', 'check availability': 'booking', 'view details': 'residenz', 'show offer': 'apartments', 'contact us': 'contact', 'sign in': 'sign-in', 'sign up': 'sign-up', 'book now': 'booking' },
    de: { 'direkt buchen & 15% sparen': 'booking', 'jetzt buchen': 'booking', 'verfügbarkeit prüfen': 'booking', 'details ansehen': 'residenz', 'angebot anzeigen': 'apartments', 'kontaktieren sie uns': 'contact', 'anmelden': 'sign-in', 'registrieren': 'sign-up' },
  };

  function linkify() {
    var map = NAV[lang] || NAV.en, cta = CTA[lang] || CTA.en;
    var nodes = document.querySelectorAll('[data-kz-el]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.dataset.kzLinked || el.children.length) continue;
      var text = (el.textContent || '').trim().toLowerCase();
      if (!text || text.length > 40) continue;
      var target = map[text] || cta[text];
      if (!target) continue;
      el.dataset.kzLinked = '1';
      el.style.cursor = 'pointer';
      var hit = el.closest('[data-kz-el]');
      (function (dest) {
        hit.addEventListener('click', function (ev) {
          if (document.body.classList.contains('kz-editing')) return;
          ev.preventDefault();
          location.href = urlFor(dest, lang);
        });
      })(target);
    }
  }
  linkify();

  // Language switch: the design shows "EN"/"DE" (or a globe) in the header.
  (function () {
    var nodes = document.querySelectorAll('[data-kz-el]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.children.length) continue;
      var t = (el.textContent || '').trim().toLowerCase();
      if (t !== 'en' && t !== 'de' && t !== 'english' && t !== 'deutsch') continue;
      el.style.cursor = 'pointer';
      // The header carries a single label showing the language you are in, so
      // clicking it has to mean "switch", not "stay where you are".
      (function (named) {
        el.addEventListener('click', function (ev) {
          if (document.body.classList.contains('kz-editing')) return;
          ev.preventDefault();
          setLang(named === lang ? (lang === 'en' ? 'de' : 'en') : named);
        });
      })(t === 'en' || t === 'english' ? 'en' : 'de');
    }
  })();

  document.addEventListener('kz:rendered', function () { fit(); linkify(); fitText(); });
})();
