(function () {
  var native = window.MezhduNamiNative;
  if (!native || window.__mezhduNative) return;
  window.__mezhduNative = true;
  window.__MEZHDU_ANDROID = true;
  if (typeof native.vibrate === 'function') {
    try {
      navigator.vibrate = function (pattern) {
        native.vibrate(JSON.stringify(pattern));
        return true;
      };
    } catch (e) {}
  }
  if (typeof native.shareText === 'function' && !navigator.share) {
    try {
      navigator.share = function (data) {
        var text = (data && (data.url || data.text || data.title)) || '';
        native.shareText(String(text));
        return Promise.resolve();
      };
    } catch (e) {}
  }
  if (typeof native.copyText === 'function' && navigator.clipboard && !navigator.clipboard.writeText) {
    try {
      navigator.clipboard.writeText = function (text) {
        native.copyText(String(text));
        return Promise.resolve();
      };
    } catch (e) {}
  }
  if (typeof native.saveFile === 'function') {
    document.addEventListener(
      'click',
      function (ev) {
        var a = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
        if (!a || !a.href || a.href.indexOf('blob:') !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        fetch(a.href)
          .then(function (r) {
            return r.blob();
          })
          .then(function (blob) {
            var reader = new FileReader();
            reader.onload = function () {
              var raw = String(reader.result || '');
              var comma = raw.indexOf(',');
              native.saveFile(comma >= 0 ? raw.slice(comma + 1) : raw, a.download || 'file', blob.type || 'application/octet-stream', true);
            };
            reader.readAsDataURL(blob);
          })
          .catch(function () {});
      },
      true,
    );
  }
})();
