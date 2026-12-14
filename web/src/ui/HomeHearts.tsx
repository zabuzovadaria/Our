// Летящие сердечки на стартовом экране: только снизу, бесконечно поднимаются вверх.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { reducedMotion } from '../lib/platform.ts';
import { HEART_PATH } from './icons.tsx';

interface Flying {
  id: number;
  left: number;
  size: number;
  dur: number;
  delay: number;
  sway: number;
  tilt: number;
  hue: number;
}

const MAX = 36;

function spawn(id: number): Flying {
  return {
    id,
    left: 4 + Math.random() * 92,
    size: 14 + Math.random() * 22,
    dur: 5 + Math.random() * 4,
    delay: Math.random() * 0.8,
    sway: -36 + Math.random() * 72,
    tilt: -22 + Math.random() * 44,
    hue: Math.random() * 18 - 8,
  };
}

export function HomeHearts() {
  const [hearts, setHearts] = useState<Flying[]>([]);
  const next = useRef(0);

  useEffect(() => {
    if (reducedMotion()) return;
    const add = () => {
      const h = spawn(++next.current);
      setHearts((list) => [...list, h].slice(-MAX));
    };
    add();
    const id = window.setInterval(add, 520);
    return () => clearInterval(id);
  }, []);

  if (reducedMotion()) return null;

  return (
    <div className="onb-hearts" aria-hidden="true">
      {hearts.map((h) => (
        <span
          key={h.id}
          className="heart-fly onb-heart"
          style={
            {
              left: `${h.left}%`,
              width: h.size,
              height: h.size,
              animationDelay: `${h.delay}s`,
              '--dur': `${h.dur}s`,
              '--sway': `${h.sway}px`,
              '--tilt': `${h.tilt}deg`,
              '--hue': `${h.hue}deg`,
            } as CSSProperties
          }
          onAnimationEnd={() => setHearts((list) => list.filter((x) => x.id !== h.id))}
        >
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d={HEART_PATH} />
          </svg>
        </span>
      ))}
    </div>
  );
}