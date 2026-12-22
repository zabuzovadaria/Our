(function () {
  if (window.__mezhduPip) return;
  var native = window.MezhduNamiNative;
  if (!native || typeof native.pipAvailable !== 'function' || !native.pipAvailable()) return;
  window.__mezhduPip = true;

  var pipOn = false;
  var pipVideoEl = null;
  var stageVideo = null;
  var stageTimer = 0;

  function talking() {
    return !!document.querySelector('.call, .mini-call, [aria-label="Звонок"], [aria-label="Вернуться к звонку"]');
  }

  function syncCall() {
    try {
      native.setCallActive(talking());
    } catch (e) {}
  }

  function partnerName() {
    var h = document.querySelector('.call h2');
    if (h && h.textContent && h.textContent.trim()) return h.textContent.trim();
    return 'Звонок';
  }

  function remoteStream() {
    var videos = document.querySelectorAll('video');
    var fallback = null;
    for (var i = 0; i < videos.length; i++) {
      var v = videos[i];
      if (
        v.classList.contains('call-pip-src') ||
        v.classList.contains('call-pip-feed') ||
        v.classList.contains('mini-self') ||
        v.classList.contains('call-self') ||
        v.id === 'native-pip-video'
      ) {
        continue;
      }
      if (!v.srcObject) continue;
      if (v.classList.contains('call-remote-video') || v.classList.contains('call-remote')) return v.srcObject;
      if (!fallback) fallback = v.srcObject;
    }
    var feed = document.querySelector('video.call-pip-feed');
    if (feed && feed.srcObject) return feed.srcObject;
    return fallback;
  }

  function paintStage(on) {
    var stage = document.getElementById('native-pip-stage');
    if (!on) {
      if (stageTimer) {
        clearInterval(stageTimer);
        stageTimer = 0;
      }
      if (stageVideo) {
        stageVideo.srcObject = null;
        stageVideo = null;
      }
      if (stage) stage.remove();
      return;
    }
    if (!stage) {
      stage = document.createElement('div');
      stage.id = 'native-pip-stage';
      stage.setAttribute(
        'style',
        'position:fixed;inset:0;z-index:2147483647;background:#161922;display:flex;align-items:center;justify-content:center;overflow:hidden;',
      );
      document.body.appendChild(stage);
    }
    var stream = remoteStream();
    var track = stream && stream.getVideoTracks && stream.getVideoTracks().find(function (t) {
      return t.readyState === 'live' && !t.muted;
    });
    if (track) {
      if (!stageVideo) {
        stage.innerHTML = '';
        stageVideo = document.createElement('video');
        stageVideo.id = 'native-pip-video';
        stageVideo.muted = true;
        stageVideo.autoplay = true;
        stageVideo.playsInline = true;
        stageVideo.setAttribute('playsinline', '');
        stageVideo.setAttribute('style', 'width:100%;height:100%;object-fit:cover;background:#000;');
        stage.appendChild(stageVideo);
      }
      if (stageVideo.srcObject !== stream) stageVideo.srcObject = stream;
      stageVideo.play().catch(function () {});
      return;
    }
    if (stageVideo) {
      stageVideo.srcObject = null;
      stageVideo = null;
    }
    var name = partnerName();
    var letter = (name[0] || '♥').toUpperCase();
    stage.innerHTML =
      '<div style="text-align:center;color:#eef1fb;font-family:system-ui,sans-serif">' +
      '<div style="width:72px;height:72px;border-radius:50%;background:#e87892;color:#fff;margin:0 auto 12px;line-height:72px;font-size:32px;font-weight:600">' +
      letter +
      '</div><div style="font-size:18px;font-weight:600">' +
      name.replace(/[<>&]/g, '') +
      '</div></div>';
  }

  function notify(on) {
    pipOn = !!on;
    document.documentElement.classList.toggle('native-pip', pipOn);
    paintStage(pipOn);
    if (pipOn && !stageTimer) {
      stageTimer = setInterval(function () {
        if (pipOn) paintStage(true);
      }, 400);
    }
    if (pipVideoEl) {
      pipVideoEl.dispatchEvent(new Event(pipOn ? 'enterpictureinpicture' : 'leavepictureinpicture'));
    }
    window.dispatchEvent(new CustomEvent('nativepip', { detail: pipOn }));
  }

  window.__onNativePip = notify;

  try {
    Object.defineProperty(document, 'pictureInPictureEnabled', {
      configurable: true,
      get: function () {
        return true;
      },
    });
  } catch (e) {}

  try {
    Object.defineProperty(document, 'pictureInPictureElement', {
      configurable: true,
      get: function () {
        return pipOn ? pipVideoEl : null;
      },
    });
  } catch (e) {}

  HTMLVideoElement.prototype.requestPictureInPicture = function () {
    pipVideoEl = this;
    native.enterPip();
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      var tick = function () {
        if (pipOn) {
          resolve({ width: 180, height: 240 });
          return;
        }
        if (Date.now() - started > 2500) {
          reject(new DOMException('PiP failed', 'NotAllowedError'));
          return;
        }
        setTimeout(tick, 40);
      };
      tick();
    });
  };

  document.exitPictureInPicture = function () {
    try {
      native.exitPip();
    } catch (e) {}
    return Promise.resolve();
  };

  syncCall();
  new MutationObserver(syncCall).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', syncCall);
})();
