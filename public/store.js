// Loads whatever the client has changed and applies it over the generated
// pages. Read-only for everyone; the editing tools load on top of this only
// once a key is present.
//
// Nothing here edits the generated markup. Copy is swapped as text content,
// backgrounds are applied through an injected stylesheet, and photos replace
// the src of the <img> the renderer already put there.
(function () {
  'use strict';

  var KZ = window.KZ = window.KZ || {};
  var page = document.body.getAttribute('data-kz-page') || 'index';
  var lang = document.body.getAttribute('data-kz-lang') || 'en';

  KZ.state = { images: {}, texts: {}, styles: {}, notes: {} };
  KZ.page = page;
  KZ.lang = lang;

  // --- keys ----------------------------------------------------------------
  // Copy is keyed on the wording the design shipped with, never on a position:
  // the key then survives the designer reordering a section, the same wording
  // in the desktop header and the phone menu changes together, and a German
  // edit cannot leak into English because the language is in the key.
  function textNodes() {
    return document.querySelectorAll('.kz-viewport h1, .kz-viewport h2, .kz-viewport h3, .kz-viewport h4, .kz-viewport p');
  }

  // Record the template's own wording once, before anything is applied, so the
  // second edit of a slot rewrites the same key instead of making a new one.
  (function captureOriginals() {
    var nodes = textNodes();
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].dataset.kzOrig === undefined) nodes[i].dataset.kzOrig = nodes[i].textContent;
    }
  })();

  KZ.textKey = function (el) {
    var orig = el.dataset.kzOrig;
    return orig === undefined ? null : page + ' | ' + lang + ' | ' + orig;
  };
  KZ.styleKey = function (el) { return page + '|' + el.dataset.kzEl; };
  KZ.slotFor = function (el) { return page + '-' + el.dataset.kzEl; };

  // --- applying ------------------------------------------------------------

  var sheet = document.createElement('style');
  sheet.id = 'kz-overrides';
  document.head.appendChild(sheet);

  function cssFor(key, value, designBg) {
    var el = key.split('|')[1];
    if (!/^\d+$/.test(el)) return '';
    var sel = '[data-kz-el="' + el + '"]';
    var decls = [];
    var layers = [];

    if (value.overlay && value.strength) {
      // A tint drawn as an element on top would dim the headline along with
      // the photo. As a background layer it paints behind the text.
      var c = value.overlay === 'light' ? '255,255,255' : '0,0,0';
      var t = 'rgba(' + c + ',' + value.strength + ')';
      layers.push('linear-gradient(' + t + ',' + t + ')');
    }
    // A tint on its own must not wipe the photo the design already had there.
    if (value.image) layers.push('url("' + value.image.replace(/["\\]/g, '') + '")');
    else if (layers.length && designBg && designBg !== 'none') layers.push(designBg);
    if (layers.length) {
      decls.push('background-image:' + layers.join(',') + ' !important');
      decls.push('background-size:cover !important');
      decls.push('background-position:center !important');
      decls.push('background-repeat:no-repeat !important');
    }
    if (value.color) decls.push('background-color:' + value.color + ' !important');

    var rules = decls.length ? sel + '{' + decls.join(';') + '}' : '';
    // Sections that carry their photo as a child element rather than a CSS
    // background cannot be tinted that way, so those get an opacity control.
    if (value.photo != null) rules += sel + '>.kz-fill{opacity:' + value.photo + ' !important}';
    return rules;
  }

  KZ.applyStyles = function () {
    // Drop back to the design first so what is read below is the page's own
    // background rather than whatever the last pass wrote.
    sheet.textContent = '';
    var out = '';
    for (var key in KZ.state.styles) {
      if (key.indexOf(page + '|') !== 0) continue;
      var el = document.querySelector('[data-kz-el="' + key.split('|')[1] + '"]');
      if (el && el.dataset.kzBg === undefined) el.dataset.kzBg = getComputedStyle(el).backgroundImage;
      out += cssFor(key, KZ.state.styles[key], el && el.dataset.kzBg);
    }
    sheet.textContent = out;
  };

  KZ.applyTexts = function () {
    var nodes = textNodes();
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var key = KZ.textKey(el);
      if (!key) continue;
      var replacement = KZ.state.texts[key];
      var want = replacement === undefined ? el.dataset.kzOrig : replacement;
      // Only touch the DOM when it differs: writing on every pass would drop
      // the caret while someone is typing into that very node.
      if (el.textContent !== want) el.textContent = want;
    }
  };

  KZ.applyImages = function () {
    var nodes = document.querySelectorAll('.kz-viewport [data-kz-el]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var url = KZ.state.images[KZ.slotFor(el)];
      if (!url) continue;
      var img = el.querySelector('img.kz-fill');
      if (img && img.parentElement === el) {
        if (img.getAttribute('src') !== url) img.setAttribute('src', url);
      } else {
        el.style.backgroundImage = 'url("' + url + '")';
        el.style.backgroundSize = 'cover';
        el.style.backgroundPosition = 'center';
      }
    }
  };

  KZ.applyAll = function () {
    KZ.applyTexts();
    KZ.applyStyles();
    KZ.applyImages();
    document.dispatchEvent(new CustomEvent('kz:rendered'));
  };

  // --- server --------------------------------------------------------------

  KZ.key = null;
  try { KZ.key = localStorage.getItem('kz-key'); } catch (e) {}

  function adopt(data) {
    if (!data) return false;
    KZ.state = {
      images: data.images || {}, texts: data.texts || {},
      styles: data.styles || {}, notes: data.notes || {},
    };
    KZ.applyAll();
    return true;
  }

  KZ.load = function () {
    return fetch('/api/state', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { if (!adopt(data)) throw new Error('no api'); })
      .catch(function () {
        // No backend. If the work has already been pulled into the repo, the
        // pages render the client's final version straight from disk; if not,
        // they stand on their own with the design's own copy and photos.
        return fetch('/assets/uploads/state.json', { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(adopt)
          .catch(function () { KZ.applyAll(); });
      });
  };

  KZ.save = function (patch) {
    return fetch('/api/content', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-kz-key': KZ.key || '' },
      body: JSON.stringify(patch),
    }).then(function (r) {
      return r.json().then(function (body) {
        if (!r.ok) throw new Error(body.error || ('save failed: ' + r.status));
        if (body.texts) { KZ.state.texts = body.texts; KZ.state.styles = body.styles; KZ.state.notes = body.notes; }
        return body;
      });
    });
  };

  // Checked against the server rather than in the browser, so a wrong key
  // fails at the prompt instead of at the first upload. An empty patch is
  // already an authorised no-op, so this needs no extra endpoint.
  KZ.verify = function (candidate) {
    return fetch('/api/content', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-kz-key': candidate },
      body: '{}',
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  };

  KZ.signOut = function () {
    KZ.key = null;
    try { localStorage.removeItem('kz-key'); } catch (e) {}
    location.href = location.pathname;
  };

  // ?edit=1 is a way in for someone who has not signed in on this browser yet;
  // it still has to produce a key, so it opens the prompt rather than loading
  // tools whose every save would be rejected.
  KZ.autoSignIn = /[?&]edit=1/.test(location.search);
  var wantsEditor = !!KZ.key;

  KZ.load().then(function () {
    // The sign-in affordance is offered on every page so the site is editable
    // from its ordinary public URL; the editing code only loads once signed in.
    var s = document.createElement('script');
    s.src = wantsEditor ? '/editor.js' : '/signin.js';
    document.body.appendChild(s);
  });
})();
