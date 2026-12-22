/** Когда человек последний раз касался плеера или кнопок фильма. */
let gestureAt = 0;

/** Касание плеера или кнопки. Без него самопроизвольный запуск ролика не считается командой человека. */
export function noteFilmGesture(): void {
  gestureAt = Date.now();
}

export function filmGestureRecent(): boolean {
  return Date.now() - gestureAt < 4000;
}
