(function () {
  if (window.__mezhduTablet) {
    window.__mezhduTablet();
    return;
  }

  var css = [
    'html.android-tablet .shell{max-width:none;border:0;padding-left:var(--safe-left);padding-right:var(--safe-right);}',
    'html.android-tablet .topbar{padding-left:14px;padding-right:14px;}',
    'html.android-tablet .topbar h1{font-size:22px;}',
    'html.android-tablet .msg{max-width:min(62%,720px);}',
    'html.android-tablet .bubble.att,html.android-tablet .bubble.file-bubble{max-width:min(420px,100%);}',
    'html.android-tablet .composer{padding-left:18px;padding-right:18px;padding-bottom:max(10px,var(--safe-bottom))!important;}',
    'html.android-tablet .composer-row{padding-bottom:2px;}',
    'html.android-tablet .screen.chat .list-scroll{padding-bottom:calc(70px + var(--safe-bottom));}',
    'html.android-tablet-land .shell>.pane{min-height:0;padding-bottom:0;}',
    'html.android-tablet .player{max-height:58dvh;}',
    'html.android-tablet .cinema-empty{max-width:560px;}',
    'html.android-tablet .cinema-info,html.android-tablet .set-body{max-width:760px;width:100%;margin-left:auto;margin-right:auto;}',
    'html.android-tablet .set-body{padding-left:22px;padding-right:22px;}',
    'html.android-tablet .mini-call{width:132px;height:176px;}',
    'html.android-tablet .mini-call video.mini-self,html.android-tablet .mini-call canvas.mini-self{width:42px;height:56px;}',
    'html.android-tablet .film-bar{gap:18px;padding-top:14px;}',
    'html.android-tablet .film-btn{min-width:60px;height:50px;}',
    'html.android-tablet .film-btn.main{min-width:168px;}',
    'html.android-tablet .cinema-bar{gap:14px;padding:12px max(18px,var(--safe-right)) max(12px,var(--safe-bottom)) max(18px,var(--safe-left));}',
    'html.android-tablet .toast{max-width:min(70%,520px);}',
    'html.android-tablet .sheet,html.android-tablet .dialog{max-width:560px;}',
    'html.android-tablet-land .shell{flex-direction:row-reverse;padding-left:var(--safe-left);padding-right:var(--safe-right);}',
    'html.android-tablet-land .pane{flex:1;min-width:0;}',
    'html.android-tablet-land .tabs{flex-direction:column;justify-content:center;width:calc(96px + var(--safe-left));height:100%;padding:max(18px,var(--safe-top)) 8px max(18px,var(--safe-bottom)) max(8px,var(--safe-left));border-top:0;border-left:1px solid var(--line);}',
    'html.android-tablet-land .tab{flex:none;min-height:84px;width:100%;}',
    'html.android-tablet-land .player{flex:none;aspect-ratio:16/9;width:min(100%,calc((100dvh - 280px)*16/9));max-height:calc(100dvh - 280px);height:auto;margin-inline:auto;}',
    'html.android-tablet-land .screen.cinema .scroll,html.android-tablet-land .screen.cinema .cinema-watch-scroll{flex:1;min-height:0;max-height:none;overflow-y:auto;-webkit-overflow-scrolling:touch;}',
    'html.android-tablet-land .screen.cinema.watch-file .player-file{flex:none;min-height:0;aspect-ratio:16/9;width:min(100%,calc((100dvh - 150px)*16/9));max-height:calc(100dvh - 150px);margin-inline:auto;}',
    'html.android-tablet-land .cinema-bar{padding-bottom:max(12px,var(--safe-bottom));}',
    'html.android-tablet-land .toast{bottom:calc(28px + var(--safe-bottom));}',
    'html.android-tablet-land .mini-call{top:calc(18px + var(--safe-top));right:calc(10px + var(--safe-right));}',
    'html.android-tablet-land .topbar{padding-top:var(--safe-top);min-height:calc(56px + var(--safe-top));}',
    'html.android-tablet-land .shell{padding-bottom:var(--safe-bottom);}',
    'html.android-tablet-land .chat-head,html.android-tablet-land .composer{padding-left:max(14px,var(--safe-left));padding-right:max(14px,var(--safe-right));}',
  ].join('');

  function tablet() {
    try {
      if (window.MezhduNamiNative && typeof window.MezhduNamiNative.tablet === 'function') {
        return !!window.MezhduNamiNative.tablet();
      }
    } catch (e) {}
    return Math.min(screen.width, screen.height) >= 600;
  }

  function apply() {
    var on = tablet();
    var land = on && window.innerWidth > window.innerHeight;
    document.documentElement.classList.toggle('android-tablet', on);
    document.documentElement.classList.toggle('android-tablet-land', land);
    var style = document.getElementById('mezhdu-tablet-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'mezhdu-tablet-style';
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
  }

  window.__mezhduTablet = apply;
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
})();
