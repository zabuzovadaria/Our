import { isNativeApp } from './native.ts';

/** Клавиатура на iPhone сдвигает layout. Сжимаем только область чата, шапку с именем не уводим. */
export function bindViewport(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let full = Math.round(window.innerHeight);

  const typing = () => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('textarea, input, select, [contenteditable="true"]');
  };

  const apk = (): boolean => isNativeApp() || root.classList.contains('android-apk');

  const apply = () => {
    const height = Math.round(vv?.height ?? window.innerHeight);
    const offset = Math.round(vv?.offsetTop ?? 0);
    const visible = height + offset;
    if (!typing()) full = Math.max(full, visible, window.innerHeight);
    const gap = Math.max(0, Math.round(window.innerHeight - height - offset));
    const open = typing() && (apk() ? gap > 24 : full - height > 80);
    root.classList.toggle('keyboard', open);
    if (open) {
      root.style.setProperty('--vv-height', `${height}px`);
      root.style.setProperty('--keyboard-gap', apk() ? '0px' : `${gap}px`);
      root.style.setProperty('--vv-top', '0px');
      return;
    }
    root.style.setProperty('--vv-top', '0px');
    root.style.removeProperty('--vv-height');
    root.style.removeProperty('--keyboard-gap');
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
