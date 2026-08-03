// The only thing a read-only visitor loads: a way in. Everything else — the
// editor and the comment pins — is fetched after the key checks out.
(function () {
  'use strict';
  var KZ = window.KZ;
  var de = KZ.lang === 'de';

  var bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;gap:6px;opacity:.55');
  bar.addEventListener('mouseenter', function () { bar.style.opacity = '1'; });
  bar.addEventListener('mouseleave', function () { bar.style.opacity = '.55'; });

  function make(text, startMode) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('style', [
      'font:500 13px/1 system-ui,sans-serif', 'padding:9px 14px', 'border-radius:999px',
      'border:1px solid rgba(255,255,255,.25)', 'background:rgba(20,18,16,.82)', 'color:#e8dcc0',
      'cursor:pointer', 'backdrop-filter:blur(6px)',
    ].join(';'));

    button.addEventListener('click', function () {
      var entered = window.prompt(de ? 'Schlüssel' : 'Key');
      if (!entered) return;
      button.disabled = true;
      KZ.verify(entered).then(function (ok) {
        button.disabled = false;
        if (!ok) { window.alert(de ? 'Schlüssel stimmt nicht.' : 'That key was not accepted.'); return; }
        KZ.key = entered;
        try { localStorage.setItem('kz-key', entered); } catch (e) {}
        // Commenting is a write like any other, so it goes through the same
        // key; it just opens straight into the notes mode rather than the copy one.
        KZ.startMode = startMode;
        bar.remove();
        var s = document.createElement('script');
        s.src = '/editor.js';
        document.body.appendChild(s);
      });
    });
    bar.appendChild(button);
    return button;
  }

  var edit = make(de ? 'Bearbeiten' : 'Edit', null);
  make(de ? 'Kommentieren' : 'Add comment', 'notes');

  document.body.appendChild(bar);
  if (KZ.autoSignIn) edit.click();
})();
