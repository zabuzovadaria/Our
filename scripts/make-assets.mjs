// Рисует иконки приложения и набор стикеров-заготовок. Запуск: npm run assets
// Картинки стикеров можно заменить своими WebP с теми же именами: код менять не нужно.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'web', 'public');

const HEART =
  'M12 20.5s-7.5-4.6-9.4-9.3C1.3 7.9 3.2 4.5 6.6 4.5c2.1 0 3.6 1.1 5.4 3.2 1.800-2.100 3.300-3.200 5.400-3.200 3.400 0 5.300 3.400 4 6.700-1.900 4.700-9.400 9.300-9.400 9.300z';

// ——— Иконки ———

/** scale — доля стороны, которую занимает сердце; round — скругление углов фона */
const iconSvg = (scale, round) => {
  const s = 512 * scale;
  const k = s / 24;
  const o = (512 - s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff8a75"/>
      <stop offset="1" stop-color="#e2473a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${round}" fill="url(#g)"/>
  <g transform="translate(${o} ${o + 6}) scale(${k})"><path d="${HEART}" fill="#fff"/></g>
</svg>`;
};

const badgeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${HEART}" fill="#fff"/></svg>`;

async function png(svg, size, file) {
  await sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png({ compressionLevel: 9 }).toFile(file);
}

// ——— Стикеры ———

const INK = '#3a1c16';
const BODY = '#ffe6da';
const CHEEK = '#ff9f93';
const RED = '#ff5a49';

const heart = (x, y, size, rot = 0, fill = RED) =>
  `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${size / 24}) translate(-12 -12)"><path d="${HEART}" fill="${fill}" stroke="${INK}" stroke-width="${(7 * 24) / size}" stroke-linejoin="round"/></g>`;

const body = (extra = '') => `
  <ellipse cx="256" cy="452" rx="150" ry="18" fill="#000" opacity="0.10"/>
  <path d="M256 92c98 0 168 70 168 172 0 110-66 180-168 180S88 374 88 264C88 162 158 92 256 92z"
        fill="${BODY}" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>
  <ellipse cx="160" cy="306" rx="30" ry="19" fill="${CHEEK}" opacity="0.75"/>
  <ellipse cx="352" cy="306" rx="30" ry="19" fill="${CHEEK}" opacity="0.75"/>
  ${extra}`;

const line = (d, w = 11) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Рука: светлая, с тёмным контуром, чтобы читалась и на тёмной, и на светлой теме. */
const arm = (d) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="30" stroke-linecap="round"/>` +
  `<path d="${d}" fill="none" stroke="${BODY}" stroke-width="12" stroke-linecap="round"/>`;

const eyes = {
  open: `<circle cx="196" cy="252" r="17" fill="${INK}"/><circle cx="316" cy="252" r="17" fill="${INK}"/>
         <circle cx="202" cy="245" r="6" fill="#fff"/><circle cx="322" cy="245" r="6" fill="#fff"/>`,
  big: `<circle cx="196" cy="250" r="27" fill="${INK}"/><circle cx="316" cy="250" r="27" fill="${INK}"/>
        <circle cx="206" cy="239" r="10" fill="#fff"/><circle cx="326" cy="239" r="10" fill="#fff"/>
        <circle cx="187" cy="261" r="5" fill="#fff"/><circle cx="307" cy="261" r="5" fill="#fff"/>`,
  happy: line('M172 258q24-30 48 0') + line('M292 258q24-30 48 0'),
  sleepy: line('M172 250q24 24 48 0') + line('M292 250q24 24 48 0'),
  squint: line('M174 236l40 18-40 18') + line('M338 236l-40 18 40 18'),
  wink: `<circle cx="196" cy="252" r="17" fill="${INK}"/><circle cx="202" cy="245" r="6" fill="#fff"/>` + line('M292 258q24-30 48 0'),
  hearts: heart(196, 252, 62) + heart(316, 252, 62),
  sad: `<circle cx="196" cy="258" r="16" fill="${INK}"/><circle cx="316" cy="258" r="16" fill="${INK}"/>` +
    line('M166 226q26-4 46-22', 9) + line('M346 226q-26-4-46-22', 9),
  angry: `<circle cx="196" cy="262" r="15" fill="${INK}"/><circle cx="316" cy="262" r="15" fill="${INK}"/>` +
    line('M164 218l58 22', 11) + line('M348 218l-58 22', 11),
};

const mouth = {
  smile: line('M222 318q34 34 68 0'),
  grin: `<path d="M206 312h100q-6 62-50 62t-50-62z" fill="#7a2d25" stroke="${INK}" stroke-width="11" stroke-linejoin="round"/>
         <path d="M230 356q26-18 52 0-10 14-26 14t-26-14z" fill="${RED}"/>`,
  kiss: line('M246 304q26 8 0 20 26 8 0 22', 10),
  sad: line('M224 340q32-28 64 0'),
  flat: line('M228 330h56'),
  small: line('M240 326q16 12 32 0', 10),
  pout: line('M226 338q30-18 60 0'),
};

const tear = (x, y) =>
  `<path d="M${x} ${y}q-20 30 0 44 20-14 0-44z" fill="#7cc7ff" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>`;

const sparkle = (x, y, s, fill = '#ffc94d') =>
  `<path d="M${x} ${y - s}q${s * 0.18} ${s * 0.82} ${s} ${s}-${s * 0.82} ${s * 0.18}-${s} ${s}-${s * 0.18}-${s * 0.82}-${s}-${s} ${s * 0.82}-${s * 0.18} ${s}-${s}z" fill="${fill}" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>`;

const zzz = `<g fill="none" stroke="#8fb8ff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
  <path d="M372 96h44l-44 46h44"/><path d="M430 42h32l-32 34h32"/></g>`;

const STICKERS = [
  {
    id: 'hug',
    alt: 'обнимаю',
    svg: body(eyes.happy + mouth.smile) +
      heart(256, 392, 150) +
      arm('M112 330q-34 60 40 84') + arm('M400 330q34 60-40 84'),
  },
  {
    id: 'kiss',
    alt: 'целую',
    svg: body(eyes.wink + mouth.kiss) + heart(418, 128, 86, 16) + heart(462, 214, 46, -10),
  },
  {
    id: 'love',
    alt: 'люблю',
    svg: body(eyes.hearts + mouth.grin) + heart(92, 112, 70, -18) + heart(430, 96, 84, 14) + heart(452, 398, 54, 8),
  },
  {
    id: 'miss',
    alt: 'скучаю',
    svg: body(eyes.sad + mouth.sad + tear(196, 284)) + heart(424, 120, 78, 12, '#c9b3ab'),
  },
  {
    id: 'morning',
    alt: 'доброе утро',
    svg: `<g transform="translate(404 110)">
        <g stroke="#ffc94d" stroke-width="12" stroke-linecap="round">
          ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M0 -62v-26" transform="rotate(${a})"/>`).join('')}
        </g>
        <circle r="46" fill="#ffc94d" stroke="${INK}" stroke-width="11"/>
      </g>` + body(eyes.open + mouth.grin),
  },
  {
    id: 'night',
    alt: 'спокойной ночи',
    svg: `<path d="M150 40a70 70 0 1 0 58 104 56 56 0 0 1-58-104z" fill="#ffd97a" stroke="${INK}" stroke-width="11" stroke-linejoin="round"/>` +
      body(eyes.sleepy + mouth.small) + zzz,
  },
  {
    id: 'yay',
    alt: 'ура',
    svg: body(eyes.happy + mouth.grin) +
      arm('M108 250q-50-40-34-104') + arm('M404 250q50-40 34-104') +
      sparkle(84, 96, 34) + sparkle(430, 84, 40) + sparkle(256, 46, 26, '#ff9f93'),
  },
  {
    id: 'sorry',
    alt: 'прости',
    svg: body(eyes.big + mouth.pout) + line('M158 204q22-16 46-12', 9) + line('M354 204q-22-16-46-12', 9) +
      `<g transform="translate(420 372)">
        <path d="M0 0v78" stroke="#5a9a55" stroke-width="11" stroke-linecap="round"/>
        ${[0, 72, 144, 216, 288].map((a) => `<circle cx="0" cy="-26" r="19" fill="#ffb3c7" stroke="${INK}" stroke-width="7" transform="rotate(${a})"/>`).join('')}
        <circle r="13" fill="#ffc94d" stroke="${INK}" stroke-width="7"/>
      </g>`,
  },
  {
    id: 'laugh',
    alt: 'смешно',
    svg: body(eyes.squint + mouth.grin + tear(150, 262) + tear(362, 262)),
  },
  {
    id: 'angry',
    alt: 'злюсь',
    svg: body(eyes.angry + mouth.pout) +
      `<g fill="none" stroke="${RED}" stroke-width="12" stroke-linecap="round">
        <path d="M388 78q18 22 0 40M416 62q30 36 0 72"/>
        <path d="M124 78q-18 22 0 40M96 62q-30 36 0 72"/>
      </g>`,
  },
];

const stickerSvg = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${inner}</svg>`;

// ——— Запись ———

await fs.mkdir(path.join(pub, 'icons'), { recursive: true });
await fs.writeFile(path.join(pub, 'favicon.svg'), iconSvg(0.6, 116));
await png(iconSvg(0.6, 116), 192, path.join(pub, 'icons', 'icon-192.png'));
await png(iconSvg(0.6, 116), 512, path.join(pub, 'icons', 'icon-512.png'));
// У maskable-иконки фон на весь квадрат, а рисунок внутри безопасной зоны: телефон сам обрежет углы.
await png(iconSvg(0.46, 0), 512, path.join(pub, 'icons', 'icon-maskable-512.png'));
await png(iconSvg(0.56, 0), 180, path.join(pub, 'icons', 'apple-touch-icon.png'));
await png(badgeSvg, 96, path.join(pub, 'icons', 'badge-96.png'));

const pack = path.join(pub, 'stickers', 'ours');
await fs.mkdir(pack, { recursive: true });
for (const s of STICKERS) {
  const file = path.join(pack, `${s.id}.webp`);
  await sharp(Buffer.from(stickerSvg(s.svg)), { density: 144 }).resize(512, 512).webp({ quality: 88 }).toFile(file);
  const { size } = await fs.stat(file);
  if (size > 200 * 1024) throw new Error(`${s.id}.webp больше 200 КБ: ${size}`);
}
await fs.writeFile(
  path.join(pack, 'manifest.json'),
  `${JSON.stringify(
    { id: 'ours', title: 'наши', stickers: STICKERS.map((s) => ({ id: s.id, file: `${s.id}.webp`, alt: s.alt })) },
    null,
    2,
  )}\n`,
);
await fs.writeFile(path.join(pub, 'stickers', 'index.json'), `${JSON.stringify({ packs: ['ours'] }, null, 2)}\n`);

console.log(`Готово: иконки и ${STICKERS.length} стикеров в web/public`);
