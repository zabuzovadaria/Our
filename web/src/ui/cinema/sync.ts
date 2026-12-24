// Общий ход фильма. Один и тот же разбор для YouTube и ВК: плеер либо догоняет комнату,
// либо человек сам нажал play, паузу или перемотал, и это уходит второму.
import { socket } from '../../lib/socket.ts';
import { type Room, notePlayerTime, pushRoom, useCinema } from '../../state/cinema.ts';
import { filmGestureRecent } from './gesture.ts';

export type PlayerState = 'idle' | 'playing' | 'buffering' | 'paused' | 'ended';

/** Что движок умеет спросить у плеера и что может ему велеть. */
export interface PlayerAdapter {
  state(): PlayerState;
  time(): number;
  play(): void;
  pause(): void;
  seek(t: number): void;
  /** Идёт реклама: плеер не трогаем и его состояние никому не шлём */
  busy?(): boolean;
}

/** Расхождение с общим временем, после которого плеер подтягивается, секунды */
const DRIFT = 1.5;
/** После перемотки плеер доводится точнее: иначе он так и останется на секунду позади */
const DRIFT_FINE = 0.6;
/** Сколько ждём, пока плеер выполнит нашу команду, прежде чем верить его состоянию */
const QUIET_MS = 1500;
/** Не чаще: иначе на слабой сети плеер только и делает, что перематывает */
const FIX_EVERY_MS = 4000;

/** Где сейчас должен быть ролик по состоянию комнаты. */
export function targetTime(room: Room): number {
  return room.status === 'playing' ? room.t + Math.max(0, socket.serverNow() - room.at) / 1000 : room.t;
}

export interface Sync {
  /** Плеер сообщил о событии: сверяемся сразу, не дожидаясь таймера */
  poke(): void;
  stop(): void;
}

export function startSync(p: PlayerAdapter, onNeedTap: (need: boolean) => void): Sync {
  /** Отметка состояния комнаты, которое уже применено к плееру */
  let seenAt = -1;
  let wasStalled = false;
  let quietUntil = 0;
  let commandedAt = 0;
  let retried = false;
  /** Плеер дошёл до состояния, которое мы ему велели */
  let confirmed = true;
  let seekIssued = false;
  let lastFix = 0;
  let last: { time: number; at: number; playing: boolean } | null = null;
  let needTap = false;
  /** Ролик в этом плеере уже запускали */
  let started = false;
  /** Насколько вперёд перематывать: пока плеер подгружает ролик, общее время уходит дальше */
  let lead = 0.3;
  /** Сколько раз ещё можно довести плеер точнее после большой перемотки */
  let fine = 0;
  let fixPending = false;

  const setTap = (v: boolean) => {
    if (v === needTap) return;
    needTap = v;
    onNeedTap(v);
  };

  const run = () => {
    const c = useCinema.getState();
    const room = c.room;
    if (!room || !c.joined) return;

    const st = p.state();
    const cur = p.time();
    const now = Date.now();
    const want = room.status === 'playing';
    // Пока плеер подгружает ролик, он ещё не решил, идёт или стоит: считаем, что он делает то, что нужно комнате.
    const playing = st === 'playing' || (st === 'buffering' && want);
    notePlayerTime(cur);
    const prev = last;
    last = { time: cur, at: now, playing };
    const first = !started && st !== 'idle' && st !== 'buffering';
    if (first) started = true;

    if (p.busy?.()) {
      // После рекламы плеер заново встаёт на общее время.
      seenAt = -1;
      return;
    }

    if (c.stalled) {
      if (st === 'playing' || st === 'buffering') p.pause();
      wasStalled = true;
      return;
    }

    const target = targetTime(room);

    // Комната изменилась (или связь вернулась): плеер догоняет её.
    if (room.at !== seenAt || wasStalled) {
      seenAt = room.at;
      wasStalled = false;
      let acted = false;
      seekIssued = false;
      if (want) {
        if (st !== 'playing' && st !== 'buffering') {
          p.play();
          acted = true;
        }
        if (st !== 'idle' && Math.abs(cur - target) > DRIFT) {
          p.seek(target + lead);
          acted = seekIssued = fixPending = true;
          fine = 2;
          lastFix = now;
        }
      } else {
        if (st === 'playing' || st === 'buffering') {
          p.pause();
          acted = true;
        }
        if (room.status === 'paused' && st !== 'idle' && Math.abs(cur - room.t) > (room.bufferingBy ? 0.12 : 1)) {
          p.seek(room.t);
          acted = seekIssued = true;
          lastFix = now;
        }
      }
      confirmed = playing === want;
      if (acted) {
        quietUntil = now + QUIET_MS;
        commandedAt = now;
        retried = false;
      }
      return;
    }

    if (playing === want && !confirmed) {
      confirmed = true;
      // Команда выполнена: дальше любое изменение считаем действием человека.
      if (!seekIssued) quietUntil = Math.min(quietUntil, now + 300);
    }

    if (now < quietUntil) {
      // Пауза во время рекламы: после ролика плеер ВК сам не останавливается. Держим паузу и здесь.
      if (!want && playing) {
        p.pause();
        return;
      }
      if (playing !== want && !retried && now - commandedAt > 700) {
        retried = true;
        if (want) p.play();
        else p.pause();
      }
      return;
    }

    if (playing !== want) {
      if (!confirmed) {
        if (want) {
          // Телефон не дал запустить ролик без касания: ждём, пока человек нажмёт play сам.
          setTap(true);
          if (now - commandedAt > 2500) {
            commandedAt = now;
            p.play();
          }
        } else {
          commandedAt = now;
          quietUntil = now + 1000;
          p.pause();
        }
        return;
      }
      // Состояние плеера разошлось с комнатой. Командой человека это считается только после касания самого плеера.
      // Иначе ролик снова запускает реклама или телефон, и пауза сама снимается.
      if (!filmGestureRecent()) {
        commandedAt = now;
        quietUntil = now + 1000;
        confirmed = false;
        if (want) p.play();
        else p.pause();
        return;
      }
      // Человек сам нажал play или паузу на плеере. Это становится общим состоянием.
      let t = cur;
      if (playing && first && Math.abs(cur - room.t) > 1) {
        // Плеер только что открыли, а фильм уже смотрели: продолжаем с общего места, а не с начала.
        t = room.t;
        p.seek(t);
        seekIssued = true;
        lastFix = now;
        quietUntil = now + QUIET_MS;
      }
      void pushRoom({ status: playing ? 'playing' : 'paused', t });
      return;
    }

    setTap(false);

    // Человек перемотал: время прыгнуло, хотя мы плеер не трогали.
    if (prev && prev.playing === playing && st !== 'idle') {
      const dt = (now - prev.at) / 1000;
      if (dt < 3) {
        const expected = prev.time + (playing ? dt : 0);
        if (Math.abs(cur - expected) > (playing ? 2 : 1)) {
          // Свой плеер после перемотки ещё подгружается: чуть позже он доведётся до общего времени.
          fine = 2;
          lastFix = now;
          void pushRoom({ status: want ? 'playing' : 'paused', t: cur });
          return;
        }
      }
    }

    // Плеер сам понемногу отстал или убежал: подтягиваем к общему времени.
    if (now - lastFix < FIX_EVERY_MS) return;
    if (want && st === 'playing') {
      const behind = target - cur;
      if (fixPending) {
        // Прошлая перемотка показала, сколько плеер теряет на подгрузке: в следующий раз берём с запасом.
        fixPending = false;
        lead = Math.min(3, Math.max(0, lead + behind * 0.8));
      }
      const big = Math.abs(behind) > DRIFT;
      if (!big && !(fine > 0 && Math.abs(behind) > DRIFT_FINE)) {
        fine = 0;
        return;
      }
      fine = big ? 2 : fine - 1;
      fixPending = true;
      p.seek(target + lead);
    } else if (room.status === 'paused' && st !== 'idle' && Math.abs(cur - room.t) > 1) {
      p.seek(room.t);
    } else {
      return;
    }
    lastFix = now;
    seekIssued = true;
    quietUntil = now + QUIET_MS;
  };

  const safeRun = () => {
    try {
      run();
    } catch {
      // плеер ещё не готов или уже убран
    }
  };

  safeRun();
  const timer = window.setInterval(safeRun, 500);
  const off = useCinema.subscribe((s, prev) => {
    if (s.room !== prev.room || s.stalled !== prev.stalled || s.joined !== prev.joined) safeRun();
  });

  return {
    poke: safeRun,
    stop: () => {
      clearInterval(timer);
      off();
      setTap(false);
    },
  };
}
