// Pinned comments for the review conversation. Loaded only in edit mode, so a
// read-only visitor never fetches or renders any of it.
//
// A pin is anchored to an element plus a fraction of its box, never to page
// coordinates: those drift the moment a photo loads at a different height or
// the window changes width, whereas an element-relative pin placed on the hero
// title is still on it at 375px.
(function () {
  'use strict';
  var KZ = window.KZ;
  var listeners = [];
  var active = false;

  var css = document.createElement('style');
  css.textContent = [
    '#kz-pins{position:absolute;inset:0;pointer-events:none;z-index:2147482000}',
    '.kz-pin{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;',
    'background:#c9a227;color:#141210;font:600 12px/26px system-ui,sans-serif;text-align:center;',
    'pointer-events:auto;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.5)}',
    '.kz-pin[data-resolved="1"]{background:#5a6b5a;color:#e8dcc0;opacity:.65}',
    '#kz-note{position:fixed;z-index:2147483002;width:280px;background:rgba(20,18,16,.97);',
    'border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:14px;',
    'font:400 13px/1.45 system-ui,sans-serif;color:#e8dcc0;box-shadow:0 14px 40px rgba(0,0,0,.55)}',
    '#kz-note textarea{width:100%;min-height:64px;background:rgba(255,255,255,.06);color:inherit;',
    'border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:8px;font:inherit;resize:vertical}',
    '#kz-note .msg{padding:8px 0;border-top:1px solid rgba(255,255,255,.1)}',
    '#kz-note .who{opacity:.6;font-size:11px}',
    '#kz-note .row{display:flex;gap:6px;margin-top:10px}',
    '#kz-note .row button{flex:1;padding:7px;border-radius:8px;border:1px solid rgba(255,255,255,.2);',
    'background:transparent;color:inherit;cursor:pointer;font:inherit}',
    '#kz-note .row button.primary{background:#c9a227;color:#141210;border-color:#c9a227}',
  ].join('');
  document.head.appendChild(css);

  var layer = document.createElement('div');
  layer.id = 'kz-pins';
  document.body.appendChild(layer);

  function author() {
    var name = null;
    try { name = localStorage.getItem('kz-author'); } catch (e) {}
    if (!name) {
      name = window.prompt(KZ.lang === 'de' ? 'Ihr Name' : 'Your name') || 'Guest';
      try { localStorage.setItem('kz-author', name); } catch (e) {}
    }
    return name;
  }

  function mine() {
    var out = [];
    for (var id in KZ.state.notes) {
      if (KZ.state.notes[id].page === KZ.page) out.push({ id: id, note: KZ.state.notes[id] });
    }
    return out;
  }

  function announce() {
    var open = mine().filter(function (n) { return !n.note.resolved; }).length;
    listeners.forEach(function (f) { f(open); });
  }

  // Pins live in one absolutely positioned layer in document coordinates, so
  // scrolling needs no recalculation at all.
  function place() {
    layer.innerHTML = '';
    mine().forEach(function (entry, i) {
      var host = document.querySelector('.kz-viewport:not([hidden]) [data-kz-el="' + entry.note.el + '"]');
      if (!host || !host.offsetParent) host = document.querySelector('[data-kz-el="' + entry.note.el + '"]');
      if (!host) return;
      var box = host.getBoundingClientRect();
      if (!box.width && !box.height) return;
      var pin = document.createElement('div');
      pin.className = 'kz-pin';
      pin.dataset.resolved = entry.note.resolved ? '1' : '0';
      pin.textContent = String(i + 1);
      pin.style.left = (box.left + window.scrollX + box.width * entry.note.x) + 'px';
      pin.style.top = (box.top + window.scrollY + box.height * entry.note.y) + 'px';
      pin.addEventListener('click', function (ev) { ev.stopPropagation(); open(entry.id, entry.note, pin); });
      layer.appendChild(pin);
    });
    announce();
  }

  var panel = null;
  function close() { if (panel) { panel.remove(); panel = null; } }

  function save(id, note) {
    var patch = {};
    patch[id] = note;
    return KZ.save({ notes: patch }).then(function () { place(); });
  }

  function open(id, note, anchor) {
    close();
    panel = document.createElement('div');
    panel.id = 'kz-note';
    var box = anchor.getBoundingClientRect();
    panel.style.left = Math.min(window.innerWidth - 296, box.left) + 'px';
    panel.style.top = Math.min(window.innerHeight - 260, box.bottom + 8) + 'px';

    function message(who, text) {
      var d = document.createElement('div');
      d.className = 'msg';
      var w = document.createElement('div');
      w.className = 'who';
      w.textContent = who;
      var p = document.createElement('div');
      p.textContent = text;
      d.appendChild(w); d.appendChild(p);
      panel.appendChild(d);
    }
    message(note.author, note.text);
    (note.replies || []).forEach(function (r) { message(r.author, r.text); });

    var box2 = document.createElement('textarea');
    box2.placeholder = KZ.lang === 'de' ? 'Antworten…' : 'Reply…';
    box2.style.marginTop = '10px';
    panel.appendChild(box2);

    var row = document.createElement('div');
    row.className = 'row';
    var reply = document.createElement('button');
    reply.className = 'primary';
    reply.textContent = KZ.lang === 'de' ? 'Senden' : 'Send';
    reply.addEventListener('click', function () {
      if (!box2.value.trim()) return;
      note.replies = (note.replies || []).concat([{ author: author(), text: box2.value, at: Date.now() }]);
      save(id, note).then(close);
    });
    var resolve = document.createElement('button');
    resolve.textContent = note.resolved
      ? (KZ.lang === 'de' ? 'Wieder öffnen' : 'Reopen')
      : (KZ.lang === 'de' ? 'Erledigt' : 'Resolve');
    resolve.addEventListener('click', function () { note.resolved = !note.resolved; save(id, note).then(close); });
    var remove = document.createElement('button');
    remove.textContent = KZ.lang === 'de' ? 'Löschen' : 'Delete';
    remove.addEventListener('click', function () {
      var patch = {};
      patch[id] = null;
      delete KZ.state.notes[id];
      KZ.save({ notes: patch }).then(function () { place(); close(); });
    });
    row.appendChild(reply); row.appendChild(resolve); row.appendChild(remove);
    panel.appendChild(row);
    document.body.appendChild(panel);
  }

  document.addEventListener('click', function (ev) {
    if (!active) return;
    if (panel && panel.contains(ev.target)) return;
    if (ev.target.closest && ev.target.closest('#kz-bar, .kz-pin, #kz-panel')) return;
    var host = ev.target.closest ? ev.target.closest('[data-kz-el]') : null;
    if (!host) { close(); return; }
    ev.preventDefault(); ev.stopPropagation();
    var text = window.prompt(KZ.lang === 'de' ? 'Kommentar' : 'Comment');
    if (!text || !text.trim()) return;
    var box = host.getBoundingClientRect();
    var id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    KZ.state.notes[id] = {
      page: KZ.page, el: host.dataset.kzEl,
      x: box.width ? (ev.clientX - box.left) / box.width : 0.5,
      y: box.height ? (ev.clientY - box.top) / box.height : 0.5,
      author: author(), text: text, at: Date.now(), resolved: false, replies: [],
    };
    save(id, KZ.state.notes[id]);
  }, true);

  // Anything that can change where an element sits has to move its pins too.
  window.addEventListener('resize', place);
  window.addEventListener('load', place);
  document.addEventListener('kz:rendered', place);
  document.addEventListener('load', function (ev) {
    if (ev.target && ev.target.tagName === 'IMG') place();
  }, true);

  window.KZNotes = {
    activate: function (on) { active = on; if (!on) close(); },
    onCount: function (fn) { listeners.push(fn); announce(); },
    refresh: place,
  };
  place();
})();
