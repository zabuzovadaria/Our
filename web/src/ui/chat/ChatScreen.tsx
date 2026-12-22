import { useEffect, useState } from 'react';
import { lastSeenLabel } from '../../lib/format.ts';
import { socket } from '../../lib/socket.ts';
import { type PushState, enablePush, pushAsked, pushState, rememberPushAsked } from '../../lib/push.ts';
import { startCall, useCall } from '../../state/call.ts';
import { useChat } from '../../state/chat.ts';
import { errorText, toast, useApp } from '../../state/store.ts';
import { Avatar, useTicker } from '../common.tsx';
import { IconBell, IconPhone, IconVideo } from '../icons.tsx';
import { Composer } from './Composer.tsx';
import { MessageList } from './MessageList.tsx';

function Header() {
  const partner = useApp((s) => s.partner);
  const online = useApp((s) => s.partnerOnline);
  const typing = useApp((s) => s.partnerTyping);
  const connected = useApp((s) => s.connected);
  const busy = useCall((s) => s.phase !== 'idle');
  useTicker(30_000);
  useTicker(2000);

  const live = connected || socket.open;
  const netUp = typeof navigator === 'undefined' ? true : navigator.onLine;
  const status = typing ? 'печатает…' : online ? 'в сети' : lastSeenLabel(partner?.lastSeen ?? null);
  const linkLabel = live ? status : netUp ? 'подключаемся…' : 'нет сети';
  return (
    <header className="topbar chat-head">
      <Avatar user={partner} size={40} />
      <div className="chat-who">
        <b>{partner?.name ?? ''}</b>
        <span className={typing || online ? 'on' : ''}>{linkLabel}</span>
      </div>
      <button
        type="button"
        className="icon-btn accent"
        aria-label="Позвонить"
        disabled={busy}
        onClick={() => void startCall(false)}
      >
        <IconPhone />
      </button>
      <button
        type="button"
        className="icon-btn accent"
        aria-label="Видеозвонок"
        disabled={busy}
        onClick={() => void startCall(true)}
      >
        <IconVideo />
      </button>
    </header>
  );
}

/** Мягкий вопрос про уведомления: после первого своего сообщения, а не на пустом старте. */
function PushPrompt() {
  const me = useApp((s) => s.me?.id);
  const vapid = useApp((s) => s.vapidPublicKey);
  const sentOne = useChat((s) => s.messages.some((m) => m.senderId === me && m.local === 'sent'));
  const [state, setState] = useState<PushState | null>(null);
  const [hidden, setHidden] = useState(pushAsked);

  useEffect(() => {
    if (sentOne && !hidden) void pushState().then(setState);
  }, [sentOne, hidden]);

  if (hidden || !sentOne || state !== 'off') return null;
  const close = () => {
    rememberPushAsked();
    setHidden(true);
  };
  return (
    <div className="push-prompt">
      <IconBell />
      <span>Включить уведомления, чтобы не пропускать сообщения и звонки?</span>
      <button
        type="button"
        className="btn primary"
        onClick={async () => {
          close();
          try {
            const st = await enablePush(vapid);
            if (st === 'on') toast('Уведомления включены');
            else if (st === 'denied') toast('Уведомления запрещены в настройках телефона');
          } catch (e) {
            toast(errorText(e, 'Не удалось включить уведомления'));
          }
        }}
      >
        Включить
      </button>
      <button type="button" className="btn ghost" onClick={close}>
        Не сейчас
      </button>
    </div>
  );
}

export function ChatScreen({ visible, compact = false }: { visible: boolean; compact?: boolean }) {
  useTicker(2000);
  const connected = useApp((s) => s.connected);
  const live = connected || socket.open;
  const netUp = typeof navigator === 'undefined' ? true : navigator.onLine;
  const showNetBar = !live && netUp && socket.reconnecting;
  const showOfflineBar = !live && !netUp;
  return (
    <div className={`screen chat ${compact ? 'compact' : ''}`}>
      {!compact && <Header />}
      {showNetBar && <div className="net-bar">Связь с сервером… Сообщения могут идти с задержкой</div>}
      {showOfflineBar && <div className="net-bar">Нет сети. Сообщения уйдут, когда связь вернётся</div>}
      <MessageList visible={visible} />
      {!compact && <PushPrompt />}
      <Composer />
    </div>
  );
}
