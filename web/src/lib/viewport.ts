/** Клавиатура на iPhone сдвигает страницу и оставляет полоску снизу. Держим экран в видимой области. */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let full = Math.round(window.innerHeight);

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const apply = () => {
    const height = Math.round(vv?.height ?? window.innerHeight);
    const offset = Math.round(vv?.offsetTop ?? 0);
    const visible = height + offset;
    if (!typing()) full = Math.max(full, visible, window.innerHeight);
    const open = typing() && full - height > 80;
    root.classList.toggle('keyboard', open);
    if (open) {
      root.style.setProperty('--vv-top', `${offset}px`);
      root.style.setProperty('--vv-height', `${height}px`);
      return;
    }
    root.style.setProperty('--vv-top', '0px');
    root.style.removeProperty('--vv-height');
    if (window.scrollY || offset > 1) window.scrollTo(0, 0);
  };

  apply();
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('focusin', apply);
  window.addEventListener('focusout', () => {
    window.setTimeout(apply, 50);
    window.setTimeout(apply, 360);
  });
  window.addEventListener('orientationchange', () => {
    full = 0;
    window.setTimeout(apply, 150);
  });
}
