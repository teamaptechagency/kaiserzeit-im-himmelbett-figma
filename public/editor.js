// Editing tools. Loaded only for someone holding the key.
//
// Four independent modes — copy, photos, backgrounds, notes — because each was
// built and can be checked on its own. Nothing in here writes to the generated
// files: every change is an override addressed by key.
(function () {
  'use strict';
  var KZ = window.KZ;
  if (!KZ || document.getElementById('kz-bar')) return;

  // Labels are held as keys and re-resolved on a language change, so the tools
  // follow the site's own DE/EN switch instead of staying in one language.
  var STRINGS = {
    en: {
      copy: 'Copy', photos: 'Photos', background: 'Background', notes: 'Notes',
      done: 'Stop editing', page: 'Page', colour: 'Colour', overlay: 'Overlay',
      none: 'None', dark: 'Dark', light: 'Light', strength: 'Strength',
      photoOpacity: 'Photo opacity', image: 'Background image', reset: 'Reset',
      close: 'Close', pickCopy: 'Double-click any wording to change it',
      pickPhoto: 'Click or drop an image onto a photo', pickBg: 'Click a section to restyle it',
      pickNote: 'Click anywhere to leave a comment', saving: 'Saving…', saved: 'Saved',
      failed: 'Could not save', upload: 'Upload…',
    },
    de: {
      copy: 'Texte', photos: 'Fotos', background: 'Hintergrund', notes: 'Notizen',
      done: 'Bearbeiten beenden', page: 'Seite', colour: 'Farbe', overlay: 'Overlay',
      none: 'Keins', dark: 'Dunkel', light: 'Hell', strength: 'Stärke',
      photoOpacity: 'Foto-Deckkraft', image: 'Hintergrundbild', reset: 'Zurücksetzen',
      close: 'Schließen', pickCopy: 'Doppelklick auf einen Text zum Ändern',
      pickPhoto: 'Bild anklicken oder darauf ziehen', pickBg: 'Bereich anklicken zum Umgestalten',
      pickNote: 'Irgendwohin klicken für einen Kommentar', saving: 'Speichern…', saved: 'Gespeichert',
      failed: 'Konnte nicht speichern', upload: 'Hochladen…',
    },
  };
  var t = function (k) { return (STRINGS[KZ.lang] || STRINGS.en)[k] || k; };

  document.body.classList.add('kz-editing');

  // --- chrome --------------------------------------------------------------

  var css = document.createElement('style');
  css.textContent = [
    '#kz-bar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483000;',
    'display:flex;gap:6px;align-items:center;padding:7px;border-radius:999px;',
    'background:rgba(20,18,16,.92);border:1px solid rgba(255,255,255,.16);',
    'font:500 13px/1 system-ui,sans-serif;color:#e8dcc0;backdrop-filter:blur(10px);',
    'box-shadow:0 10px 30px rgba(0,0,0,.45)}',
    '#kz-bar button,#kz-bar select{font:inherit;color:inherit;background:transparent;border:0;',
    'padding:8px 12px;border-radius:999px;cursor:pointer}',
    '#kz-bar button[aria-pressed="true"]{background:#c9a227;color:#141210}',
    '#kz-bar button:hover:not([aria-pressed="true"]){background:rgba(255,255,255,.1)}',
    '#kz-bar select{background:rgba(255,255,255,.08);padding:8px 10px}',
    '#kz-bar select option{background:#141210}',
    '#kz-hint{position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:2147483000;',
    'font:400 12px/1 system-ui,sans-serif;color:#e8dcc0;background:rgba(20,18,16,.8);',
    'padding:6px 12px;border-radius:999px;pointer-events:none;opacity:.9}',
    '#kz-panel{position:fixed;right:18px;bottom:80px;z-index:2147483000;width:250px;',
    'background:rgba(20,18,16,.96);border:1px solid rgba(255,255,255,.16);border-radius:14px;',
    'padding:14px;font:400 13px/1.4 system-ui,sans-serif;color:#e8dcc0;',
    'box-shadow:0 14px 40px rgba(0,0,0,.5)}',
    '#kz-panel label{display:block;margin:10px 0 4px;opacity:.75;font-size:11px;text-transform:uppercase;letter-spacing:.06em}',
    '#kz-panel input[type=range]{width:100%}',
    '#kz-panel .row{display:flex;gap:6px}',
    '#kz-panel .row button{flex:1;padding:6px;border-radius:8px;border:1px solid rgba(255,255,255,.2);',
    'background:transparent;color:inherit;cursor:pointer;font:inherit}',
    '#kz-panel .row button[aria-pressed="true"]{background:#c9a227;color:#141210;border-color:#c9a227}',
    '.kz-target{outline:2px dashed #c9a227 !important;outline-offset:-2px;cursor:pointer}',
    '.kz-editing [data-kz-el][contenteditable="true"]{outline:2px solid #c9a227;outline-offset:2px}',
    '#kz-toast{position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:2147483001;',
    'font:400 12px/1 system-ui,sans-serif;background:#c9a227;color:#141210;padding:7px 14px;border-radius:999px}',
  ].join('');
  document.head.appendChild(css);

  var bar = document.createElement('div');
  bar.id = 'kz-bar';
  document.body.appendChild(bar);

  var hint = document.createElement('div');
  hint.id = 'kz-hint';
  document.body.appendChild(hint);

  function toast(message) {
    var el = document.getElementById('kz-toast') || document.createElement('div');
    el.id = 'kz-toast';
    el.textContent = message;
    document.body.appendChild(el);
    clearTimeout(el._timer);
    el._timer = setTimeout(function () { el.remove(); }, 1800);
  }

  var mode = null;
  var buttons = {};

  function setMode(next) {
    mode = mode === next ? null : next;
    for (var k in buttons) buttons[k].setAttribute('aria-pressed', String(k === mode));
    hint.textContent = mode ? t({ text: 'pickCopy', photo: 'pickPhoto', bg: 'pickBg', notes: 'pickNote' }[mode]) : '';
    hint.style.display = mode ? '' : 'none';
    clearTarget();
    closePanel();
    if (mode === 'notes' && window.KZNotes) window.KZNotes.activate(true);
    else if (window.KZNotes) window.KZNotes.activate(false);
  }

  function addButton(key, labelKey) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.label = labelKey;
    b.textContent = t(labelKey);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () { setMode(key); });
    buttons[key] = b;
    bar.appendChild(b);
    return b;
  }

  addButton('text', 'copy');
  addButton('photo', 'photos');
  addButton('bg', 'background');
  var notesButton = addButton('notes', 'notes');

  // Page picker, because links are inert while editing.
  var picker = document.createElement('select');
  picker.title = t('page');
  fetch('/pages.json', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (list) {
      if (!list) return;
      list.forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.url;
        o.textContent = p.title;
        if (p.url === KZ.page) o.selected = true;
        picker.appendChild(o);
      });
    });
  picker.addEventListener('change', function () {
    location.href = window.KZ.urlFor(picker.value, KZ.lang);
  });
  bar.appendChild(picker);

  var out = document.createElement('button');
  out.type = 'button';
  out.dataset.label = 'done';
  out.textContent = t('done');
  out.addEventListener('click', function () { KZ.signOut(); });
  bar.appendChild(out);

  document.addEventListener('kz:lang', function () {
    for (var k in buttons) buttons[k].textContent = t(buttons[k].dataset.label);
    out.textContent = t('done');
    hint.textContent = mode ? t({ text: 'pickCopy', photo: 'pickPhoto', bg: 'pickBg', notes: 'pickNote' }[mode]) : '';
  });

  // --- picking -------------------------------------------------------------

  var target = null;
  function clearTarget() {
    if (target) target.classList.remove('kz-target');
    target = null;
  }
  function candidate(ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-kz-el]') : null;
    if (!el || bar.contains(el)) return null;
    if (mode === 'photo') {
      // Only offer slots that actually hold a photo.
      while (el && !(el.querySelector(':scope > img.kz-fill') || /url\(/.test(getComputedStyle(el).backgroundImage))) {
        el = el.parentElement && el.parentElement.closest('[data-kz-el]');
      }
    }
    return el;
  }

  document.addEventListener('mousemove', function (ev) {
    if (mode !== 'photo' && mode !== 'bg') return;
    var el = candidate(ev);
    if (el === target) return;
    clearTarget();
    target = el;
    if (target) target.classList.add('kz-target');
  }, true);

  // --- copy ----------------------------------------------------------------

  document.addEventListener('dblclick', function (ev) {
    if (mode !== 'text') return;
    var el = ev.target.closest('h1,h2,h3,h4,p');
    if (!el || !el.dataset.kzEl || el.dataset.kzOrig === undefined) return;
    ev.preventDefault();
    el.contentEditable = 'true';
    el.focus();
    document.getSelection().selectAllChildren(el);
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey && ev.target.isContentEditable) { ev.preventDefault(); ev.target.blur(); }
    if (ev.key === 'Escape' && ev.target.isContentEditable) { ev.target.textContent = ev.target.dataset.kzOrig; ev.target.blur(); }
  });

  document.addEventListener('blur', function (ev) {
    var el = ev.target;
    if (!el.isContentEditable) return;
    el.contentEditable = 'false';
    var key = KZ.textKey(el);
    if (!key) return;
    var value = el.textContent;
    var patch = {};
    // Typing the original wording back is a reset, not a stored override.
    patch[key] = value === el.dataset.kzOrig ? null : value;
    if ((KZ.state.texts[key] || el.dataset.kzOrig) === value) return;
    toast(t('saving'));
    KZ.save({ texts: patch }).then(function () { toast(t('saved')); })
      .catch(function (e) { toast(t('failed') + ': ' + e.message); });
  }, true);

  // --- photos --------------------------------------------------------------

  var fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);
  var pendingSlot = null;

  function upload(slot, file) {
    if (!file) return;
    toast(t('saving'));
    fetch('/api/upload?slot=' + encodeURIComponent(slot), {
      method: 'POST',
      headers: { 'content-type': file.type, 'x-kz-key': KZ.key },
      body: file,
    }).then(function (r) { return r.json().then(function (b) { if (!r.ok) throw new Error(b.error); return b; }); })
      .then(function (b) { KZ.state.images[slot] = b.url; KZ.applyImages(); toast(t('saved')); })
      .catch(function (e) { toast(t('failed') + ': ' + e.message); });
  }

  fileInput.addEventListener('change', function () {
    if (pendingSlot) upload(pendingSlot, fileInput.files[0]);
    fileInput.value = '';
  });

  document.addEventListener('dragover', function (ev) { if (mode === 'photo') ev.preventDefault(); });
  document.addEventListener('drop', function (ev) {
    if (mode !== 'photo') return;
    var el = candidate(ev);
    if (!el) return;
    ev.preventDefault();
    upload(KZ.slotFor(el), ev.dataTransfer.files[0]);
  });

  // --- backgrounds ---------------------------------------------------------

  var panel = null;
  function closePanel() { if (panel) { panel.remove(); panel = null; } }

  function openPanel(el) {
    closePanel();
    var key = KZ.styleKey(el);
    var value = Object.assign({}, KZ.state.styles[key] || {});
    var hasPhoto = !!el.querySelector(':scope > img.kz-fill');

    panel = document.createElement('div');
    panel.id = 'kz-panel';

    function commit() {
      // Sliders apply live and save on release, so a drag is one request.
      KZ.state.styles[key] = value;
      KZ.applyStyles();
    }
    function persist() {
      var patch = {};
      patch[key] = Object.keys(value).length ? value : null;
      KZ.save({ styles: patch }).then(function () { toast(t('saved')); })
        .catch(function (e) { toast(t('failed') + ': ' + e.message); });
    }

    function field(labelKey, node) {
      var l = document.createElement('label');
      l.textContent = t(labelKey);
      panel.appendChild(l);
      panel.appendChild(node);
    }

    var colour = document.createElement('input');
    colour.type = 'color';
    colour.value = value.color || '#141210';
    colour.addEventListener('input', function () { value.color = colour.value; commit(); });
    colour.addEventListener('change', persist);
    field('colour', colour);

    var row = document.createElement('div');
    row.className = 'row';
    [['none', ''], ['dark', 'dark'], ['light', 'light']].forEach(function (pair) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = t(pair[0]);
      b.setAttribute('aria-pressed', String((value.overlay || '') === pair[1]));
      b.addEventListener('click', function () {
        if (pair[1]) { value.overlay = pair[1]; if (value.strength == null) value.strength = 0.4; }
        else { delete value.overlay; delete value.strength; }
        [].forEach.call(row.children, function (c) { c.setAttribute('aria-pressed', 'false'); });
        b.setAttribute('aria-pressed', 'true');
        commit(); persist();
      });
      row.appendChild(b);
    });
    field('overlay', row);

    var strength = document.createElement('input');
    strength.type = 'range';
    strength.min = '0'; strength.max = '0.95'; strength.step = '0.05';
    strength.value = value.strength == null ? 0.4 : value.strength;
    strength.addEventListener('input', function () { value.strength = Number(strength.value); commit(); });
    strength.addEventListener('change', persist);
    field('strength', strength);

    if (hasPhoto) {
      var photo = document.createElement('input');
      photo.type = 'range';
      photo.min = '0'; photo.max = '1'; photo.step = '0.05';
      photo.value = value.photo == null ? 1 : value.photo;
      photo.addEventListener('input', function () { value.photo = Number(photo.value); commit(); });
      photo.addEventListener('change', persist);
      field('photoOpacity', photo);
    }

    var pick = document.createElement('button');
    pick.type = 'button';
    pick.textContent = t('upload');
    pick.setAttribute('style', 'margin-top:12px;width:100%;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:transparent;color:inherit;cursor:pointer;font:inherit');
    pick.addEventListener('click', function () {
      pendingSlot = KZ.slotFor(el);
      fileInput.click();
    });
    field('image', pick);

    var actions = document.createElement('div');
    actions.className = 'row';
    actions.style.marginTop = '14px';
    var reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = t('reset');
    reset.addEventListener('click', function () {
      value = {};
      delete KZ.state.styles[key];
      KZ.applyStyles();
      persist();
      closePanel();
    });
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = t('close');
    close.addEventListener('click', closePanel);
    actions.appendChild(reset);
    actions.appendChild(close);
    panel.appendChild(actions);

    document.body.appendChild(panel);
  }

  // --- clicks --------------------------------------------------------------

  document.addEventListener('click', function (ev) {
    if (!mode) return;
    if (bar.contains(ev.target) || (panel && panel.contains(ev.target))) return;
    var el = candidate(ev);
    if (!el) return;
    if (mode === 'photo') {
      ev.preventDefault(); ev.stopPropagation();
      pendingSlot = KZ.slotFor(el);
      fileInput.click();
    } else if (mode === 'bg') {
      ev.preventDefault(); ev.stopPropagation();
      openPanel(el);
    }
  }, true);

  // Comment pins are only ever fetched by someone editing.
  var notes = document.createElement('script');
  notes.src = '/notes.js';
  notes.addEventListener('load', function () {
    if (!window.KZNotes) return;
    window.KZNotes.onCount(function (n) {
      notesButton.textContent = t('notes') + (n ? ' (' + n + ')' : '');
    });
    // Someone who came in through "Add comment" wants to be commenting already.
    if (KZ.startMode) { setMode(KZ.startMode); KZ.startMode = null; }
  });
  document.body.appendChild(notes);
})();
