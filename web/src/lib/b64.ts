export type Bytes = Uint8Array<ArrayBuffer>;

export function toB64(data: ArrayBuffer | Uint8Array): string {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) {
    s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(text: string): Bytes {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const toB64Url = (data: ArrayBuffer | Uint8Array): string =>
  toB64(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function fromB64Url(text: string): Bytes {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  return fromB64(s + '='.repeat((4 - (s.length % 4)) % 4));
}
