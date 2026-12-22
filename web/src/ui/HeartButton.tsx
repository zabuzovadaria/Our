// Кнопка «Сердечко»: касание — одно, удержание — пульс до 8 секунд.
import { useEffect, useRef, useState } from 'react';
import { socket } from '../lib/socket.ts';
import { startPulse, stopPulse, tapHeart } from '../state/hearts.ts';
import { toast, useApp } from '../state/store.ts';
import { IconHeart } from './icons.tsx';

const HOLD_MS = 320;

export function HeartButton({ className = '' }: { className?: string }) {
  const connected = useApp((s) => s.connected);
  const live = connected || socket.open;
  const [held, setHeld] = useState(false);
  const [bump, setBump] = useState(0);
  const timer = useRef(0);
  const down = useRef(false);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      stopPulse();
    },
    [],
  );

  const release = (send: boolean) => {
    if (!down.current) return;
    down.current = false;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = 0;
      if (send) {
        tapHeart();
        setBump((n) => n + 1);
      }
      return;
    }
    stopPulse();
    setHeld(false);
  };

  return (
    <button
      type="button"
      className={`heart-btn ${held ? 'held' : ''} ${className}`}
      aria-label="Сердечко. Удерживайте, чтобы отправить пульс"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button > 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        down.current = true;
        timer.current = window.setTimeout(() => {
          timer.current = 0;
          if (!live) {
            down.current = false;
            toast('Нет сети. Пульс дойдёт только при живой связи');
            return;
          }
          setHeld(true);
          startPulse(() => {
            down.current = false;
            setHeld(false);
          });
        }, HOLD_MS);
      }}
      onPointerUp={() => release(true)}
      onPointerCancel={() => release(false)}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          tapHeart();
          setBump((n) => n + 1);
        }
      }}
    >
      <span key={bump} className={bump ? 'pop' : ''}>
        <IconHeart size={26} />
      </span>
    </button>
  );
}
