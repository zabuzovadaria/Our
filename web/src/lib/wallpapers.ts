// Фон чата: только на этом телефоне, на сервер не уходит.
import { create } from 'zustand';
import { kv } from './idb.ts';

export const WALLPAPER_IDS = ['classic', 'cats', 'hearts', 'berries', 'buns', 'capybara', 'snow', 'custom'] as const;

export type WallpaperId = (typeof WALLPAPER_IDS)[number];

export const WALLPAPERS: { id: Exclude<WallpaperId, 'custom'>; title: string }[] = [
  { id: 'classic', title: 'Без рисунка' },
  { id: 'cats', title: 'Котики' },
  { id: 'hearts', title: 'Сердечки' },
  { id: 'berries', title: 'Ягодки' },
  { id: 'buns', title: 'Булочки' },
  { id: 'capybara', title: 'Капибары' },
  { id: 'snow', title: 'Снежинки' },
];

const KEY = 'our.wallpaper';
const CUSTOM = 'wallpaper.custom';
const MAX_SIDE = 1600;

interface WallState {
  id: WallpaperId;
  custom: string | null;
}

export const useWallpaper = create<WallState>(() => ({ id: 'classic', custom: null }));

function isWallpaper(v: string | null): v is WallpaperId {
  return !!v && (WALLPAPER_IDS as readonly string[]).includes(v);
}

function setCustomUrl(blob: Blob | null): void {
  const old = useWallpaper.getState().custom;
  if (old) URL.revokeObjectURL(old);
  const url = blob ? URL.createObjectURL(blob) : null;
  const root = document.documentElement.style;
  if (url) root.setProperty('--wall-custom', `url("${url}")`);
  else root.removeProperty('--wall-custom');
  useWallpaper.setState({ custom: url });
}

export function applyWallpaper(id: WallpaperId): void {
  if (id === 'custom' && !useWallpaper.getState().custom) id = 'classic';
  localStorage.setItem(KEY, id);
  const root = document.documentElement;
  if (id === 'classic') delete root.dataset.wallpaper;
  else root.dataset.wallpaper = id;
  useWallpaper.setState({ id });
}

/** При запуске: выбранный фон и, если есть, своё фото из хранилища телефона. */
export async function loadWallpaper(): Promise<void> {
  const v = localStorage.getItem(KEY);
  const blob = await kv.get<Blob>(CUSTOM).catch(() => undefined);
  if (blob instanceof Blob) setCustomUrl(blob);
  applyWallpaper(isWallpaper(v) ? v : 'classic');
}

/** Своё фото: уменьшаем, чтобы фон не занимал много памяти и не тормозил прокрутку. */
export async function setCustomWallpaper(file: File): Promise<void> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
  if (!blob) throw new Error('encode');
  await kv.set(CUSTOM, blob);
  setCustomUrl(blob);
  applyWallpaper('custom');
}

export async function removeCustomWallpaper(): Promise<void> {
  await kv.del(CUSTOM).catch(() => {});
  setCustomUrl(null);
  if (useWallpaper.getState().id === 'custom') applyWallpaper('classic');
}
