(function () {
  if (window.__mezhduCinema) {
    window.__mezhduCinema();
    return;
  }

  var css = [
    ':root{--safe-top:env(safe-area-inset-top,0px);--safe-right:env(safe-area-inset-right,0px);--safe-bottom:env(safe-area-inset-bottom,0px);--safe-left:env(safe-area-inset-left,0px);--ime-bottom:0px;}',
    '.shell{padding-left:var(--safe-left);padding-right:var(--safe-right);}',
    '.composer{padding-bottom:max(8px,var(--safe-bottom))!important;}',
    '.tabs{padding-left:max(6px,var(--safe-left));padding-right:max(6px,var(--safe-right));padding-bottom:max(8px,var(--safe-bottom));}',
    '.call{padding-left:calc(16px + var(--safe-left));padding-right:calc(16px + var(--safe-right));padding-bottom:calc(24px + var(--safe-bottom));}',
    '.call-self{right:calc(14px + var(--safe-right));}',
    '.cinema-bar{padding-left:max(10px,var(--safe-left));padding-right:max(10px,var(--safe-right));}',
    '.player{overflow:hidden;isolation:isolate;}',
    '.player iframe{z-index:0;}',
    '.player-recs{position:absolute;left:0;right:0;bottom:0;height:26%;z-index:6;background:transparent;pointer-events:auto;}',
    '.mezhdu-film-bar{display:flex;justify-content:center;align-items:center;gap:10px;padding:10px 14px max(6px,var(--safe-bottom));background:var(--surface);border-top:1px solid var(--line);flex:none;}',
    '.mezhdu-film-full{min-width:var(--tap);min-height:var(--tap);border-radius:24px;padding:0 18px;background:var(--surface-2);color:var(--text);font-weight:600;font-size:14.5px;display:inline-flex;align-items:center;justify-content:center;gap:8px;}',
    'html.android-cinema-full .mezhdu-film-bar,html.android-cinema-full .cinema-bar{position:fixed;left:0;right:0;bottom:0;z-index:60;padding-bottom:max(10px,var(--safe-bottom));background:var(--surface);}',
    'html.android-cinema-full .mezhdu-film-bar{bottom:calc(56px + var(--safe-bottom));border-top:0;border-bottom:1px solid var(--line);}',
    '.mini-call{z-index:90!important;transform:translateZ(0);isolation:isolate;right:calc(10px + var(--safe-right));}',
    '.mini-call canvas.mezhdu-mirror{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000;}',
    '.mini-call canvas.mezhdu-mirror.mini-self{inset:8px 8px auto auto;width:40px;height:54px;border-radius:10px;border:2px solid rgba(255,255,255,.8);box-shadow:0 2px 10px rgba(0,0,0,.45);}',
    '.mini-call video.mezhdu-hidden,.call video.mezhdu-hidden{opacity:.01!important;pointer-events:none!important;}',
    'html.android-cinema-full .tabs,html.android-cinema-full .topbar,html.android-cinema-full .screen.cinema .scroll,html.android-cinema-full .screen.cinema .cinema-watch-scroll,html.android-cinema-full .cinema-info,html.android-cinema-full .film-bar{display:none!important;}',
    'html.android-cinema-full .screen.cinema{position:fixed;inset:0;z-index:50;background:#000;display:flex;flex-direction:column;padding-top:var(--safe-top);padding-bottom:var(--safe-bottom);}',
    'html.android-cinema-full .player{flex:1;max-height:none;aspect-ratio:auto;width:100%;min-height:0;}',
    'html.android-cinema-full .mini-call{z-index:95!important;}',
    'html.android-cinema-full .player-recs{display:none!important;}',
  ].join('');

  var filmWas = false;
  var filmPaused = true;
  var filmAd = false;
  var frames = typeof WeakMap === 'function' ? new WeakMap() : null;
  var VK_ORIGIN = /^https:\/\/([\w-]+\.)*(vk\.com|vk\.ru|vkvideo\.ru)$/;

  window.addEventListener('message', function (e) {
    if (!VK_ORIGIN.test(e.origin)) return;
    var m = e.data;
    if (typeof m === 'string') {
      try {
        m = JSON.parse(m);
      } catch (err) {
        return;
      }
    }
    if (!m || typeof m !== 'object') return;
    if (m.event === 'adStarted') filmAd = true;
    if (m.event === 'adCompleted') filmAd = false;
    if (m.state === 'playing' || m.event === 'started' || m.event === 'resumed') filmPaused = false;
    if (m.state === 'paused' || m.state === 'ended' || m.event === 'paused' || m.event === 'ended') filmPaused = true;
  });

  function style() {
    var el = document.getElementById('mezhdu-cinema-style');
    if (!el) {
      el = document.createElement('style');
      el.id = 'mezhdu-cinema-style';
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }

  function recs() {
    var players = document.querySelectorAll('.player');
    for (var i = 0; i < players.length; i++) {
      var player = players[i];
      if (player.querySelector('.player-hosted')) {
        var old = player.querySelector('.player-recs');
        if (old) old.remove();
        continue;
      }
      if (player.querySelector('.player-error')) continue;
      var block = player.querySelector('.player-recs');
      if (!block) {
        block = document.createElement('div');
        block.className = 'player-recs';
        block.setAttribute('aria-hidden', 'true');
        player.appendChild(block);
      }
      block.style.display = filmPaused && !filmAd ? 'block' : 'none';
    }
  }

  function kick(video) {
    if (!video || !video.srcObject) return;
    if (video.paused || video.ended) {
      try {
        video.play();
      } catch (e) {}
    }
  }

  function paintCanvas(video, canvas) {
    var ctx = canvas.getContext('2d');
    if (!ctx || !video.videoWidth || !video.videoHeight) return;
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch (e) {}
  }

  function cinemaMiniOnly() {
    return !!document.querySelector('.screen.cinema .player') && !!document.querySelector('.mini-call');
  }

  function unmirrorAll() {
    var hidden = document.querySelectorAll('.call video.mezhdu-hidden, .mini-call video.mezhdu-hidden');
    for (var i = 0; i < hidden.length; i++) {
      hidden[i].classList.remove('mezhdu-hidden');
      var c = hidden[i].nextElementSibling;
      if (c && c.classList && c.classList.contains('mezhdu-mirror')) c.remove();
    }
  }

  function mirror(video) {
    if (!video || !video.srcObject) return;
    if (video.classList.contains('call-pip-src') || video.classList.contains('call-pip-feed')) return;
    if (!video.closest('.mini-call') || !cinemaMiniOnly()) {
      if (video.classList.contains('mezhdu-hidden')) {
        video.classList.remove('mezhdu-hidden');
        var old = video.nextElementSibling;
        if (old && old.classList && old.classList.contains('mezhdu-mirror')) old.remove();
      }
      return;
    }
    var canvas = video.nextElementSibling;
    if (!canvas || canvas.tagName !== 'CANVAS' || !canvas.classList.contains('mezhdu-mirror')) {
      canvas = document.createElement('canvas');
      canvas.className = (video.className || '') + ' mezhdu-mirror';
      video.classList.add('mezhdu-hidden');
      if (video.parentNode) video.parentNode.insertBefore(canvas, video.nextSibling);
    }
    paintCanvas(video, canvas);
    kick(video);
    if (frames && typeof video.requestVideoFrameCallback === 'function') {
      var last = frames.get(video) || 0;
      if (!last) {
        var watch = function () {
          frames.set(video, Date.now());
          video.requestVideoFrameCallback(watch);
        };
        frames.set(video, Date.now());
        video.requestVideoFrameCallback(watch);
      } else if (Date.now() - last > 1600) {
        var stream = video.srcObject;
        video.srcObject = null;
        video.srcObject = stream;
        kick(video);
        frames.set(video, Date.now());
      }
    }
  }

  function keepVideos() {
    if (!cinemaMiniOnly()) {
      unmirrorAll();
      return;
    }
    var videos = document.querySelectorAll('.mini-call video');
    for (var i = 0; i < videos.length; i++) mirror(videos[i]);
  }

  function syncFullBtn() {
    var btn = document.querySelector('.mezhdu-film-full');
    if (!btn) return;
    var on = document.documentElement.classList.contains('android-cinema-full');
    btn.setAttribute('aria-label', on ? 'Выйти из полного экрана' : 'Полный экран');
    btn.textContent = on ? 'Свернуть' : 'На весь экран';
  }

  function filmBar() {
    var cinema = document.querySelector('.screen.cinema');
    var player = cinema && cinema.querySelector('.player');
    if (!player || player.querySelector('.player-error')) return;
    var hasFull =
      cinema.querySelector('[aria-label="Полный экран"],[aria-label="Выйти из полного экрана"]');
    var bar = cinema.querySelector('.mezhdu-film-bar');
    if (hasFull || cinema.querySelector('.player-osd')) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'mezhdu-film-bar';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mezhdu-film-full';
      btn.addEventListener('click', toggleFull);
      bar.appendChild(btn);
      var anchor = cinema.querySelector('.cinema-bar');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor);
      else player.parentNode.insertBefore(bar, player.nextSibling);
    }
    syncFullBtn();
  }

  function foldCallOverFilm() {
    var film = !!document.querySelector('.player');
    if (film && !filmWas) {
      var min = document.querySelector('.call-min');
      if (min) min.click();
      var mini = document.querySelector('.mini-call');
      if (mini) mini.style.zIndex = '95';
    }
    filmWas = film;
  }

  function enterFull() {
    document.documentElement.classList.add('android-cinema-full');
    syncFullBtn();
  }
  function exitFull() {
    document.documentElement.classList.remove('android-cinema-full');
    syncFullBtn();
  }
  function toggleFull() {
    if (window.__cinemaFullOn && window.__cinemaFullOn()) exitFull();
    else enterFull();
  }
  if (!window.__enterCinemaFull) window.__enterCinemaFull = enterFull;
  if (!window.__exitCinemaFull) window.__exitCinemaFull = exitFull;
  if (!window.toggleCinemaFull) window.toggleCinemaFull = toggleFull;
  if (!window.__cinemaFullOn) {
    window.__cinemaFullOn = function () {
      return document.documentElement.classList.contains('android-cinema-full');
    };
  }

  function apply() {
    style();
    recs();
    filmBar();
    keepVideos();
    foldCallOverFilm();
  }

  window.__mezhduCinema = apply;
  apply();
  setInterval(apply, 400);
  window.addEventListener('resize', apply);
  document.addEventListener('visibilitychange', keepVideos);
})();
