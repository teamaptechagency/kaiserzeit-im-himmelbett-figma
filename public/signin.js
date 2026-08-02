// The only thing a read-only visitor loads: a way in. Everything else — the
// editor and the comment pins — is fetched after the key checks out.
(function () {
  'use strict';
  var KZ = window.KZ;
  var label = KZ.lang === 'de' ? 'Bearbeiten' : 'Edit';

  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('style', [
    'position:fixed', 'left:16px', 'bottom:16px', 'z-index:2147483000',
    'font:500 13px/1 system-ui,sans-serif', 'padding:9px 14px', 'border-radius:999px',
    'border:1px solid rgba(255,255,255,.25)', 'background:rgba(20,18,16,.82)', 'color:#e8dcc0',
    'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.55',
  ].join(';'));
  button.addEventListener('mouseenter', function () { button.style.opacity = '1'; });
  button.addEventListener('mouseleave', function () { button.style.opacity = '.55'; });

  button.addEventListener('click', function () {
    var entered = window.prompt(KZ.lang === 'de' ? 'Bearbeitungsschlüssel' : 'Edit key');
    if (!entered) return;
    button.disabled = true;
    KZ.verify(entered).then(function (ok) {
      button.disabled = false;
      if (!ok) { window.alert(KZ.lang === 'de' ? 'Schlüssel stimmt nicht.' : 'That key was not accepted.'); return; }
      KZ.key = entered;
      try { localStorage.setItem('kz-key', entered); } catch (e) {}
      button.remove();
      var s = document.createElement('script');
      s.src = '/editor.js';
      document.body.appendChild(s);
    });
  });

  document.body.appendChild(button);
  if (KZ.autoSignIn) button.click();
})();
