(function () {
  if (window.__mezhduKeyboard) {
    window.__mezhduKeyboard();
    return;
  }

  var root = document.documentElement;
  root.classList.add('android-apk');

  /* Не трогаем html.keyboard и visualViewport — иначе уезжает весь экран. */
  var css = [
    'html.android-apk.mezhdu-keyboard .composer,html.android-apk.mezhdu-keyboard .tabs{padding-bottom:8px!important;}',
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

  function chatList() {
    var pane = document.querySelector('.pane:not([hidden]) .screen.chat .list-scroll');
    if (pane) return pane;
    return document.querySelector('.screen.chat .list-scroll');
  }

  function scrollChatEnd() {
    var el = document.activeElement;
    if (!el || !el.classList || !el.classList.contains('composer-input')) return;
    window.setTimeout(function () {
      var scroll = chatList();
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    }, 50);
  }

  function apply() {
    style();
    root.classList.remove('keyboard');
    root.style.setProperty('--vv-top', '0px');
    root.style.removeProperty('--vv-height');
    root.style.removeProperty('--keyboard-gap');
    if (window.scrollY) window.scrollTo(0, 0);
  }

  window.__mezhduKeyboard = apply;
  apply();
  window.addEventListener('focusin', scrollChatEnd);
  window.addEventListener('resize', scrollChatEnd);
})();