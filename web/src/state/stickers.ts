// Наборы стикеров. Набор — это папка с manifest.json; новый набор добавляется строкой в index.json.
import { create } from 'zustand';

export interface Sticker {
  id: string;
  file: string;
  alt: string;
}

export interface StickerPack {
  id: string;
  title: string;
  stickers: Sticker[];
}

const SAFE = /^[a-z0-9][a-z0-9_-]{0,48}$/;
const SAFE_FILE = /^[A-Za-z0-9._-]+\.(webp|webm|tgs)$/i;

export const useStickers = create<{ packs: StickerPack[]; loaded: boolean }>(() => ({ packs: [], loaded: false }));

let loading: Promise<void> | null = null;

async function json(path: string): Promise<unknown> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(path);
  return res.json();
}

export function loadStickers(): Promise<void> {
  loading ??= (async () => {
    try {
      const index = (await json('/stickers/index.json')) as { packs?: unknown };
      const ids = Array.isArray(index.packs) ? index.packs.filter((p): p is string => typeof p === 'string' && SAFE.test(p)) : [];
      const packs: StickerPack[] = [];
      for (const id of ids) {
        try {
          const m = (await json(`/stickers/${id}/manifest.json`)) as Partial<StickerPack>;
          const stickers = (Array.isArray(m.stickers) ? m.stickers : []).filter(
            (s) => s && SAFE.test(s.id) && SAFE_FILE.test(s.file),
          );
          packs.push({ id, title: String(m.title ?? id), stickers });
        } catch {
          // набор не загрузился: остальные всё равно покажем
        }
      }
      useStickers.setState({ packs, loaded: true });
    } catch {
      useStickers.setState({ loaded: true });
      loading = null;
    }
  })();
  return loading;
}

export function stickerOf(packs: StickerPack[], pack: string, id: string): { src: string; alt: string } | null {
  const s = packs.find((p) => p.id === pack)?.stickers.find((x) => x.id === id);
  return s ? { src: `/stickers/${pack}/${s.file}`, alt: s.alt } : null;
}
