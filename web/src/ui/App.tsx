import { type ReactNode, useEffect, useRef } from 'react';
import { keepScreenOn } from '../lib/platform.ts';
import { setMinimized, useCall } from '../state/call.ts';
import { unreadCount, useChat } from '../state/chat.ts';
import { useCinema } from '../state/cinema.ts';
import { type Tab, setApp, useApp } from '../state/store.ts';
import { CallPip, CallScreen, IncomingCall, MiniCall, RemoteAudio } from './CallUi.tsx';
import { Onboarding } from './Onboarding.tsx';
import { HeartsOverlay, LinkRequestModal, Toast } from './Overlays.tsx';
import { InviteScreen, VerifyScreen } from './PairSetup.tsx';
import { ChatScreen } from './chat/ChatScreen.tsx';
import { CinemaInviteBanner, CinemaScreen } from './cinema/CinemaScreen.tsx';
import { IconChat, IconClose, IconFilm, IconHeart, IconSettings } from './icons.tsx';
import { Viewer } from './Viewer.tsx';
import { SettingsScreen } from './settings/SettingsScreen.tsx';

function Tabs() {
  const tab = useApp((s) => s.tab);
  const me = useApp((s) => s.me?.id);
  const links = useApp((s) => s.links.length);
  const unread = useChat((s) => unreadCount(s.messages, me));
  const cinemaOn = useCinema((s) => !!s.invite || (!!s.room && s.joined));

  const item = (id: Tab, title: string, icon: ReactNode, badge?: ReactNode) => (
    <button
      type="button"
      role="tab"
      className="tab"
      aria-selected={tab === id}
      onClick={() => setApp(id === 'settings' && tab === 'settings' ? { settingsPage: null } : { tab: id })}
    >
      {icon}
      {title}
      {badge}
    </button>
  );

  return (
    <nav className="tabs" role="tablist" aria-label="Разделы">
      {item(
        'chat',
        'Чат',
        <IconChat />,
        unread > 0 && tab !== 'chat' && <span className="badge">{unread > 99 ? '99+' : unread}</span>,
      )}
      {item('cinema', 'Кино', <IconFilm />, cinemaOn && tab !== 'cinema' && <span className="badge dot" />)}
      {item('settings', 'Настройки', <IconSettings />, links > 0 && <span className="badge dot" />)}
    </nav>
  );
}

function Main() {
  const tab = useApp((s) => s.tab);
  const cinemaChat = useApp((s) => s.cinemaChat);
  const phase = useCall((s) => s.phase);
  const minimized = useCall((s) => s.minimized);
  const watching = useCinema((s) => s.joined);
  const talking = phase !== 'idle' && phase !== 'incoming';

  // Экран не гаснет, пока идёт разговор или фильм.
  useEffect(() => {
    keepScreenOn(phase !== 'idle' || watching);
    return () => keepScreenOn(false);
  }, [phase, watching]);

  const chatInSheet = cinemaChat && tab === 'cinema';

  // В кино полный экран звонка закрыл бы фильм: при входе на вкладку разговор сворачивается.
  const seenTab = useRef(tab);
  useEffect(() => {
    if (tab === 'cinema' && seenTab.current !== 'cinema' && talking) setMinimized(true);
    seenTab.current = tab;
  }, [tab, talking]);

  return (
    <>
      {/* Вкладки не размонтируются: фильм и лента живут, пока открыта другая вкладка. */}
      <div className="pane" hidden={tab !== 'chat'}>
        {!chatInSheet && <ChatScreen visible={tab === 'chat'} />}
      </div>
      <div className="pane" hidden={tab !== 'cinema'}>
        <CinemaScreen />
      </div>
      <div className="pane" hidden={tab !== 'settings'}>
        {tab === 'settings' && <SettingsScreen />}
      </div>
      <CinemaInviteBanner />
      <Tabs />

      {chatInSheet && (
        <div
          className="backdrop clear"
          onClick={(e) => {
            if (e.target === e.currentTarget) setApp({ cinemaChat: false });
          }}
        >
          <div className="chat-sheet" role="dialog" aria-label="Чат">
            <div className="chat-sheet-head">
              <b>Чат</b>
              <button type="button" className="icon-btn" onClick={() => setApp({ cinemaChat: false })} aria-label="Закрыть чат">
                <IconClose />
              </button>
            </div>
            <ChatScreen visible compact />
          </div>
        </div>
      )}

      {talking && minimized && !(tab === 'cinema' && watching) && <MiniCall />}
      {talking && !minimized && <CallScreen />}
      {phase === 'incoming' && <IncomingCall />}
      <Viewer />
      <RemoteAudio />
      <CallPip />
    </>
  );
}

export function App() {
  const phase = useApp((s) => s.phase);
  const linked = phase === 'ready' || phase === 'verify' || phase === 'invite';
  return (
    <div className="shell">
      {phase === 'loading' && (
        <div className="splash">
          <IconHeart size={64} />
        </div>
      )}
      {phase === 'start' && <Onboarding />}
      {phase === 'invite' && <InviteScreen />}
      {phase === 'verify' && <VerifyScreen />}
      {phase === 'ready' && <Main />}
      {linked && <LinkRequestModal />}
      <HeartsOverlay />
      <Toast />
    </div>
  );
}
