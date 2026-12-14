// Готовые *-src.jpg из генерации → стикеры в sprites/*.webp (магента → прозрачность).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const srcDir = process.argv[2];
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'web', 'public', 'wallpapers', 'sprites');
const MAX = 128;

if (!srcDir) {
  console.error('import-pattern-sprites.mjs <папка со sprite-*.jpg>');
  process.exit(1);
}

function keyMagenta(data, ch) {
  for (let i = 0; i < data.length; i += ch) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if ((r > 190 && g < 100 && b > 190) || (r - 255) ** 2 + g ** 2 + (b - 255) ** 2 < 42 ** 2) data[i + 3] = 0;
  }
}

await fs.mkdir(outDir, { recursive: true });
const files = (await fs.readdir(srcDir)).filter((f) => /^sprite-.+\.jpe?g$/i.test(f));

for (const f of files) {
  const name = f.replace(/^sprite-/, '').replace(/-src\.jpe?g$/i, '').replace(/\.jpe?g$/i, '');
  const out = `${name}.webp`;
  const { data, info } = await sharp(path.join(srcDir, f)).resize(MAX, MAX, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  keyMagenta(data, info.channels);
  await sharp(data, { raw: info }).trim().webp({ quality: 94, alphaQuality: 100 }).toFile(path.join(outDir, out));
  console.log(out);
}
console.log(`→ ${outDir}`);