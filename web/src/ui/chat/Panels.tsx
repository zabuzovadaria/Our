// Панель под полем ввода: эмодзи и стикеры.
import { useEffect, useState } from 'react';
import { EMOJI_GROUPS, recentEmoji, rememberEmoji } from '../../lib/emoji.ts';
import { sendSticker } from '../../state/chat.ts';
import { loadStickers, useStickers } from '../../state/stickers.ts';
import { IconSmile, IconSticker } from '../icons.tsx';
import { StickerMedia } from './StickerMedia.tsx';

export type PanelTab = 'emoji' | 'stickers';

function EmojiGrid({ onPick }: { onPick: (e: string) => void }) {
  // Ряд «недавние» не перестраивается под пальцем: порядок обновится при следующем открытии панели.
  const [recent] = useState(recentEmoji);
  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
  };
  return (
    <div className="panel-scroll scroll">
      {recent.length > 0 && (
        <>
          <div className="panel-title">Недавние</div>
          <div className="emoji-grid">
            {recent.map((e) => (
              <button key={e} type="button" onClick={() => pick(e)}>
                {e}
              </button>
            ))}
          </div>
        </>
      )}
      {EMOJI_GROUPS.map((g) => (
        <div key={g.title}>
          <div className="panel-title">{g.title}</div>
          <div className="emoji-grid">
            {g.items.map((e) => (
              <button key={e} type="button" onClick={() => pick(e)}>
                {e}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const PACK_KEY = 'our.stickerPack';

function StickerGrid({ onSent }: { onSent: () => void }) {
  const packs = useStickers((s) => s.packs);
  const loaded = useStickers((s) => s.loaded);
  const [packId, setPackId] = useState(() => {
    try {
      return localStorage.getItem(PACK_KEY) ?? 'ours';
    } catch {
      return 'ours';
    }
  });

  useEffect(() => void loadStickers(), []);

  useEffect(() => {
    if (!packs.length) return;
    if (!packs.some((p) => p.id === packId)) setPackId(packs[0]!.id);
  }, [packs, packId]);

  const pickPack = (id: string) => {
    setPackId(id);
    try {
      localStorage.setItem(PACK_KEY, id);
    } catch {
      /* приватный режим */
    }
  };

  if (loaded && !packs.length) {
    return <div className="panel-empty muted">Стикеры не загрузились. Проверьте сеть и откройте панель снова.</div>;
  }

  const pack = packs.find((p) => p.id === packId) ?? packs[0];

  return (
    <div className="sticker-panel">
      <div className="sticker-packs" role="tablist" aria-label="Наборы стикеров">
        {packs.map((p) => {
          const thumb = p.stickers[0];
          if (!thumb) return null;
          const src = `/stickers/${p.id}/${thumb.file}`;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              className="sticker-pack-tab"
              aria-selected={p.id === packId}
              aria-label={p.title}
              title={p.title}
              onClick={() => pickPack(p.id)}
            >
              <StickerMedia src={src} alt="" size={40} />
            </button>
          );
        })}
      </div>
      <div className="panel-scroll scroll" key={pack?.id ?? 'none'}>
        {pack ? (
          <div className="sticker-grid">
            {pack.stickers.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.alt}
                onClick={() => {
                  void sendSticker(pack.id, s.id);
                  onSent();
                }}
              >
                <StickerMedia src={`/stickers/${pack.id}/${s.file}`} alt={s.alt} />
              </button>
            ))}
          </div>
        ) : (
          <div className="panel-empty muted">Загрузка…</div>
        )}
      </div>
    </div>
  );
}

export function Panel({
  tab,
  setTab,
  onEmoji,
  onSticker,
}: {
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  onEmoji: (e: string) => void;
  onSticker: () => void;
}) {
  return (
    <div className="panel">
      {tab === 'emoji' ? <EmojiGrid onPick={onEmoji} /> : <StickerGrid onSent={onSticker} />}
      <div className="panel-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'emoji'} onClick={() => setTab('emoji')}>
          <IconSmile size={20} />
          Эмодзи
        </button>
        <button type="button" role="tab" aria-selected={tab === 'stickers'} onClick={() => setTab('stickers')}>
          <IconSticker size={20} />
          Стикеры
        </button>
      </div>
    </div>
  );
}
