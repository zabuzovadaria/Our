/** Клавиатура на iPhone сдвигает страницу и оставляет полоску снизу. Держим экран в видимой области. */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let full = Math.round(Math.max(window.innerHeight, (vv?.height ?? 0) + (vv?.offsetTop ?? 0)));
  let settleUntil = 0;

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const apply = () => {
    const height = Math.round(vv?.height ?? window.innerHeight);
    const offset = vv?.offsetTop ?? 0;
    const visible = Math.round(height + offset);
    const open = typing() && full - height > 80;
    // Сразу после закрытия клавиатуры телефон ещё мгновение врёт про высоту. Старую не забываем.
    if (open) settleUntil = Date.now() + 400;
    const settling = !open && Date.now() < settleUntil && visible < full - 40;
    if (!open && !settling) full = Math.max(visible, window.innerHeight);
    root.classList.toggle('keyboard', open);
    if (open) {
      root.style.setProperty('--vv-top', `${Math.round(offset)}px`);
      root.style.setProperty('--vv-height', `${height}px`);
    } else {
      root.style.removeProperty('--vv-top');
      root.style.removeProperty('--vv-height');
      if (offset > 1) window.scrollTo(0, 0);
    }
  };

  apply();
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('focusin', apply);
  window.addEventListener('focusout', () => {
    window.setTimeout(apply, 50);
    window.setTimeout(apply, 360);
  });
  window.addEventListener('orientationchange', () => {
    full = 0;
    settleUntil = 0;
    window.setTimeout(apply, 150);
  });
}
