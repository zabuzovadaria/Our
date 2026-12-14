// Просмотр фото и видео на весь экран.
import { create } from 'zustand';

export interface ViewItem {
  id: string;
  kind: 'photo' | 'video';
  media: string;
  mime: string;
  w: number;
  h: number;
  thumb: string | null;
  name: string;
  from: string;
  at: number;
}

interface ViewerState {
  items: ViewItem[];
  index: number;
}

export const useViewer = create<ViewerState>(() => ({ items: [], index: 0 }));

export const openViewer = (items: ViewItem[], index: number): void => useViewer.setState({ items, index });
export const closeViewer = (): void => useViewer.setState({ items: [], index: 0 });
export const stepViewer = (d: number): void => {
  const s = useViewer.getState();
  const index = Math.min(s.items.length - 1, Math.max(0, s.index + d));
  if (index !== s.index) useViewer.setState({ index });
};
