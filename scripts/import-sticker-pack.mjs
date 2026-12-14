// sticker *-src.jpg → WebP 512×512 с прозрачным фоном для web/public/stickers/<pack>/
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packId = process.argv[2];
const srcDir = process.argv[3];
const manifestPath = process.argv[4];

if (!packId || !srcDir || !manifestPath) {
  console.error('import-sticker-pack.mjs <packId> <srcDir> <manifest.json>');
  process.exit(1);
}

const outDir = path.join(root, 'web', 'public', 'stickers', packId);
const SIZE = 512;
const PAD = 24;

function keyBg(data, width, height, channels) {
  const sample = (x, y) => {
    const i = (y * width + x) * channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const bg = sample(2, 2);
  const thr = 34;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const dr = data[i] - bg[0];
      const dg = data[i + 1] - bg[1];
      const db = data[i + 2] - bg[2];
      if (dr * dr + dg * dg + db * db < thr * thr) data[i + 3] = 0;
    }
  }
}

async function one(input, output) {
  const { data, info } = await sharp(input)
    .ensureAlpha()
    .resize(SIZE - PAD * 2, SIZE - PAD * 2, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  keyBg(data, info.width, info.height, info.channels);
  await sharp(data, { raw: info })
    .trim()
    .extend({
      top: PAD,
      bottom: PAD,
      left: PAD,
      right: PAD,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 88, effort: 4, alphaQuality: 100 })
    .toFile(output);
  const kb = Math.round((await fs.stat(output)).size / 1024);
  return kb;
}

const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
await fs.mkdir(outDir, { recursive: true });

for (const s of manifest.stickers) {
  const src = path.join(srcDir, s.file.replace(/\.webp$/, '-src.jpg'));
  const out = path.join(outDir, s.file);
  const kb = await one(src, out);
  console.log(`${s.file}\t${kb} KiB`);
}

const { id, title, stickers } = manifest;
await fs.writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify({ id, title, stickers }, null, 2)}\n`);

const indexPath = path.join(root, 'web', 'public', 'stickers', 'index.json');
let packs = [packId];
try {
  const prev = JSON.parse(await fs.readFile(indexPath, 'utf8'));
  if (Array.isArray(prev.packs)) packs = [...new Set([packId, ...prev.packs.filter((p) => p !== packId)])];
} catch {
  /* новый */
}

await fs.writeFile(indexPath, `${JSON.stringify({ packs }, null, 2)}\n`);
console.log(`Готово: ${manifest.stickers.length} → ${outDir}`);