/**
 * Клавиатура на iPhone сдвигает страницу и после закрытия часто оставляет её сдвинутой:
 * снизу появляется пустая полоса. Пока клавиатура открыта, экран повторяет видимую область,
 * а после закрытия страница возвращается на место.
 */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  if (!vv) return;
  let full = Math.max(window.innerHeight, Math.round(vv.height));

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const settle = () => {
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (document.scrollingElement && document.scrollingElement.scrollTop) document.scrollingElement.scrollTop = 0;
  };

  const apply = () => {
    const h = Math.round(vv.height);
    const top = Math.round(vv.offsetTop);
    const kb = typing() && full - h > 120;

    root.classList.toggle('keyboard', kb);
    if (kb) {
      root.style.setProperty('--app-top', `${top}px`);
      root.style.setProperty('--app-h', `${h}px`);
      return;
    }
    full = Math.max(h, window.innerHeight);
    root.style.removeProperty('--app-top');
    root.style.removeProperty('--app-h');
    settle();
  };

  apply();
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('scroll', () => {
    if (!root.classList.contains('keyboard')) settle();
  });
  window.addEventListener('focusin', apply);
  window.addEventListener('focusout', () => {
    requestAnimationFrame(apply);
    window.setTimeout(apply, 100);
    window.setTimeout(apply, 450);
  });
  window.addEventListener('orientationchange', () => {
    full = 0;
    window.setTimeout(apply, 150);
    window.setTimeout(apply, 500);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') window.setTimeout(apply, 50);
  });
}
