// Сквозная проверка сервера: два «телефона» проходят путь из ТЗ с тем же шифрованием, что и приложение.
// Запуск: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import type { ServerEvent, WireMessage } from '../shared/types.ts';
import * as c from '../web/src/lib/crypto.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'our-e2e-'));
process.env.DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'error';
// DATABASE_URL из окружения сохраняется: так тот же тест проверяет и настоящий PostgreSQL.

const { buildApp } = await import('../server/src/app.ts');
const { ctx } = await import('../server/src/ctx.ts');
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const port = (app.server.address() as { port: number }).port;
const host = `127.0.0.1:${port}`;
const base = `http://${host}`;

let passed = 0;
async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}`);
    throw e;
  }
}

class Phone {
  cookie = '';
  ws: WebSocket | null = null;
  events: ServerEvent[] = [];
  private waiters: { test: (e: ServerEvent) => boolean; resolve: (e: ServerEvent) => void }[] = [];
  private rid = 0;

  async http(
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: any; res: Response }> {
    const h: Record<string, string> = { 'x-our': '1', origin: base, ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload: BodyInit | undefined;
    if (body instanceof Uint8Array) {
      h['content-type'] = 'application/octet-stream';
      payload = body as BodyInit;
    } else if (body !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers: h, body: payload });
    const set = res.headers.getSetCookie();
    for (const line of set) {
      const pair = line.split(';')[0]!;
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, json: type.includes('json') ? await res.json() : null, res };
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${host}/ws`, { headers: { cookie: this.cookie, origin: base } });
      this.ws = ws;
      ws.on('message', (raw) => {
        const ev = JSON.parse(raw.toString()) as ServerEvent;
        this.events.push(ev);
        this.waiters = this.waiters.filter((w) => {
          if (!w.test(ev)) return true;
          w.resolve(ev);
          return false;
        });
      });
      ws.on('error', reject);
      this.wait('hello').then(() => resolve(), reject);
    });
  }

  wait<T extends ServerEvent['t']>(
    t: T,
    extra: (e: Extract<ServerEvent, { t: T }>) => boolean = () => true,
  ): Promise<Extract<ServerEvent, { t: T }>> {
    type E = Extract<ServerEvent, { t: T }>;
    const test = (e: ServerEvent) => e.t === t && extra(e as E);
    const idx = this.events.findIndex(test);
    if (idx >= 0) return Promise.resolve(this.events.splice(idx, 1)[0] as E);
    return new Promise<E>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`нет события ${t}`)), 4000);
      this.waiters.push({
        test,
        resolve: (e) => {
          clearTimeout(timer);
          this.events.splice(this.events.indexOf(e), 1);
          resolve(e as E);
        },
      });
    });
  }

  async req(msg: Record<string, unknown>): Promise<any> {
    const rid = ++this.rid;
    this.ws!.send(JSON.stringify({ ...msg, rid }));
    const ack = await this.wait('ack', (e) => e.rid === rid);
    if (!ack.ok) throw Object.assign(new Error(ack.message), { code: ack.code });
    return ack.data;
  }
}

const uuid = () => crypto.randomUUID();

async function encMessage(key: CryptoKey, pairId: string, senderId: string, kind: string, payload: unknown) {
  const id = uuid();
  const clientTs = Date.now();
  const { iv, body } = await c.sealJson(key, payload, c.msgAad(pairId, senderId, id, kind, clientTs));
  return { id, kind, body, iv, clientTs };
}

const decMessage = <T>(key: CryptoKey, pairId: string, m: WireMessage): Promise<T> =>
  c.openJson<T>(key, m.iv!, m.body, c.msgAad(pairId, m.senderId!, m.id, m.kind, m.clientTs));

try {
  const raw = c.newPairKeyBytes();
  const key = await c.importPairKey(raw);
  const authSecret = await c.authSecretOf(raw);
  const pairCode = await c.pairCodeOf(raw);
  const A = new Phone();
  const B = new Phone();
  let inviteCode = '';
  let pairId = '';
  let aId = '';
  let bId = '';

  await step('ключ восстановления и ссылка возвращают тот же ключ', async () => {
    assert.deepEqual(c.parseRecoveryKey(c.formatRecoveryKey(raw)), raw);
    assert.deepEqual(c.parseRecoveryKey(c.formatRecoveryKey(raw).toLowerCase().replace(/ /g, '-')), raw);
    assert.equal(c.parseRecoveryKey('ABCD'), null);
    assert.deepEqual(c.keyFromInvite(c.inviteLink('https://our.example', raw)), raw);
    assert.match(pairCode, /^\d{12}$/);
  });

  await step('запрос без своего заголовка или с чужого сайта отклоняется', async () => {
    const body = { name: 'А', authSecret, pairCode, publicKey: (await c.newDeviceKey()).publicKey };
    assert.equal((await A.http('POST', '/api/pair/create', body, { 'x-our': '0' })).status, 403);
    assert.equal((await A.http('POST', '/api/pair/create', body, { origin: 'https://evil.example' })).status, 403);
  });

  await step('создание пары', async () => {
    const r = await A.http('POST', '/api/pair/create', {
      name: 'Даша',
      authSecret,
      pairCode,
      publicKey: (await c.newDeviceKey()).publicKey,
    });
    assert.equal(r.status, 200);
    inviteCode = r.json.invite.code;
    assert.match(inviteCode, /^[A-HJ-NP-Z2-9]{6}$/);
    const me = await A.http('GET', '/api/me');
    assert.equal(me.json.partner, null);
    pairId = me.json.pair.id;
    aId = me.json.me.id;
  });

  await step('вход второго: без ключа из ссылки и с неверным кодом не пускает', async () => {
    const pub = (await c.newDeviceKey()).publicKey;
    const otherKey = await c.authSecretOf(c.newPairKeyBytes());
    const noLink = await B.http('POST', '/api/pair/join', { name: 'Миша', authSecret: otherKey, code: inviteCode, publicKey: pub });
    assert.equal(noLink.status, 404);
    const wrong = await B.http('POST', '/api/pair/join', { name: 'Миша', authSecret, code: 'ZZZZZZ', publicKey: pub });
    assert.equal(wrong.status, 403);
  });

  await A.connect();

  await step('вход второго по ссылке и коду, код после входа гаснет', async () => {
    const pub = (await c.newDeviceKey()).publicKey;
    const ok = await B.http('POST', '/api/pair/join', { name: 'Миша', authSecret, code: inviteCode.toLowerCase(), publicKey: pub });
    assert.equal(ok.status, 200);
    const joined = await A.wait('pair:joined');
    assert.equal(joined.partner.name, 'Миша');
    bId = joined.partner.id;
    const again = await new Phone().http('POST', '/api/pair/join', { name: 'Третий', authSecret, code: inviteCode, publicKey: pub });
    assert.equal(again.status, 409);
    await A.wait('message:new', (e) => e.message.kind === 'system');
  });

  await B.connect();
  await A.wait('presence', (e) => e.online);

  const phrase = 'секретная фраза про котика 12345';

  await step('сообщение доходит и расшифровывается, в базе его текста нет', async () => {
    const out = await encMessage(key, pairId, aId, 'text', { t: phrase });
    const ack = await A.req({ t: 'message:send', message: out });
    assert.equal(ack.message.id, out.id);
    const got = await B.wait('message:new', (e) => e.message.id === out.id);
    assert.deepEqual(await decMessage(key, pairId, got.message), { t: phrase });

    const rows = await ctx.db.query<{ body: string }>('select body from messages where id = $1', [out.id]);
    assert.ok(!rows[0]!.body.includes(phrase));
    assert.ok(!rows[0]!.body.includes(Buffer.from(phrase).toString('base64').slice(0, 16)));

    // повтор той же отправки после обрыва сети не создаёт второе сообщение
    const dup = await A.req({ t: 'message:send', message: out });
    assert.equal(dup.message.seq, ack.message.seq);
  });

  await step('открытый текст и подменённое сообщение не проходят', async () => {
    await assert.rejects(
      A.req({ t: 'message:send', message: { id: uuid(), kind: 'text', body: phrase, iv: 'AAAAAAAAAAAAAAAA', clientTs: Date.now() } }),
      /не принято/,
    );
    const out = await encMessage(key, pairId, aId, 'text', { t: 'привет' });
    const tampered = { ...out, kind: 'sticker' };
    await A.req({ t: 'message:send', message: tampered });
    const got = await B.wait('message:new', (e) => e.message.id === out.id);
    await assert.rejects(decMessage(key, pairId, got.message));
  });

  await step('доставлено и прочитано', async () => {
    const out = await encMessage(key, pairId, aId, 'text', { t: 'ты тут?' });
    const { message } = await A.req({ t: 'message:send', message: out });
    await B.wait('message:new', (e) => e.message.id === out.id);
    await B.req({ t: 'message:ack', upToSeq: message.seq, read: false });
    const delivered = await A.wait('message:status', (e) => e.items.some((i) => i.id === out.id));
    const d = delivered.items.find((i) => i.id === out.id)!;
    assert.ok(d.deliveredAt && !d.readAt);
    await B.req({ t: 'message:ack', upToSeq: message.seq, read: true });
    const read = await A.wait('message:status', (e) => e.items.some((i) => i.id === out.id && !!i.readAt));
    assert.ok(read);
  });

  await step('отправка обычным запросом и история страницами', async () => {
    const out = await encMessage(key, pairId, bId, 'sticker', { pack: 'ours', id: 'hug' });
    const r = await B.http('POST', '/api/messages', out);
    assert.equal(r.status, 200);
    await A.wait('message:new', (e) => e.message.id === out.id);
    const page = await A.http('GET', '/api/messages?limit=2');
    assert.equal(page.json.messages.length, 2);
    assert.equal(page.json.hasMore, true);
    const older = await A.http('GET', `/api/messages?before=${page.json.messages[0].seq}&limit=50`);
    assert.ok(older.json.messages.length >= 2);
    assert.equal(older.json.hasMore, false);
    const newer = await A.http('GET', `/api/messages?after=${older.json.messages[0].seq}`);
    assert.ok(newer.json.messages.length >= 3);
  });

  let mediaId = '';
  await step('голосовое: файл уходит шифром, открытый MP4 сервер не берёт', async () => {
    mediaId = uuid();
    const mp4 = new Uint8Array(4000);
    mp4.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const plain = await A.http('POST', `/api/media/${uuid()}`, mp4, { 'x-iv': 'AAAAAAAAAAAAAAAA' });
    assert.equal(plain.status, 400);
    assert.equal(plain.json.error, 'plain_media');

    const { iv, ct } = await c.seal(key, mp4, c.mediaAad(pairId, mediaId));
    const up = await A.http('POST', `/api/media/${mediaId}`, ct, { 'x-iv': Buffer.from(iv).toString('base64') });
    assert.equal(up.status, 200);

    const onDisk = fs.readFileSync(path.join(dataDir, 'media', mediaId));
    assert.notEqual(onDisk.subarray(4, 8).toString('latin1'), 'ftyp');

    const down = await B.http('GET', `/api/media/${mediaId}`);
    assert.equal(down.status, 200);
    const gotIv = new Uint8Array(Buffer.from(down.res.headers.get('x-iv')!, 'base64'));
    const data = new Uint8Array(await down.res.arrayBuffer());
    assert.deepEqual(await c.open(key, gotIv, data, c.mediaAad(pairId, mediaId)), mp4);

    const out = await encMessage(key, pairId, aId, 'voice', { media: mediaId, dur: 3.2, wave: [1, 2, 3] });
    const { message } = await A.req({ t: 'message:send', message: out });
    await B.wait('message:new', (e) => e.message.id === out.id);
    await B.req({ t: 'message:listened', id: message.id });
    const st = await A.wait('message:status', (e) => e.items.some((i) => i.id === out.id && !!i.listenedAt));
    assert.ok(st);
  });

  // Чужая пара
  const C = new Phone();
  const rawC = c.newPairKeyBytes();
  await C.http('POST', '/api/pair/create', {
    name: 'Чужой',
    authSecret: await c.authSecretOf(rawC),
    pairCode: await c.pairCodeOf(rawC),
    publicKey: (await c.newDeviceKey()).publicKey,
  });

  await step('чужая пара не получает файл и историю', async () => {
    assert.equal((await C.http('GET', `/api/media/${mediaId}`)).status, 404);
    assert.equal((await C.http('GET', '/api/messages')).json.messages.length, 0);
    assert.equal((await new Phone().http('GET', '/api/messages')).status, 401);
  });

  await step('сокет с чужого сайта и без сессии не открывается', async () => {
    const tryWs = (headers: Record<string, string>) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(`ws://${host}/ws`, { headers });
        ws.on('open', () => resolve('open'));
        ws.on('error', () => resolve('rejected'));
        ws.on('unexpected-response', () => resolve('rejected'));
      });
    assert.equal(await tryWs({ cookie: A.cookie, origin: 'https://evil.example' }), 'rejected');
    assert.equal(await tryWs({ origin: base }), 'rejected');
  });

  await step('сердечко и пульс', async () => {
    const out = await encMessage(key, pairId, aId, 'heart', { n: 1 });
    await A.req({ t: 'message:send', message: out });
    const got = await B.wait('message:new', (e) => e.message.kind === 'heart');
    assert.deepEqual(await decMessage(key, pairId, got.message), { n: 1 });
    await A.req({ t: 'heart:pulse', on: true });
    assert.equal((await B.wait('heart:pulse')).on, true);
    await A.req({ t: 'typing', on: true });
    assert.equal((await B.wait('typing')).on, true);
  });

  await step('звонок: входящий, занято, закрытый сигнал, завершение', async () => {
    const callId = uuid();
    await A.req({ t: 'call:invite', callId, video: true });
    const inc = await B.wait('call:incoming');
    assert.equal(inc.call.callId, callId);
    assert.equal(inc.call.video, true);
    await assert.rejects(B.req({ t: 'call:invite', callId: uuid(), video: false }), /уже идёт/);

    await B.req({ t: 'call:accept', callId });
    await A.wait('call:accepted');

    const aad = c.callAad(pairId, callId);
    const offer = { t: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n' };
    const blob = await c.sealBlob(key, offer, aad);
    assert.ok(!blob.includes('fingerprint'));
    await A.req({ t: 'call:signal', callId, blob });
    const sig = await B.wait('call:signal');
    assert.deepEqual(await c.openBlob(key, sig.blob, aad), offer);
    // блок, подменённый по дороге, не расшифровывается
    const forged = sig.blob.slice(0, -4) + (sig.blob.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await assert.rejects(c.openBlob(key, forged, aad));

    await B.req({ t: 'call:hangup', callId });
    assert.equal((await A.wait('call:ended')).reason, 'hangup');
    await B.wait('call:ended');
    const sys = await A.wait('message:new', (e) => e.message.kind === 'system' && e.message.body.includes('call_ended'));
    assert.equal(JSON.parse(sys.message.body).video, true);
  });

  await step('звонок без ответа: сброс оставляет пропущенный', async () => {
    const callId = uuid();
    await B.req({ t: 'call:invite', callId, video: false });
    await A.wait('call:incoming');
    await B.req({ t: 'call:hangup', callId });
    assert.equal((await A.wait('call:ended')).reason, 'cancelled');
    const sys = await A.wait('message:new', (e) => e.message.kind === 'system' && e.message.body.includes('call_missed'));
    assert.equal(JSON.parse(sys.message.body).from, bId);
  });

  await step('кино: увеличенная часть для веб-клиента', async () => {
    const id = crypto.randomUUID();
    const size = 8 * 1024 * 1024;
    const start = await A.http('POST', '/api/cinema/films', {
      id, name: 'large.webm', size, chunkSize: size, mime: 'video/webm',
    });
    assert.equal(start.json.chunkSize, size);
    const path = `/api/cinema/films/${id}`;
    const uploaded = await A.http('PATCH', path, Buffer.alloc(size), {
      'content-range': `bytes 0-${size - 1}/${size}`,
    });
    assert.equal(uploaded.json.ready, true);
    assert.equal((await A.http('DELETE', path)).status, 200);
  });

  await step('кино: загрузка частями, подтверждение смещения и перемотка у партнёра', async () => {
    const id = crypto.randomUUID();
    const path = `/api/cinema/films/${id}`;
    const bytes = Buffer.alloc(4 * 1024 * 1024 + 257, 31);
    bytes.write('film-end', bytes.length - 8);
    const start = await A.http('POST', '/api/cinema/films', {
      id, name: 'test.mp4', size: bytes.length, mime: 'video/mp4',
    });
    assert.equal(start.status, 200);
    const cut = Number(start.json.chunkSize);
    const part = (from: number, end: number) => A.http('PATCH', path, bytes.subarray(from, end), {
      'content-range': `bytes ${from}-${end - 1}/${bytes.length}`,
    });
    assert.equal((await part(0, cut)).status, 200);
    const meta = await A.http('GET', path + '/meta');
    assert.equal(meta.json.received, cut);
    assert.equal(meta.json.ready, false);
    assert.equal((await part(0, cut)).status, 409);
    assert.equal((await part(meta.json.received, bytes.length)).json.ready, true);
    const retry = await part(cut, bytes.length);
    assert.equal(retry.json.received, bytes.length);
    assert.equal(retry.json.ready, true);
    const list = await B.http('GET', '/api/cinema/films');
    assert.ok(list.json.films.some((f: { id: string }) => f.id === id));
    const play = await B.http('GET', path + '/play');
    assert.equal(play.status, 200);
    const tail = await B.http('GET', play.json.src, undefined, { range: 'bytes=-8' });
    assert.equal(tail.status, 206);
    assert.equal(tail.res.headers.get('content-type'), 'video/mp4');
    assert.equal(await tail.res.text(), 'film-end');
    const seek = await B.http('GET', path + '/stream', undefined, { range: `bytes=${cut - 1}-${cut + 3}` });
    assert.equal(seek.status, 206);
    assert.deepEqual(Buffer.from(await seek.res.arrayBuffer()), bytes.subarray(cut - 1, cut + 4));
    const past = await B.http('GET', path + '/stream', undefined, { range: `bytes=${bytes.length}-` });
    assert.equal(past.status, 416);
    assert.equal((await A.http('DELETE', path)).status, 200);
  });

  await step('кино: ссылка закрыта от сервера, состояние передаётся, комната закрывается', async () => {
    const aad = c.cinemaAad(pairId);
    const room = { url: 'https://vk.com/video-123_456', source: 'vk', host: aId, status: 'waiting', t: 0, at: Date.now() };
    const blob = await c.sealBlob(key, room, aad);
    assert.ok(!blob.includes('vk.com'));
    await A.req({ t: 'cinema:set_link', blob });
    const inv = await B.wait('cinema:invite');
    assert.deepEqual(await c.openBlob(key, inv.room.blob, aad), room);
    assert.deepEqual(inv.room.members, [aId]);

    await B.req({ t: 'cinema:accept' });
    await A.wait('cinema:accepted');
    await A.wait('message:new', (e) => e.message.kind === 'system' && e.message.body.includes('cinema_started'));

    const next = await c.sealBlob(key, { ...room, status: 'playing', t: 12 }, aad);
    await A.req({ t: 'cinema:state', blob: next });
    const st = await B.wait('cinema:state');
    assert.equal((await c.openBlob<{ t: number }>(key, st.blob, aad)).t, 12);

    await A.req({ t: 'cinema:countdown', blob: await c.sealBlob(key, { startAt: Date.now() + 3500 }, aad) });
    await B.wait('cinema:countdown');

    await A.req({ t: 'cinema:leave', close: true });
    await B.wait('cinema:closed');
  });

  const D = new Phone();
  await step('новый телефон получает ключ закрытым конвертом после «Это я»', async () => {
    const dev = await c.newDeviceKey();
    const reqRes = await D.http('POST', '/api/link/request', { pairCode, publicKey: dev.publicKey });
    assert.equal(reqRes.status, 200);
    const { id, token } = reqRes.json;
    const hdr = { 'x-link-token': token };

    const seen = await A.wait('link:request');
    assert.equal(seen.request.publicKey, dev.publicKey);
    assert.equal(await c.checkDigits(seen.request.publicKey), await c.checkDigits(dev.publicKey));
    assert.equal((await D.http('GET', `/api/link/${id}`, undefined, hdr)).json.status, 'pending');
    assert.equal((await D.http('GET', `/api/link/${id}`, undefined, { 'x-link-token': 'x' })).status, 404);

    // до подтверждения войти нельзя, даже зная запрос
    const early = await D.http('POST', `/api/link/${id}/complete`, { authSecret }, hdr);
    assert.equal(early.status, 403);

    const env = await c.wrapPairKey(await c.exportPairKey(key), seen.request.publicKey, id, aId);
    assert.equal((await A.http('POST', `/api/link/${id}/approve`, { userId: aId, ...env })).status, 200);

    const st = (await D.http('GET', `/api/link/${id}`, undefined, hdr)).json;
    assert.equal(st.status, 'approved');
    const got = await c.unwrapPairKey(dev.privateKey, st, id, st.userId);
    assert.deepEqual(got, raw);
    // сервер не может подставить другого человека: конверт привязан к userId
    await assert.rejects(c.unwrapPairKey(dev.privateKey, st, id, bId));

    const bad = await D.http('POST', `/api/link/${id}/complete`, { authSecret: await c.authSecretOf(rawC) }, hdr);
    assert.equal(bad.status, 403);
    const done = await D.http('POST', `/api/link/${id}/complete`, { authSecret: await c.authSecretOf(got) }, hdr);
    assert.equal(done.status, 200);
    assert.equal((await D.http('GET', '/api/me')).json.me.id, aId);
  });

  await step('вход по ключу восстановления', async () => {
    const E = new Phone();
    const recovered = c.parseRecoveryKey(c.formatRecoveryKey(raw))!;
    const secret = await c.authSecretOf(recovered);
    const pub = (await c.newDeviceKey()).publicKey;
    const who = await E.http('POST', '/api/auth/recover', { authSecret: secret, publicKey: pub });
    assert.deepEqual(who.json.users.map((u: { name: string }) => u.name), ['Даша', 'Миша']);
    const ok = await E.http('POST', '/api/auth/recover', { authSecret: secret, publicKey: pub, userId: bId });
    assert.equal(ok.status, 200);
    assert.equal((await E.http('GET', '/api/me')).json.me.name, 'Миша');
    const wrong = await new Phone().http('POST', '/api/auth/recover', { authSecret: await c.authSecretOf(c.newPairKeyBytes()), publicKey: pub });
    assert.equal(wrong.status, 404);
  });

  await step('профиль, настройки, список телефонов, выход на остальных', async () => {
    const p = await A.http('PATCH', '/api/profile', { name: 'Дарья' });
    assert.equal(p.json.user.name, 'Дарья');
    assert.equal((await B.wait('profile')).user.name, 'Дарья');
    const s = await A.http('PATCH', '/api/settings', { vibration: false, theme: 'light', cinemaVolume: 55 });
    assert.equal(s.json.settings.vibration, false);
    assert.equal(s.json.settings.theme, 'light');
    assert.equal(s.json.settings.cinemaVolume, 55);
    assert.equal((await A.http('PATCH', '/api/settings', { theme: 'pink' })).status, 400);

    await D.connect();
    const list = await A.http('GET', '/api/devices');
    assert.equal(list.json.devices.length, 2);
    const closed = new Promise<number>((resolve) => D.ws!.on('close', (code) => resolve(code)));
    assert.equal((await A.http('POST', '/api/auth/logout-others')).json.removed, 1);
    assert.equal(await closed, 4001);
    assert.equal((await D.http('GET', '/api/me')).status, 401);
  });

  await step('подписка на уведомления принимается только от службы доставки', async () => {
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
    const evil = await A.http('POST', '/api/push/subscribe', { endpoint: 'https://evil.example/hook', ...keys });
    assert.equal(evil.status, 400);
    const ok = await A.http('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', ...keys, platform: 'android' });
    assert.equal(ok.status, 200);
  });

  await step('реквизиты TURN выдаются только своей паре', async () => {
    assert.equal((await new Phone().http('GET', '/api/turn')).status, 401);
    const t = await A.http('GET', '/api/turn');
    assert.equal(t.json.ttl, 300);
    assert.ok(Array.isArray(t.json.iceServers));
  });

  await step('удаление переписки стирает шифр и файлы', async () => {
    assert.equal((await A.http('POST', '/api/messages/clear')).status, 200);
    await B.wait('history:cleared');
    assert.equal((await B.http('GET', '/api/messages')).json.messages.length, 0);
    assert.equal(fs.existsSync(path.join(dataDir, 'media', mediaId)), false);
  });

  await step('разрыв пары стирает всё и разлогинивает обоих', async () => {
    const closedB = new Promise<void>((resolve) => B.ws!.on('close', () => resolve()));
    assert.equal((await A.http('POST', '/api/pair/dissolve')).status, 200);
    await B.wait('pair:dissolved');
    await closedB;
    assert.equal((await A.http('GET', '/api/me')).status, 401);
    assert.equal((await B.http('GET', '/api/me')).status, 401);
    for (const table of ['users', 'devices', 'messages', 'media', 'push_subscriptions', 'pending_wraps']) {
      const rows = await ctx.db.query<{ n: number }>(
        table === 'users' || table === 'messages' || table === 'media' || table === 'pending_wraps'
          ? `select count(*)::int as n from ${table} where pair_id = $1`
          : `select count(*)::int as n from ${table} where user_id in ($1, $2)`,
        table === 'devices' || table === 'push_subscriptions' ? [aId, bId] : [pairId],
      );
      assert.equal(rows[0]!.n, 0, table);
    }
    // чужая пара не задета
    assert.equal((await C.http('GET', '/api/me')).status, 200);
  });

  console.log(`\nГотово: ${passed} проверок, база: ${ctx.db.kind}`);
} finally {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
process.exit(0);
