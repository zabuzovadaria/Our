/** Подгонка высоты только пока открыта клавиатура; иначе экран на весь viewport через inset:0. */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  if (!vv) return;

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const apply = () => {
    const h = Math.round(vv.height);
    const top = Math.round(vv.offsetTop);
    const kb = typing() && window.innerHeight - h > 72;

    root.classList.toggle('keyboard', kb);
    if (kb) {
      root.style.setProperty('--app-top', `${top}px`);
      root.style.setProperty('--app-h', `${h}px`);
    } else {
      root.style.removeProperty('--app-top');
      root.style.removeProperty('--app-h');
      if (top > 0) window.scrollTo(0, 0);
    }
  };

  apply();
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  window.addEventListener('focusin', apply);
  window.addEventListener('focusout', () => {
    requestAnimationFrame(apply);
    window.setTimeout(apply, 50);
    window.setTimeout(apply, 400);
  });
  window.addEventListener('orientationchange', () => window.setTimeout(apply, 150));
}