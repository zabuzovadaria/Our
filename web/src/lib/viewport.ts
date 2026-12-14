/**
 * На iPhone (особенно в PWA) height: 100dvh короче экрана — снизу остаётся полоска фона.
 * Высоту берём из visualViewport, а низ вкладок заливаем в safe-area.
 */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  if (!vv) return;

  let baseline = Math.round(Math.max(window.innerHeight, vv.height + vv.offsetTop));

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const apply = () => {
    const h = Math.round(vv.height);
    const top = Math.round(vv.offsetTop);
    const kb = typing() && baseline - h > 72;

    if (!kb) {
      baseline = Math.max(baseline, Math.round(h + top), window.innerHeight);
      root.style.setProperty('--app-top', '0px');
      root.style.setProperty('--app-h', `${baseline}px`);
      root.classList.remove('keyboard');
      if (top > 0) window.scrollTo(0, 0);
    } else {
      root.style.setProperty('--app-top', `${top}px`);
      root.style.setProperty('--app-h', `${h}px`);
      root.classList.add('keyboard');
    }
  };

  apply();
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('focusin', apply);
  window.addEventListener('focusout', () => {
    requestAnimationFrame(apply);
    window.setTimeout(apply, 50);
    window.setTimeout(apply, 400);
  });
  window.addEventListener('orientationchange', () => {
    baseline = 0;
    window.setTimeout(apply, 100);
    window.setTimeout(apply, 450);
  });
  window.addEventListener('pageshow', apply);
}