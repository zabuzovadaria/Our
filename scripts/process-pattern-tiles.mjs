// Плитка для фона чата: ресайз + лёгкое «вырезание» фона под прозрачность (как pattern PNG в Telegram).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = process.argv[2];
const outDir = path.join(root, 'web', 'public', 'wallpapers');
const TILE = 360;

if (!srcDir) {
  console.error('Укажите папку с *-src.jpg');
  process.exit(1);
}

/** Сэмпл фона из угла, похожие пиксели делаем прозрачными — узор ложится на CSS-градиент. */
async function cutPatternBg(input, output) {
  const { data, info } = await sharp(input).ensureAlpha().resize(TILE, TILE, { fit: 'cover' }).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const sample = (x, y) => {
    const i = (y * width + x) * channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const bg = sample(2, 2);
  const thr = 38;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const dr = data[i] - bg[0];
      const dg = data[i + 1] - bg[1];
      const db = data[i + 2] - bg[2];
      if (dr * dr + dg * dg + db * db < thr * thr) data[i + 3] = 0;
      else data[i + 3] = Math.min(255, Math.round(data[i + 3] * 0.92));
    }
  }
  await sharp(data, { raw: { width, height, channels } }).webp({ quality: 90, effort: 4, alphaQuality: 100 }).toFile(output);
  const kb = Math.round((await fs.stat(output)).size / 1024);
  return kb;
}

const files = (await fs.readdir(srcDir)).filter((f) => /^pattern-.+-src\.jpe?g$/i.test(f)).sort();
await fs.mkdir(outDir, { recursive: true });

for (const f of files) {
  const out = f.replace(/-src\.jpe?g$/i, '.webp');
  const kb = await cutPatternBg(path.join(srcDir, f), path.join(outDir, out));
  console.log(`${out}\t${kb} KiB`);
}

console.log(`Готово: ${files.length} плиток → ${outDir}`);