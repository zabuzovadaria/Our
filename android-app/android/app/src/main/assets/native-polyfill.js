(function () {
  function bridge() {
    return window.MezhduNamiNative || null;
  }

  function vibrateNative(pattern) {
    var native = bridge();
    if (!native || typeof native.vibrate !== 'function') return false;
    try {
      native.vibrate(typeof pattern === 'string' ? pattern : JSON.stringify(pattern));
      return true;
    } catch (e) {
      return false;
    }
  }

  function install() {
    var native = bridge();
    if (!native) return false;
    window.__MEZHDU_ANDROID = true;

    if (typeof native.vibrate === 'function') {
      navigator.vibrate = function (pattern) {
        vibrateNative(pattern);
        return true;
      };
      window.__mezhduVibrate = vibrateNative;
    }

    if (typeof native.playFeedback === 'function') {
      window.__mezhduPlayFeedback = function (kind) {
        try {
          native.playFeedback(kind);
          return true;
        } catch (e) {
          return false;
        }
      };
    }

    if (typeof native.shareText === 'function' && !navigator.share) {
      navigator.share = function (data) {
        var text = (data && (data.url || data.text || data.title)) || '';
        native.shareText(String(text));
        return Promise.resolve();
      };
    }

    if (typeof native.copyText === 'function') {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        var webCopy = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = function (text) {
          try {
            native.copyText(String(text));
            return Promise.resolve();
          } catch (e) {
            return webCopy(text);
          }
        };
      } else {
        navigator.clipboard = {
          writeText: function (text) {
            native.copyText(String(text));
            return Promise.resolve();
          },
        };
      }
    }

    if (typeof native.saveFile === 'function' && !window.__mezhduSaveHook) {
      window.__mezhduSaveHook = true;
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

    window.__mezhduNative = true;
    return true;
  }

  window.__mezhduNativeInstall = install;

  if (!install()) {
    var tries = 0;
    var timer = setInterval(function () {
      if (install() || ++tries > 80) clearInterval(timer);
    }, 125);
  }

  document.addEventListener('DOMContentLoaded', install);
  window.addEventListener('load', install);
})();