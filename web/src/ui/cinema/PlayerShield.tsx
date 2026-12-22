// Прозрачный слой над плеером: касание ставит паузу, чужие ролики ВК не открываются.
import { useCinema } from '../../state/cinema.ts';
import { toggleFilm } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';

export function PlayerShield({ on }: { on: boolean }) {
  const playing = useCinema((s) => s.room?.status === 'playing');
  const stalled = useCinema((s) => s.stalled);
  if (!on) return null;
  return (
    <button
      type="button"
      className="player-shield"
      disabled={stalled}
      aria-label={playing ? 'Пауза' : 'Смотреть'}
      onClick={() => {
        noteFilmGesture();
        toggleFilm();
      }}
    />
  );
}
