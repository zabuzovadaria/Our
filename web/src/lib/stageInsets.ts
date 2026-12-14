/** Видимая зона чата: под шапкой и над нижним меню (для кружка на весь экран). */
export function setChatStageInsets(): () => void {
  const shell = document.querySelector('.shell');
  const root = document.documentElement;
  if (!shell) return () => {};
  const apply = () => {
    const shellBox = shell.getBoundingClientRect();
    const head = shell.querySelector('.chat-head, .chat-sheet-head');
    const tabs = shell.querySelector('.tabs');
    const top = head ? Math.max(0, Math.round(head.getBoundingClientRect().bottom - shellBox.top)) : 0;
    const bottom = tabs ? Math.max(0, Math.round(shellBox.bottom - tabs.getBoundingClientRect().top)) : 0;
    root.style.setProperty('--chat-stage-top', `${top}px`);
    root.style.setProperty('--chat-stage-bottom', `${bottom}px`);
  };
  apply();
  const vv = window.visualViewport;
  vv?.addEventListener('resize', apply);
  window.addEventListener('resize', apply);
  return () => {
    root.style.removeProperty('--chat-stage-top');
    root.style.removeProperty('--chat-stage-bottom');
    vv?.removeEventListener('resize', apply);
    window.removeEventListener('resize', apply);
  };
}