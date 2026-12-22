// Подготовка вложений до шифрования: сжатие фото, кадр для видео, проверка размера.
import { toB64 } from './b64.ts';
import { nativeApp } from './native.ts';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACH = 10;
const PHOTO_SIDE = 2048;
const NAME_MAX = 120;

export type PickKind = 'photo' | 'video' | 'file';

/** Выбранный файл до отправки: в окне предпросмотра его можно убрать. */
export interface Picked {
  key: string;
  file: File;
  kind: PickKind;
}

export type Prepared =
  | { kind: 'photo'; bytes: Uint8Array<ArrayBuffer>; mime: string; w: number; h: number; size: number; thumb: string }
  | {
      kind: 'video';
      bytes: Uint8Array<ArrayBuffer>;
      mime: string;
      w: number;
      h: number;
      dur: number;
      size: number;
      name: string;
      thumb?: string;
    }
  | { kind: 'file'; bytes: Uint8Array<ArrayBuffer>; mime: string; name: string; size: number };

export class AttachError extends Error {}

const isImage = (f: File) => /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(f.type);
const isVideo = (f: File) => /^video\//i.test(f.type);

export function pick(files: FileList | File[], asFiles: boolean): Picked[] {
  return [...files].map((file) => ({
    key: crypto.randomUUID(),
    file,
    kind: asFiles ? 'file' : isImage(file) ? 'photo' : isVideo(file) ? 'video' : 'file',
  }));
}

export const cleanName = (name: string): string =>
  name.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, NAME_MAX) || 'файл';

async function toBytes(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.arrayBuffer());
}

function canvasJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new AttachError('Картинка не открылась'))), 'image/jpeg', quality),
  );
}

/** Крошечная размытая копия: видна сразу, пока само фото расшифровывается. */
function tinyThumb(src: CanvasImageSource, w: number, h: number, side: number, quality: number): string {
  const k = side / Math.max(w, h);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

async function preparePhoto(file: File): Promise<Prepared> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Формат, который браузер не рисует (например, HEIC не в Safari): уйдёт файлом.
    return prepareFile(file);
  }
  const { width: w, height: h } = bitmap;
  const thumb = tinyThumb(bitmap, w, h, 40, 0.5);
  // GIF после перерисовки перестанет двигаться: отправляем как есть.
  if (file.type === 'image/gif') {
    bitmap.close();
    if (file.size > MAX_FILE_BYTES) throw new AttachError('Файл больше 20 МБ');
    return { kind: 'photo', bytes: await toBytes(file), mime: 'image/gif', w, h, size: file.size, thumb };
  }
  const k = Math.min(1, PHOTO_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvasJpeg(canvas, 0.86);
  return {
    kind: 'photo',
    bytes: await toBytes(blob),
    mime: 'image/jpeg',
    w: canvas.width,
    h: canvas.height,
    size: blob.size,
    thumb,
  };
}

function videoMeta(file: File): Promise<{ w: number; h: number; dur: number; thumb?: string }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    let done = false;
    const finish = (thumb?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const out = { w: v.videoWidth || 0, h: v.videoHeight || 0, dur: Number.isFinite(v.duration) ? v.duration : 0, thumb };
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(out);
    };
    // Телефон может не отдать кадр: видео всё равно уйдёт, только без обложки.
    const timer = window.setTimeout(() => finish(), 6000);
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(0.5, (v.duration || 1) / 3);
    };
    v.onseeked = () => {
      try {
        finish(v.videoWidth ? tinyThumb(v, v.videoWidth, v.videoHeight, 200, 0.6) : undefined);
      } catch {
        finish();
      }
    };
    v.onerror = () => finish();
    v.src = url;
  });
}

async function prepareVideo(file: File): Promise<Prepared> {
  if (file.size > MAX_FILE_BYTES) throw new AttachError('Видео больше 20 МБ. Отправьте покороче');
  const meta = await videoMeta(file);
  if (!meta.w) return prepareFile(file);
  return {
    kind: 'video',
    bytes: await toBytes(file),
    mime: file.type || 'video/mp4',
    name: cleanName(file.name),
    size: file.size,
    ...meta,
  };
}

async function prepareFile(file: File): Promise<Prepared> {
  if (file.size > MAX_FILE_BYTES) throw new AttachError(`«${cleanName(file.name)}» больше 20 МБ`);
  if (file.size === 0) throw new AttachError(`«${cleanName(file.name)}» пустой`);
  return {
    kind: 'file',
    bytes: await toBytes(file),
    mime: file.type || 'application/octet-stream',
    name: cleanName(file.name),
    size: file.size,
  };
}

export function prepare(p: Picked): Promise<Prepared> {
  if (p.kind === 'photo') return preparePhoto(p.file);
  if (p.kind === 'video') return prepareVideo(p.file);
  return prepareFile(p.file);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

export function extOf(name: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? m[1]!.toUpperCase() : 'ФАЙЛ';
}

/** Только наша маленькая JPEG-картинка: другие адреса из чужого сообщения на страницу не попадут. */
export const safeThumb = (t: unknown): string | null =>
  typeof t === 'string' && t.length < 20_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(t) ? t : null;

/** Сохранить расшифрованный файл: на телефоне — через «Поделиться», на компьютере — загрузкой. */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const native = nativeApp();
  if (native?.saveFile) {
    native.saveFile(toB64(await blob.arrayBuffer()), name, blob.type || 'application/octet-stream', true);
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  const mobile = window.matchMedia('(pointer: coarse)').matches;
  if (mobile && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
