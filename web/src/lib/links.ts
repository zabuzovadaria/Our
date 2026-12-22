// Разбор ссылок для совместного просмотра. Новый источник — это ещё одна ветка здесь и свой плеер.

export type CinemaSource =
  | { source: 'youtube'; videoId: string; start: number }
  | { source: 'vk'; oid: string; id: string; hash: string | null }
  | { source: 'file'; filmId: string };

export type CinemaLink = CinemaSource & { url: string };

const YT_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];
const VK_HOSTS = ['vk.com', 'vk.ru', 'vkvideo.ru'];
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

const hostIs = (host: string, list: string[]): boolean =>
  list.some((h) => host === h || host.endsWith(`.${h}`));

function firstUrl(text: string): URL | null {
  const raw = /https?:\/\/\S+/i.exec(text)?.[0] ?? /(?:[\w-]+\.)+[a-z]{2,}\/\S*/i.exec(text)?.[0];
  if (!raw) return null;
  try {
    return new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

/** «90», «1m30s», «1h2m3s» → секунды */
function parseStart(v: string | null): number {
  if (!v) return 0;
  if (/^\d+$/.test(v)) return Number(v);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

export function parseCinemaLink(text: string): CinemaLink | null {
  const u = firstUrl(text.trim());
  if (!u) return null;
  const host = u.hostname.toLowerCase();

  if (hostIs(host, YT_HOSTS)) {
    const parts = u.pathname.split('/').filter(Boolean);
    const id =
      host.endsWith('youtu.be')
        ? parts[0]
        : parts[0] === 'watch'
          ? u.searchParams.get('v')
          : ['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')
            ? parts[1]
            : null;
    if (!id || !YT_ID.test(id)) return null;
    return {
      source: 'youtube',
      videoId: id,
      start: parseStart(u.searchParams.get('t') ?? u.searchParams.get('start')),
      url: u.toString(),
    };
  }

  if (hostIs(host, VK_HOSTS)) {
    // Готовая ссылка плеера: video_ext.php?oid=…&id=…&hash=…
    if (u.pathname.endsWith('video_ext.php')) {
      const oid = u.searchParams.get('oid');
      const id = u.searchParams.get('id');
      if (oid && id && /^-?\d+$/.test(oid) && /^\d+$/.test(id)) {
        const hash = u.searchParams.get('hash');
        return { source: 'vk', oid, id, hash: hash && /^[\w-]+$/.test(hash) ? hash : null, url: u.toString() };
      }
      return null;
    }
    // vk.com/video-123_456, vkvideo.ru/video123_456, vk.com/clip-1_2, …?z=video-123_456
    const m = /(?:video|clip)(-?\d+)_(\d+)/.exec(decodeURIComponent(u.pathname + u.search));
    if (!m) return null;
    return { source: 'vk', oid: m[1]!, id: m[2]!, hash: null, url: u.toString() };
  }

  return null;
}

export function embedUrl(link: CinemaSource): string {
  if (link.source === 'file') {
    return `/api/cinema/films/${link.filmId}/stream`;
  }
  if (link.source === 'youtube') {
    const q = new URLSearchParams({
      enablejsapi: '1',
      playsinline: '1',
      rel: '0',
      fs: '0',
      origin: location.origin,
    });
    if (link.start) q.set('start', String(link.start));
    return `https://www.youtube.com/embed/${link.videoId}?${q}`;
  }
  // У ролика сообщества владелец отрицательный: oid=-123
  const q = new URLSearchParams({ oid: link.oid, id: link.id, hd: '2', js_api: '1' });
  if (link.hash) q.set('hash', link.hash);
  return `https://vk.com/video_ext.php?${q}`;
}

/** Адрес покороче для приглашения, пока название ролика неизвестно. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = (u.pathname + u.search).replace(/\/$/, '');
    const s = u.hostname.replace(/^www\./, '') + tail;
    return s.length > 48 ? `${s.slice(0, 47)}…` : s;
  } catch {
    return url;
  }
}
