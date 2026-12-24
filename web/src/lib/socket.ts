import type { ServerEvent } from '../../../shared/types.ts';

export class SocketError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
  get offline(): boolean {
    return this.code === 'offline' || this.code === 'timeout';
  }
}

type EventListener = (ev: ServerEvent) => void;
type StatusListener = (open: boolean) => void;

interface Pending {
  resolve: (data: unknown) => void;
  reject: (e: Error) => void;
  timer: number;
}

/** Живое соединение с сервером: само переподключается и умеет ждать ответ на команду. */
class Socket {
  private ws: WebSocket | null = null;
  private wanted = false;
  private rid = 0;
  private attempt = 0;
  private pingMiss = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  /** Разница между часами сервера и телефона, мс. */
  clockOffset = 0;
  /** Вызывается, когда соединение не открылось: возможно, сессия отозвана. */
  onRefused: (() => void) | null = null;

  get open(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Ждём переподключение после обрыва (сеть при этом может быть). */
  get reconnecting(): boolean {
    return this.wanted && !this.open;
  }

  private bumpLive(): void {
    if (!this.open) return;
    this.pingMiss = 0;
  }

  serverNow(): number {
    return Date.now() + this.clockOffset;
  }

  on(fn: EventListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  start(): void {
    this.wanted = true;
    this.connect();
  }

  stop(): void {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
      this.failPending();
      for (const fn of this.statusListeners) fn(false);
    }
  }

  /**
   * Сеть пропала, а соединение ещё «висит»: телефон может не сообщать об этом минутами.
   * Закрываем его сами и начинаем подключаться заново.
   */
  drop(): void {
    const ws = this.ws;
    if (!ws) return;
    const wasOpen = ws.readyState === WebSocket.OPEN;
    ws.onclose = null;
    ws.close();
    this.closed(ws, wasOpen);
  }

  private failPending(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new SocketError('offline', 'Нет сети'));
    }
    this.pending.clear();
  }

  private closed(ws: WebSocket, opened: boolean): void {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.pingTimer);
    this.failPending();
    if (opened) for (const fn of this.statusListeners) fn(false);
    else this.onRefused?.();
    if (!this.wanted) return;
    const delay = Math.min(8000, 400 * 2 ** this.attempt++);
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.connect(), delay);
  }

  /** Сеть вернулась или приложение снова на экране: не ждём таймер. */
  nudge(): void {
    if (!this.wanted) return;
    const ws = this.ws;
    if (ws) {
      // Соединение числится открытым, но после сна телефона оно могло умереть: проверяем.
      if (ws.readyState !== WebSocket.OPEN) return;
      this.request({ t: 'ping' }, 8000).catch((e) => {
        if (e instanceof SocketError && e.code === 'timeout' && this.ws === ws) this.onPingMiss(ws);
      });
      return;
    }
    clearTimeout(this.retryTimer);
    this.connect();
  }

  private connect(): void {
    if (!this.wanted || this.ws) return;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    let opened = false;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      opened = true;
      this.attempt = 0;
      this.pingMiss = 0;
      for (const fn of this.statusListeners) fn(true);
      // Проверяем, что сервер отвечает. Молчание дольше восьми секунд значит, что связи нет.
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (this.ws !== ws || document.visibilityState !== 'visible') return;
        this.request<{ serverTime: number }>({ t: 'ping' }, 12_000).then(
          (r) => {
            this.pingMiss = 0;
            if (typeof r?.serverTime === 'number') this.clockOffset = r.serverTime - Date.now();
          },
          (e) => {
            if (e instanceof SocketError && e.code === 'timeout' && this.ws === ws) this.onPingMiss(ws);
          },
        );
      }, 25_000);
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.bumpLive();
      let ev: ServerEvent;
      try {
        ev = JSON.parse(e.data as string) as ServerEvent;
      } catch {
        return;
      }
      if (ev.t === 'ack') {
        const p = this.pending.get(ev.rid);
        if (!p) return;
        this.pending.delete(ev.rid);
        clearTimeout(p.timer);
        if (ev.ok) p.resolve(ev.data);
        else p.reject(new SocketError(ev.code, ev.message));
        return;
      }
      if (ev.t === 'hello') this.clockOffset = ev.serverTime - Date.now();
      for (const fn of this.listeners) fn(ev);
    };
    ws.onclose = () => this.closed(ws, opened);
  }

  private onPingMiss(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.pingMiss++;
    // Один таймаут на слабой сети не рвём сокет — иначе «нет сети» при живом чате.
    if (this.pingMiss >= 2) {
      this.pingMiss = 0;
      this.drop();
    }
  }

  /** Команда без ответа. Если соединения нет, она просто не уходит. */
  send(msg: Record<string, unknown>): boolean {
    if (!this.open) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }

  request<T = unknown>(msg: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
    if (!this.open) return Promise.reject(new SocketError('offline', 'Нет сети'));
    const rid = ++this.rid;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        reject(new SocketError('timeout', 'Сервер не ответил'));
      }, timeoutMs);
      this.pending.set(rid, { resolve: resolve as (d: unknown) => void, reject, timer });
      this.ws!.send(JSON.stringify({ ...msg, rid }));
    });
  }
}

export const socket = new Socket();
