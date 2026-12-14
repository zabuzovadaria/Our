// Запись голосового и кружка. Формат один для обоих телефонов: MP4 (AAC, для кружка ещё H.264).
// Телефон, который так записать не умеет, ничего не шлёт: WebM партнёру iPhone не откроет.

export type RecordKind = 'voice' | 'video_note';

export const RECORD_LIMITS: Record<RecordKind, { maxSec: number; maxBytes: number }> = {
  voice: { maxSec: 5 * 60, maxBytes: 8 * 1024 * 1024 },
  video_note: { maxSec: 60, maxBytes: 12 * 1024 * 1024 },
};
export const MIN_RECORD_SEC = 1;
export const WAVE_BARS = 40;

const TYPES: Record<RecordKind, string[]> = {
  voice: ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'],
  video_note: [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs="avc1.42E01E, mp4a.40.2"',
    'video/mp4',
  ],
};

/** Браузер пообещал формат, а записать не смог: больше не пробуем, пока приложение открыто. */
const broken = new Set<RecordKind>();

export function recordMime(kind: RecordKind): string | null {
  if (broken.has(kind)) return null;
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
  return TYPES[kind].find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Запись оборвалась не по вине человека: телефон не справился с форматом. */
export class RecordFailed extends Error {}

export interface Recording {
  kind: RecordKind;
  blob: Blob;
  mime: string;
  /** секунды */
  duration: number;
  /** Дорожка громкости: WAVE_BARS значений от 0 до 31. Только у голосового. */
  wave: number[];
  /** Маленький кадр кружка (JPEG, data:). Уходит внутри зашифрованного сообщения. */
  thumb?: string;
}

export interface ActiveRecording {
  kind: RecordKind;
  stream: MediaStream;
  startedAt: number;
  /** Громкость прямо сейчас, 0…1: для живой анимации. */
  level(): number;
  stop(): Promise<Recording>;
  cancel(): void;
  /** Вызывается, если запись оборвалась сама. */
  onFail: (() => void) | null;
}

function downsample(peaks: number[]): number[] {
  if (!peaks.length) return new Array<number>(WAVE_BARS).fill(0);
  const out: number[] = [];
  for (let i = 0; i < WAVE_BARS; i++) {
    const from = Math.floor((i * peaks.length) / WAVE_BARS);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / WAVE_BARS));
    let max = 0;
    for (let j = from; j < to && j < peaks.length; j++) max = Math.max(max, peaks[j]!);
    out.push(max);
  }
  // Тихая запись тоже должна выглядеть дорожкой, а не ровной линией.
  const top = Math.max(0.05, ...out);
  return out.map((v) => Math.round(Math.min(1, v / top) * 31));
}

/** iPhone открывает фронталку на 0.5×. Ставим 1× — обычный масштаб, как в камере. */
export async function lockStandardZoom(track: MediaStreamTrack): Promise<void> {
  const caps = track.getCapabilities?.() as { zoom?: { min: number; max: number } } | undefined;
  const zoom = caps?.zoom;
  if (!zoom || zoom.max < 1) return;
  const target = Math.min(zoom.max, Math.max(zoom.min, 1));
  try {
    await track.applyConstraints({ advanced: [{ zoom: target } as unknown as MediaTrackConstraintSet] });
  } catch {
    /* зум на этом телефоне не переключается */
  }
}

export async function startRecording(kind: RecordKind): Promise<ActiveRecording> {
  const mime = recordMime(kind);
  if (!mime) throw new Error('unsupported');

  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48_000 },
  };
  const stream = await navigator.mediaDevices.getUserMedia(
    kind === 'voice'
      ? { audio }
      : {
          audio,
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 },
          },
        },
  );

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) await lockStandardZoom(videoTrack);

  const rec = new MediaRecorder(stream, {
    mimeType: mime,
    // AAC на 32 кбит/с звучит глухо. 128 кбит/с — нормальная речь, файл всё ещё небольшой.
    audioBitsPerSecond: 128_000,
    ...(kind === 'video_note' ? { videoBitsPerSecond: 900_000 } : {}),
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };

  // Громкость снимаем с копии дорожки. На iPhone анализатор, подключённый
  // к той же дорожке, что и запись, делает звук тихим и рваным.
  const ac = new AudioContext();
  const analyser = ac.createAnalyser();
  analyser.fftSize = 512;
  const meterTrack = stream.getAudioTracks()[0]?.clone();
  const meter = meterTrack ? new MediaStream([meterTrack]) : null;
  if (meter) ac.createMediaStreamSource(meter).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  const peaks: number[] = [];
  let current = 0;
  const sampler = window.setInterval(() => {
    analyser.getByteTimeDomainData(buf);
    let max = 0;
    for (const v of buf) max = Math.max(max, Math.abs(v - 128));
    current = max / 128;
    peaks.push(current);
  }, 50);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(sampler);
    meterTrack?.stop();
    for (const t of stream.getTracks()) t.stop();
    void ac.close().catch(() => {});
  };

  const startedAt = performance.now();
  let failed = false;
  let settle: ((e: Error) => void) | null = null;

  const active: ActiveRecording = {
    kind,
    stream,
    startedAt,
    onFail: null,
    level: () => current,
    stop: () =>
      new Promise<Recording>((resolve, reject) => {
        if (failed || rec.state === 'inactive') {
          cleanup();
          reject(new RecordFailed());
          return;
        }
        const duration = (performance.now() - startedAt) / 1000;
        // Если телефон так и не закрыл файл, запись не должна повиснуть навсегда.
        const timer = window.setTimeout(() => settle?.(new RecordFailed()), 5000);
        settle = (e) => {
          clearTimeout(timer);
          settle = null;
          cleanup();
          reject(e);
        };
        rec.onstop = () => {
          clearTimeout(timer);
          settle = null;
          cleanup();
          const blob = new Blob(chunks, { type: mime.split(';')[0] });
          if (!blob.size) {
            reject(new RecordFailed());
            return;
          }
          resolve({ kind, blob, mime: mime.split(';')[0]!, duration, wave: kind === 'voice' ? downsample(peaks) : [] });
        };
        rec.stop();
      }),
    cancel: () => {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.onerror = null;
      if (rec.state !== 'inactive') rec.stop();
      cleanup();
    },
  };

  rec.onerror = () => {
    failed = true;
    broken.add(kind);
    if (settle) settle(new RecordFailed());
    else {
      cleanup();
      active.onFail?.();
    }
  };

  rec.start();
  return active;
}
