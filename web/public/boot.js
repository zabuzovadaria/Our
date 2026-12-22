// Запускается до приложения. Если оно не открылось, вместо пустого экрана видна причина и кнопка «Обновить».
(function () {
  var shown = false;
  function appUp() {
    var root = document.getElementById('root');
    return !!(root && root.childElementCount > 0);
  }
  function fail(text) {
    if (shown) return;
    var box = document.getElementById('boot');
    if (!box) return;
    shown = true;
    var msg = document.getElementById('boot-msg');
    if (msg) msg.textContent = text;
    box.className = 'boot failed';
  }
  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      fail('Не загрузилась часть приложения. Проверьте связь и обновите.');
      return;
    }
    fail('Ошибка запуска: ' + ((e && e.message) || 'неизвестная'));
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    if (appUp()) return;
    var r = e && e.reason;
    if (document.getElementById('boot')) fail('Ошибка запуска: ' + ((r && r.message) || String(r)));
  });
  setTimeout(function () {
    if (appUp()) return;
    fail('Приложение долго не открывается. Обновите страницу.');
  }, 12000);
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.id === 'boot-reload') location.reload();
  });
})();
