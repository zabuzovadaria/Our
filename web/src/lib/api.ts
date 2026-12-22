export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
  /** Сеть недоступна: запрос можно повторить позже. */
  get offline(): boolean {
    return this.status === 0;
  }
}

async function send(method: string, path: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { method, credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(0, 'network', 'Нет сети');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new ApiError(res.status, data?.error ?? 'server', data?.message ?? 'Что-то пошло не так');
  }
  return res;
}

export async function api<T = unknown>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const h: Record<string, string> = { 'X-Our': '1', ...headers };
  const init: RequestInit = { headers: h };
  if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return (await send(method, path, init)).json() as Promise<T>;
}

export type Progress = (frac: number) => void;

/** Через XHR: у fetch нет хода загрузки, а для фото и файлов его хочется показать. */
export function uploadBinary(
  path: string,
  data: Uint8Array<ArrayBuffer>,
  iv: string,
  onProgress?: Progress,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Our', '1');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Iv', iv);
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let data: { error?: string; message?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // ответ не JSON
      }
      reject(new ApiError(xhr.status, data?.error ?? 'server', data?.message ?? 'Что-то пошло не так'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'Нет сети'));
    xhr.send(data);
  });
}

export async function downloadBinary(path: string, onProgress?: Progress): Promise<{ data: ArrayBuffer; iv: string }> {
  const res = await send('GET', path, {});
  const iv = res.headers.get('X-Iv') ?? '';
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!onProgress || !total || !res.body) return { data: await res.arrayBuffer(), iv };
  const out = new Uint8Array(total);
  const reader = res.body.getReader();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.set(value, got);
      got += value.length;
      onProgress(got / total);
    }
  } catch {
    throw new ApiError(0, 'network', 'Нет сети');
  }
  return { data: out.buffer.slice(0, got), iv };
}
