// Минимальные контурные стикеры для pattern-обоев (не мультяшные, как в Telegram).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'public', 'wallpapers', 'sprites');

const S = 80;
const wrap = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" fill="none" stroke="#c9a8b8" stroke-opacity="0.72" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
  ${body}
</svg>
`;

/** @type {Record<string, string>} */
const ICONS = {
  'cat.svg': wrap(`
    <circle cx="40" cy="42" r="14"/>
    <path d="M28 34 L26 22 L34 31"/>
    <path d="M52 34 L54 22 L46 31"/>
    <circle cx="35" cy="41" r="1.4" fill="#c9a8b8" stroke="none"/>
    <circle cx="45" cy="41" r="1.4" fill="#c9a8b8" stroke="none"/>
    <path d="M37 47 Q40 49 43 47"/>
  `),
  'paw.svg': wrap(`
    <ellipse cx="40" cy="50" rx="11" ry="9"/>
    <circle cx="30" cy="36" r="4"/>
    <circle cx="40" cy="32" r="4"/>
    <circle cx="50" cy="36" r="4"/>
    <circle cx="54" cy="44" r="3.5"/>
  `),
  'heart.svg': wrap(`
    <path d="M40 58 C26 46 20 36 26 28 C31 22 40 26 40 26 C40 26 49 22 54 28 C60 36 54 46 40 58Z"/>
  `),
  'bow.svg': wrap(`
    <path d="M40 44 L28 34 L28 54 Z"/>
    <path d="M40 44 L52 34 L52 54 Z"/>
    <circle cx="40" cy="44" r="3"/>
    <path d="M28 38 C22 36 18 40 18 44"/>
    <path d="M52 38 C58 36 62 40 62 44"/>
  `),
  'strawberry.svg': wrap(`
    <path d="M40 22 L58 54 L22 54 Z"/>
    <path d="M34 22 Q40 18 46 22"/>
    <path d="M32 40 h4 M38 46 h4 M44 40 h4 M35 50 h4 M41 50 h4"/>
  `),
  'cherry.svg': wrap(`
    <circle cx="30" cy="50" r="9"/>
    <circle cx="52" cy="52" r="8"/>
    <path d="M30 41 Q40 26 52 44"/>
    <path d="M40 26 L40 20"/>
  `),
  'croissant.svg': wrap(`
    <path d="M18 52 Q40 12 62 52 Q48 58 40 56 Q32 58 18 52"/>
    <path d="M26 48 Q40 28 54 48"/>
  `),
  'bun.svg': wrap(`
    <ellipse cx="40" cy="48" rx="18" ry="13"/>
    <path d="M26 44 Q40 34 54 44"/>
    <path d="M28 50 Q40 56 52 50"/>
  `),
  'rodent.svg': wrap(`
    <ellipse cx="40" cy="46" rx="16" ry="12"/>
    <ellipse cx="26" cy="40" rx="5" ry="4"/>
    <circle cx="48" cy="42" r="1.5" fill="#c9a8b8" stroke="none"/>
    <path d="M54 44 L62 42"/>
  `),
  'leaf.svg': wrap(`
    <path d="M40 58 C24 48 22 30 40 20 C58 30 56 48 40 58Z"/>
    <path d="M40 22 L40 54"/>
  `),
  'snowflake.svg': wrap(`
    <path d="M40 16 V64 M16 40 H64"/>
    <path d="M24 24 L56 56 M56 24 L24 56"/>
    <circle cx="40" cy="40" r="2" fill="#c9a8b8" stroke="none"/>
  `),
  'sparkle.svg': wrap(`
    <path d="M40 18 V62 M22 40 H58"/>
    <path d="M30 28 L50 52 M50 28 L30 52"/>
  `),
};

await fs.mkdir(outDir, { recursive: true });
for (const [file, svg] of Object.entries(ICONS)) {
  await fs.writeFile(path.join(outDir, file), svg);
  console.log(file);
}
console.log(`→ ${outDir}`);