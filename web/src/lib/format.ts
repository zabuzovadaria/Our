const timeFmt = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
const dayYearFmt = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });

export const clock = (ts: number): string => timeFmt.format(ts);

const startOfDay = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0);

export const sameDay = (a: number, b: number): boolean => startOfDay(a) === startOfDay(b);

export function dayLabel(ts: number): string {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86_400_000);
  if (days === 0) return 'Сегодня';
  if (days === 1) return 'Вчера';
  return new Date(ts).getFullYear() === new Date().getFullYear() ? dayFmt.format(ts) : dayYearFmt.format(ts);
}

export function lastSeenLabel(ts: number | null): string {
  if (!ts) return 'не в сети';
  const mins = Math.floor((Date.now() - ts) / 60_000);
  if (mins < 1) return 'в сети только что';
  if (mins < 60) return `в сети ${mins} мин назад`;
  if (sameDay(ts, Date.now())) return `в сети сегодня в ${clock(ts)}`;
  if (dayLabel(ts) === 'Вчера') return `в сети вчера в ${clock(ts)}`;
  return `в сети ${dayFmt.format(ts)}`;
}

/** 75 → «1:15» */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Длительность звонка словами: «12 мин», «1 ч 5 мин», «40 с». */
export function durationWords(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} с`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} мин`;
  return m % 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${Math.floor(m / 60)} ч`;
}
