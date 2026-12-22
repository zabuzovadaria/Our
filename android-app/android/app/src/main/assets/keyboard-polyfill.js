(function () {
  if (window.__mezhduKeyboard) {
    window.__mezhduKeyboard();
    return;
  }

  var root = document.documentElement;
  root.classList.add('android-apk');

  var css = [
    '/* WebView adjustResize уже ужимает окно — не дублируем высоту IME отступом */',
    'html.mezhdu-keyboard .composer,html.keyboard.android-apk .composer{padding-bottom:8px!important;}',
    'html.mezhdu-keyboard.android-tablet-land .shell,html.keyboard.android-apk.android-tablet-land .shell{padding-bottom:0!important;}',
    'html.mezhdu-keyboard.android-tablet-land .tabs,html.keyboard.android-apk.android-tablet-land .tabs{padding-bottom:8px!important;}',
    '/* На Android vv-top/height в landscape часто ломают вёрстку */',
    'html.mezhdu-keyboard.android-apk .shell,html.keyboard.android-apk .shell{top:0!important;bottom:0!important;height:auto!important;max-height:none!important;padding-bottom:0!important;}',
    'html.mezhdu-keyboard.android-apk .screen.chat .chat-head,html.keyboard.android-apk .screen.chat .chat-head{flex:none!important;}',
    'html.mezhdu-keyboard.android-apk .screen.chat .list-wrap,html.keyboard.android-apk .screen.chat .list-wrap{min-height:0;flex:1;}',
    'html.mezhdu-keyboard.android-apk .screen.chat .list-scroll,html.keyboard.android-apk .screen.chat .list-scroll{flex:1;min-height:0;}',
  ].join('');

  function style() {
    var el = document.getElementById('mezhdu-keyboard-style');
    if (!el) {
      el = document.createElement('style');
      el.id = 'mezhdu-keyboard-style';
      (document.head || root).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }

  function typing() {
    var el = document.activeElement;
    return el && (el.matches('textarea, input, select, [contenteditable="true"]') || el.classList.contains('composer-input'));
  }

  function syncKeyboardClass() {
    var imeOpen = root.classList.contains('mezhdu-keyboard');
    var vv = window.visualViewport;
    var vh = Math.round(vv ? vv.height : window.innerHeight);
    var gap = Math.max(0, window.innerHeight - vh);
    var open = imeOpen || (typing() && gap > 48);
    root.classList.toggle('keyboard', open);
    if (open && !root.classList.contains('android-apk')) return;
    if (!open) {
      root.style.setProperty('--vv-top', '0px');
      root.style.removeProperty('--vv-height');
    }
  }

  function scrollComposer() {
    var el = document.activeElement;
    if (!el || !el.classList || !el.classList.contains('composer-input')) return;
    window.setTimeout(function () {
      var scroll = document.querySelector('.screen.chat .list-scroll');
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    }, 80);
  }

  function apply() {
    style();
    syncKeyboardClass();
  }

  window.__mezhduKeyboard = apply;
  apply();
  window.addEventListener('focusin', function () {
    syncKeyboardClass();
    scrollComposer();
  });
  window.addEventListener('focusout', function () {
    window.setTimeout(syncKeyboardClass, 60);
    window.setTimeout(syncKeyboardClass, 320);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncKeyboardClass);
    window.visualViewport.addEventListener('scroll', syncKeyboardClass);
  }
  window.addEventListener('resize', syncKeyboardClass);
  window.addEventListener('orientationchange', function () {
    window.setTimeout(syncKeyboardClass, 120);
  });
  setInterval(syncKeyboardClass, 400);
})();