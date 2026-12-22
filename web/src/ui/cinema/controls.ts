// Кнопки под плеером. На телефоне кнопки внутри плеера ВК мелкие, а пауза во время рекламы
// до ролика не доходит. Наши кнопки шлют команду плееру и сразу делают её общей для двоих.
import { pushRoom, useCinema } from '../../state/cinema.ts';
import { targetTime } from './sync.ts';

export interface FilmPlayer {
  play(): void;
  pause(): void;
  seek(t: number): void;
  time(): number;
}

let current: FilmPlayer | null = null;

/** Плеер на экране. Возвращает отписку. */
export function attachPlayer(p: FilmPlayer): () => void {
  current = p;
  return () => {
    if (current === p) current = null;
  };
}

export function toggleFilm(): void {
  const { room, liveT, stalled } = useCinema.getState();
  if (!room || stalled) return;
  if (room.status === 'playing') {
    current?.pause();
    void pushRoom({ status: 'paused', t: current ? current.time() : liveT });
    return;
  }
  // Продолжаем с общего места: после перезахода плеер стоит на нуле.
  const t = room.status === 'paused' ? room.t : current ? current.time() : liveT;
  if (current && Math.abs(current.time() - t) > 1.5) current.seek(t);
  current?.play();
  void pushRoom({ status: 'playing', t });
}

export function jumpFilm(delta: number): void {
  const { room, stalled } = useCinema.getState();
  if (!room || stalled || room.status === 'waiting') return;
  const t = Math.max(0, targetTime(room) + delta);
  current?.seek(t);
  void pushRoom({ status: room.status, t });
}
