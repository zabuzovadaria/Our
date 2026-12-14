// Стикер в ленте и в сетке: WebP, WebM и анимированные .tgs (Telegram).
import { type RefObject, useEffect, useRef, useState } from 'react';
import lottie, { type AnimationItem } from 'lottie-web';
import { inflate } from 'pako';
import { reducedMotion } from '../../lib/platform.ts';

const extOf = (src: string): string => src.split(/[?#]/)[0]?.split('.').pop()?.toLowerCase() ?? '';

function useInView<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver((xs) => xs.some((x) => x.isIntersecting) && setSeen(true), {
      rootMargin: '80px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

function TgsLottie({
  src,
  fill,
  px,
  alt,
  active,
}: {
  src: string;
  fill?: boolean;
  px: number;
  alt: string;
  active: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const anim = useRef<AnimationItem | null>(null);

  useEffect(() => {
    if (!active || reducedMotion()) return;
    let dead = false;
    const boxEl = box.current;
    (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) return;
        const raw = inflate(new Uint8Array(await res.arrayBuffer()));
        const json = JSON.parse(new TextDecoder().decode(raw));
        if (dead || !box.current) return;
        anim.current?.destroy();
        anim.current = lottie.loadAnimation({
          container: box.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: json,
        });
      } catch {
        /* без сети или битый файл — пустой квадрат */
      }
    })();
    return () => {
      dead = true;
      anim.current?.destroy();
      anim.current = null;
      if (boxEl) boxEl.innerHTML = '';
    };
  }, [src, active]);

  useEffect(() => {
    if (!anim.current) return;
    if (active && !reducedMotion()) anim.current.play();
    else anim.current.pause();
  }, [active]);

  return (
    <div
      ref={box}
      className="sticker-tgs"
      style={fill ? { width: '100%', height: '100%' } : { width: px, height: px }}
      role="img"
      aria-label={alt}
    />
  );
}

/** Показывает стикер; анимации грузятся только когда элемент рядом с экраном. */
export function StickerMedia({ src, alt, size }: { src: string; alt: string; size?: number }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  const ext = extOf(src);
  const px = size ?? 152;
  const boxStyle = size != null ? { width: px, height: px } : { width: '100%', height: '100%' };
  const style = { width: '100%', height: '100%', objectFit: 'contain' as const };

  return (
    <div ref={ref} className="sticker-media" style={boxStyle}>
      {!seen ? null : ext === 'webm' ? (
        <video
          src={src}
          style={style}
          autoPlay
          loop
          muted
          playsInline
          preload="metadata"
          aria-label={alt}
        />
      ) : ext === 'tgs' ? (
        <TgsLottie src={src} px={px} fill={size == null} alt={alt} active={seen} />
      ) : (
        <img src={src} alt={alt} width={px} height={px} draggable={false} loading="lazy" style={size == null ? style : undefined} />
      )}
    </div>
  );
}