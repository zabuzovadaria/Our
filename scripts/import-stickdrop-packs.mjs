// Импорт папок stickdrop.ru_*: безопасные id, manifest.json, index.json.
import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { inflate } = require('../web/node_modules/pako/dist/pako.cjs');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'web', 'public', 'stickers');
const EXT = new Set(['webp', 'webm', 'tgs']);
const SKIP = /^ad_/i;

const safeId = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48) || 'sticker';

const packId = (name) => {
  const m = name.match(/(?:stickdrop\.ru_|sd_)(\d+)/i);
  return m ? `sd_${m[1]}` : safeId(name);
};

const isGzip = (b) => b[0] === 0x1f && b[1] === 0x8b;
const isWebm = (b) => b.length >= 4 && b[0] === 0x1a && b[1] === 0x45;

const lottieFrom = (buf) => {
  if (isGzip(buf)) return JSON.parse(gunzipSync(buf).toString());
  return JSON.parse(new TextDecoder().decode(inflate(buf)));
};

const emptyLottie = (j) => {
  const layers = Array.isArray(j.layers) ? j.layers : [];
  if (!layers.length) return true;
  return layers.every((l) => {
    if (l.hd) return true;
    if (l.ty === 2 && l.refId) return false;
    return !(Array.isArray(l.shapes) && l.shapes.length);
  });
};

/** Правильное расширение и отсечение пустых Lottie (часто ошибочно .webm со stickdrop). */
async function normalizeFile(folder, name) {
  const from = path.join(folder, name);
  const buf = await fs.readFile(from);
  let kind = 'keep';
  if (isWebm(buf)) kind = 'webm';
  else if (buf.toString('ascii', 0, 4) === 'RIFF') kind = 'webp';
  else if (name.endsWith('.tgs') || isGzip(buf) || buf[0] === 0x7b) kind = 'tgs';

  if (kind === 'keep') {
    await fs.unlink(from);
    return null;
  }
  if (kind === 'tgs') {
    try {
      if (emptyLottie(lottieFrom(buf))) {
        await fs.unlink(from);
        return null;
      }
    } catch {
      await fs.unlink(from);
      return null;
    }
    const base = name.replace(/\.[^.]+$/u, '');
    const toName = `${base}.tgs`;
    if (toName !== name) {
      const to = path.join(folder, toName);
      await fs.rename(from, to).catch(async () => {
        await fs.unlink(from);
      });
      return toName;
    }
    return name;
  }
  if (kind === 'webp' && !name.endsWith('.webp')) {
    const base = name.replace(/\.[^.]+$/u, '');
    const toName = `${base}.webp`;
    const to = path.join(folder, toName);
    await fs.rename(from, to);
    return toName;
  }
  return name;
}

const entries = await fs.readdir(dir, { withFileTypes: true });
const packs = ['ours'];

for (const e of entries) {
  if (!e.isDirectory() || e.name === 'ours') continue;
  let folder = path.join(dir, e.name);
  const id = packId(e.name);
  const target = path.join(dir, id);
  if (e.name !== id) {
    try {
      await fs.rename(folder, target);
    } catch (err) {
      if (err && err.code === 'EEXIST') await fs.cp(folder, target, { recursive: true });
      else throw err;
    }
    folder = target;
  }

  const raw = (await fs.readdir(folder)).filter((f) => {
    const ext = f.split('.').pop()?.toLowerCase();
    return ext && EXT.has(ext) && !SKIP.test(f);
  });
  const files = [];
  for (const f of raw) {
    const n = await normalizeFile(folder, f);
    if (n) files.push(n);
  }
  files.sort((a, b) => a.localeCompare(b));

  const seen = new Map();
  const stickers = [];
  for (const file of files) {
    let sid = safeId(file.replace(/\.[^.]+$/u, ''));
    const n = (seen.get(sid) ?? 0) + 1;
    seen.set(sid, n);
    if (n > 1) sid = `${sid}_${n}`;
    stickers.push({ id: sid, file, alt: 'стикер' });
  }

  const manifest = {
    id,
    title: `Стикеры ${id.replace('sd_', '')}`,
    stickers,
  };
  await fs.writeFile(path.join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  if (!packs.includes(id)) packs.push(id);
  console.log(`${id}: ${stickers.length} шт.`);
}

packs.sort((a, b) => {
  if (a === 'ours') return -1;
  if (b === 'ours') return 1;
  return a.localeCompare(b, undefined, { numeric: true });
});
await fs.writeFile(path.join(dir, 'index.json'), `${JSON.stringify({ packs }, null, 2)}\n`);
console.log(`index.json: ${packs.length} наборов`);