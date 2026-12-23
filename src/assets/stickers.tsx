/**
 * Hand-drawn sticker pack. Artwork is kept as SVG source because the same drawing is shown
 * in the drawer, painted on the canvas and exported to PDF. Lettering is listed separately:
 * an SVG used as an image cannot load web fonts, so the canvas paints it on top.
 */
export type StickerGroup = 'bows' | 'florals' | 'badges' | 'washi';

export interface StickerText {
  value: string;
  x: number;
  y: number;
  size: number;
  color: string;
  weight?: number;
  rotate?: number;
  rtl?: boolean;
}

export interface StickerArt {
  id: string;
  name: string;
  group: StickerGroup;
  width: number;
  height: number;
  art: string;
  text?: StickerText[];
}

export const STICKER_FONT = "'Quicksand', 'Cairo', sans-serif";

export const STICKER_GROUPS: { id: StickerGroup; label: string }[] = [
  { id: 'bows', label: 'Cute & bows' },
  { id: 'florals', label: 'Stars & florals' },
  { id: 'badges', label: 'Study badges' },
  { id: 'washi', label: 'Washi tapes' },
];

/* ---------------------------- building blocks ---------------------------- */

interface BowColors {
  light: string;
  mid: string;
  deep: string;
  line: string;
}

/** A soft ribbon bow centred on (0, 0), about 120 wide. */
function bow(c: BowColors, key: string): string {
  return `
  <defs>
    <linearGradient id="${key}l" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.light}"/><stop offset="1" stop-color="${c.mid}"/></linearGradient>
    <linearGradient id="${key}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.light}"/><stop offset="1" stop-color="${c.mid}"/></linearGradient>
  </defs>
  <path d="M-6 9C-12 24-22 36-37 47l15 0 6 13C-6 46 1 30 3 12zM6 9c6 15 16 27 31 38l-15 0-6 13C6 46-1 30-3 12z" fill="${c.deep}"/>
  <path d="M-3 0C-16-24-44-35-55-25c-9 9-9 36 0 46C-44 31-16 23-3 2z" fill="url(#${key}l)"/>
  <path d="M3 0C16-24 44-35 55-25c9 9 9 36 0 46C44 31 16 23 3 2z" fill="url(#${key}r)"/>
  <path d="M-10-3c-11-9-24-13-35-12M-10 5c-11 6-22 9-32 8M10-3c11-9 24-13 35-12M10 5c11 6 22 9 32 8" fill="none" stroke="${c.line}" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>
  <rect x="-11" y="-12" width="22" height="25" rx="9" fill="${c.light}" stroke="${c.line}" stroke-opacity=".4" stroke-width="1.6"/>
  <path d="M-4-6c-1 4-1 9 0 13" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/>`;
}

const PINK: BowColors = { light: '#FCC9D8', mid: '#F193B1', deep: '#E67A9D', line: '#CC5F84' };
const LILAC: BowColors = { light: '#E6DCFD', mid: '#BFA8F2', deep: '#A78BE4', line: '#8567CB' };
const GOLD: BowColors = { light: '#FDE7B0', mid: '#F4C04E', deep: '#E3A32C', line: '#BD8012' };

const HEART = 'M0 34C-42 8-46-14-34-26-22-37-6-32 0-17 6-32 22-37 34-26 46-14 42 8 0 34z';

const heart = (x: number, y: number, s: number, fill: string, rotate = 0): string =>
  `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${s})"><path d="${HEART}" fill="${fill}"/><path d="M-26-18c-4 4-4 10-1 15" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/></g>`;

/** Four-point sparkle centred on (x, y) with reach r. */
const sparkle = (x: number, y: number, r: number, fill: string): string => {
  const k = r * 0.16;
  return `<path d="M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}z" fill="${fill}"/>`;
};

/** Five-petal cherry blossom. */
function blossom(x: number, y: number, s: number, petal: string, edge: string, rotate = 0): string {
  const petals = [0, 72, 144, 216, 288]
    .map((a) => `<path transform="rotate(${a})" d="M0-3C-13-11-15-29-6-35L0-29 6-35C15-29 13-11 0-3z" fill="${petal}" stroke="${edge}" stroke-width="1.4"/>`)
    .join('');
  const stamens = [18, 90, 162, 234, 306]
    .map((a) => `<g transform="rotate(${a})"><path d="M0 0v-12" stroke="#D9658B" stroke-width="1.3"/><circle cy="-13" r="2" fill="#F4B740"/></g>`)
    .join('');
  return `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${s})">${petals}${stamens}<circle r="4" fill="#E88BA9"/></g>`;
}

const leaf = (x: number, y: number, s: number, rotate: number, fill = '#A9CBA4'): string =>
  `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${s})"><path d="M0 0C9-7 10-21 0-31-10-21-9-7 0 0z" fill="${fill}"/><path d="M0-3v-22" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity=".7"/></g>`;

/** Sun crest: a small disc, eight curling flames and eight slim rays. */
function sun(x: number, y: number, s: number): string {
  const spin = (offset: number, path: string): string =>
    [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<g transform="rotate(${a + offset})">${path}</g>`).join('');
  return `<g transform="translate(${x} ${y}) scale(${s})">
    ${spin(22.5, '<path d="M-3.6-24L0-47 3.6-24z" fill="#F9CF6B"/>')}
    ${spin(0, '<path d="M-8-22C-11-34-4-41 3-55 3-44 12-37 8-22z" fill="#F2AE30"/><path d="M-3-24c-2-8 1-13 4-20" fill="none" stroke="#FCE3A1" stroke-width="2" stroke-linecap="round"/>')}
    <circle r="23" fill="#FBD779" stroke="#E79D1C" stroke-width="2.4"/>
    <circle r="16" fill="none" stroke="#fff" stroke-width="2" opacity=".75"/>
    ${[0, 60, 120, 180, 240, 300].map((a) => `<path transform="rotate(${a})" d="M0-2.5C-4-6-3.6-11 0-14 3.6-11 4-6 0-2.5z" fill="#EFA526"/>`).join('')}
    <circle r="3" fill="#fff"/>
  </g>`;
}

/** Tape strip with torn ends. `pattern` is clipped to the strip. */
function tape(w: number, h: number, key: string, base: string, pattern: string): string {
  const teeth = 7;
  const step = h / teeth;
  let d = 'M0 0';
  d += `H${w}`;
  for (let i = 0; i < teeth; i++) d += `L${w - (i % 2 ? 0 : 5)} ${((i + 1) * step).toFixed(2)}`;
  d += `H0`;
  for (let i = teeth - 1; i >= 0; i--) d += `L${i % 2 ? 0 : 5} ${(i * step).toFixed(2)}`;
  d += 'z';
  return `<defs><clipPath id="${key}"><path d="${d}"/></clipPath></defs>
  <g clip-path="url(#${key})" opacity=".8"><rect width="${w}" height="${h}" fill="${base}"/>${pattern}<rect width="${w}" height="3" fill="#fff" opacity=".4"/><rect y="${h - 2.5}" width="${w}" height="2.5" fill="#000" opacity=".04"/></g>`;
}

const range = (from: number, to: number, by: number): number[] => {
  const out: number[] = [];
  for (let v = from; v <= to; v += by) out.push(v);
  return out;
};

/* ------------------------------ the collection ----------------------------- */

export const STICKERS: StickerArt[] = [
  { id: 'bow-pink', name: 'Pink bow', group: 'bows', width: 130, height: 100, art: `<g transform="translate(65 37)">${bow(PINK, 'bp')}</g>` },
  { id: 'bow-lavender', name: 'Lavender bow', group: 'bows', width: 130, height: 100, art: `<g transform="translate(65 37)">${bow(LILAC, 'bl')}</g>` },
  { id: 'bow-gold', name: 'Golden bow', group: 'bows', width: 130, height: 100, art: `<g transform="translate(65 37)">${bow(GOLD, 'bg')}</g>` },
  { id: 'heart', name: 'Heart', group: 'bows', width: 100, height: 90, art: heart(50, 46, 1.1, '#F193B1') },
  {
    id: 'hearts',
    name: 'Little hearts',
    group: 'bows',
    width: 120,
    height: 90,
    art: heart(42, 46, 0.72, '#F6A9C0', -12) + heart(86, 34, 0.44, '#C9B5F5', 14) + heart(88, 70, 0.3, '#F9CF6B', -6),
  },
  {
    id: 'letter',
    name: 'Love letter',
    group: 'bows',
    width: 120,
    height: 92,
    art: `<rect x="7" y="11" width="106" height="72" rx="10" fill="#FFF7F2" stroke="#EBB9C8" stroke-width="2.4"/>
      <path d="M9 19l45 33a10 10 0 0 0 12 0l45-33" fill="#FDE4EB" stroke="#EBB9C8" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M11 79l33-31M109 79L76 48" stroke="#EBB9C8" stroke-width="2" stroke-linecap="round"/>${heart(60, 52, 0.36, '#E8789C')}`,
  },
  {
    id: 'teacup',
    name: 'Warm tea',
    group: 'bows',
    width: 120,
    height: 110,
    art: `<path d="M46 32c-7-8 5-12-1-22M62 32c-7-8 5-12-1-22" fill="none" stroke="#DCCBE8" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M90 50c22-5 24 25-4 27" fill="none" stroke="#F0A9BE" stroke-width="7" stroke-linecap="round"/>
      <path d="M16 42h76c1 28-10 48-24 48H40C26 90 15 70 16 42z" fill="#FCD5E0"/>
      <ellipse cx="54" cy="42" rx="38" ry="8" fill="#FFF3EA"/><ellipse cx="54" cy="43" rx="31" ry="5" fill="#D99C6C"/>
      <path d="M22 56c2 14 8 24 14 29" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" opacity=".7"/>
      ${heart(56, 66, 0.3, '#E8789C')}<ellipse cx="54" cy="96" rx="44" ry="7" fill="#F6BACB"/>`,
  },

  { id: 'sun-crest', name: 'Golden sun', group: 'florals', width: 130, height: 130, art: sun(65, 65, 1.12) },
  {
    id: 'lantern',
    name: 'Floating lantern',
    group: 'florals',
    width: 110,
    height: 140,
    art: `<defs><radialGradient id="lg"><stop offset="0" stop-color="#FFE9A8" stop-opacity=".95"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient>
      <linearGradient id="lb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F6C2D4"/><stop offset=".55" stop-color="#FCD98A"/><stop offset="1" stop-color="#FFF0BF"/></linearGradient></defs>
      <circle cx="55" cy="72" r="54" fill="url(#lg)"/>
      <path d="M33 27C44 18 66 18 77 27L88 92c1 7-10 14-33 14s-34-7-33-14z" fill="url(#lb)" stroke="#E9A94A" stroke-width="2"/>
      <path d="M33 27C44 34 66 34 77 27" fill="none" stroke="#E9A94A" stroke-width="2"/>
      <ellipse cx="55" cy="96" rx="24" ry="6" fill="#FFF9E3"/><path d="M55 98c-6-5-3-10 0-15 3 5 6 10 0 15z" fill="#F29A2E"/>
      <g transform="translate(55 60) scale(.3)">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path transform="rotate(${a})" d="M-7-20C-9-32-3-38 2-50 3-40 11-33 7-20z" fill="#fff"/>`).join('')}<circle r="17" fill="#fff"/></g>
      ${sparkle(14, 30, 8, '#F7C95A')}${sparkle(98, 50, 6, '#F7C95A')}${sparkle(94, 122, 7, '#F4A9C0')}`,
  },
  { id: 'sparkles', name: 'Sparkles', group: 'florals', width: 100, height: 100, art: sparkle(42, 54, 36, '#F7C95A') + sparkle(80, 22, 16, '#F4A9C0') + sparkle(82, 78, 12, '#C4B0F4') },
  {
    id: 'star',
    name: 'Star',
    group: 'florals',
    width: 100,
    height: 100,
    art: `<path d="M50 11c3 0 4 2 6 6l8 17 19 3c8 1 9 6 4 11L73 62l3 19c1 8-3 11-10 7L50 79l-16 9c-7 4-11 1-10-7l3-19-14-14c-5-5-4-10 4-11l19-3 8-17c2-4 3-6 6-6z" fill="#FAD271" stroke="#EDAE3A" stroke-width="2.4" stroke-linejoin="round"/>
      <circle cx="40" cy="52" r="2.8" fill="#7A5B3A"/><circle cx="60" cy="52" r="2.8" fill="#7A5B3A"/><path d="M45 58q5 5 10 0" fill="none" stroke="#7A5B3A" stroke-width="2.4" stroke-linecap="round"/><circle cx="33" cy="59" r="4" fill="#F5A3A9" opacity=".7"/><circle cx="67" cy="59" r="4" fill="#F5A3A9" opacity=".7"/>`,
  },
  {
    id: 'moon',
    name: 'Sleepy moon',
    group: 'florals',
    width: 100,
    height: 100,
    art: `<path d="M62 12C36 10 14 30 16 56c2 24 24 38 46 32 8-2 14-6 19-12-24 4-42-10-43-30-1-16 9-29 24-34z" fill="#CDBCF7" stroke="#A78BE4" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M27 54q4 4 8 0" fill="none" stroke="#6E55A8" stroke-width="2.4" stroke-linecap="round"/><circle cx="26" cy="63" r="4" fill="#F5A9C4" opacity=".75"/>${sparkle(72, 38, 11, '#F7C95A')}${sparkle(86, 60, 6, '#F7C95A')}`,
  },
  { id: 'blossom', name: 'Cherry blossom', group: 'florals', width: 100, height: 100, art: blossom(50, 53, 1.22, '#FCD3DF', '#F0A2BA') },
  {
    id: 'blossom-branch',
    name: 'Blossom branch',
    group: 'florals',
    width: 140,
    height: 140,
    art: `<path d="M12 128C40 112 58 88 72 66S102 30 126 16M66 76c14 2 28-2 42 6" fill="none" stroke="#B08A78" stroke-width="4" stroke-linecap="round"/>
      ${leaf(34, 114, 0.7, -60)}${leaf(92, 44, 0.7, 62)}${leaf(100, 78, 0.62, 150)}
      ${blossom(58, 88, 0.66, '#FCD3DF', '#F0A2BA', 12)}${blossom(84, 50, 0.56, '#FDE2EA', '#F0A2BA', -20)}${blossom(112, 84, 0.52, '#FCD3DF', '#F0A2BA', 30)}
      <circle cx="122" cy="20" r="6" fill="#F3A9BF"/><circle cx="108" cy="30" r="4.5" fill="#F7C3D2"/>`,
  },
  {
    id: 'daisy',
    name: 'Daisy',
    group: 'florals',
    width: 100,
    height: 120,
    art: `<path d="M50 56c2 22 0 40-3 58" stroke="#8FB98B" stroke-width="4" stroke-linecap="round" fill="none"/>${leaf(49, 98, 0.8, 58)}${leaf(48, 106, 0.7, -56)}
      <g transform="translate(50 42)">${range(0, 330, 30).map((a) => `<ellipse transform="rotate(${a})" cy="-23" rx="7" ry="14" fill="#fff" stroke="#E7D9EE" stroke-width="1.3"/>`).join('')}<circle r="11" fill="#F7C95A" stroke="#EAA72F" stroke-width="1.6"/></g>`,
  },
  {
    id: 'tulips',
    name: 'Tulips',
    group: 'florals',
    width: 110,
    height: 130,
    art: `<path d="M55 58v64M30 66c2 24 12 40 24 54M82 66c-4 24-14 40-26 54" fill="none" stroke="#8FB98B" stroke-width="3.6" stroke-linecap="round"/>${leaf(50, 112, 1, -34)}${leaf(60, 112, 1, 34)}
      ${([[55, 38, '#F193B1', 0], [28, 48, '#C9B5F5', -14], [84, 48, '#F9CF6B', 14]] as const).map(([x, y, f, r]) => `<g transform="translate(${x} ${y}) rotate(${r})"><path d="M-15-18C-8-14-5-19 0-25 5-19 8-14 15-18 19 4 12 20 0 20S-19 4-15-18z" fill="${f}"/><path d="M0-22C-7-10-7 6 0 19 7 6 7-10 0-22z" fill="#fff" opacity=".28"/></g>`).join('')}`,
  },

  {
    id: 'badge-ashtar',
    name: 'أشطر مريومه',
    group: 'badges',
    width: 210,
    height: 84,
    art: `<path d="M24 10h162a16 16 0 0 1 16 16v32a16 16 0 0 1-16 16H24A16 16 0 0 1 8 58V26a16 16 0 0 1 16-16z" fill="#FDDCE6" stroke="#EE94B0" stroke-width="2.6"/>
      <rect x="14" y="16" width="182" height="52" rx="11" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="1 6" stroke-linecap="round"/>${sparkle(18, 14, 9, '#F7C95A')}${sparkle(196, 70, 8, '#C4B0F4')}`,
    text: [{ value: 'أشطر مريومه 💕', x: 105, y: 50, size: 23, color: '#B8446C', rtl: true }],
  },
  {
    id: 'badge-goodjob',
    name: 'Good Job Mimi!',
    group: 'badges',
    width: 200,
    height: 92,
    art: `<path d="M26 34L6 28l10 20-8 18 24-3zM174 34l20-6-10 20 8 18-24-3z" fill="#A78BE4"/>
      <rect x="22" y="16" width="156" height="54" rx="14" fill="#E9E0FE" stroke="#A78BE4" stroke-width="2.6"/><rect x="28" y="22" width="144" height="42" rx="9" fill="none" stroke="#fff" stroke-width="2"/>`,
    text: [{ value: 'Good Job Mimi! ✨', x: 100, y: 48.5, size: 15, color: '#6248A6' }],
  },
  {
    id: 'badge-important',
    name: 'Important!',
    group: 'badges',
    width: 160,
    height: 64,
    art: `<path d="M12 14l124-6 16 23-14 23L14 56z" fill="#F7A8A8" stroke="#E07A80" stroke-width="2.4" stroke-linejoin="round"/><circle cx="135" cy="31" r="5" fill="#fff" stroke="#E07A80" stroke-width="2"/>`,
    text: [{ value: 'Important!', x: 70, y: 39, size: 20, color: '#8E2F3B', rotate: -1 }],
  },
  {
    id: 'badge-tip',
    name: 'Exam Tip',
    group: 'badges',
    width: 150,
    height: 72,
    art: `<path d="M20 10h110a12 12 0 0 1 12 12v24a12 12 0 0 1-12 12H56L40 70l2-12H20A12 12 0 0 1 8 46V22a12 12 0 0 1 12-12z" fill="#FEF0C4" stroke="#EDB545" stroke-width="2.6" stroke-linejoin="round"/>`,
    text: [{ value: 'Exam Tip ⭐', x: 75, y: 41, size: 19, color: '#8C5D0B' }],
  },
  {
    id: 'badge-muhim',
    name: 'مهم جدًا',
    group: 'badges',
    width: 130,
    height: 70,
    art: `<path d="M65 5l14 7 16-3 9 13 15 7-3 14 6 12-14 7-9 9-16-2-15 6-15-6-15 2-9-9-15-7 6-12-3-14 15-7 9-13 16 3z" fill="#FDE0B2" stroke="#F0A92E" stroke-width="2.4" stroke-linejoin="round"/>`,
    text: [{ value: 'مهم جدًا!', x: 66, y: 43, size: 20, color: '#94530B', rtl: true }],
  },
  {
    id: 'badge-done',
    name: 'Done!',
    group: 'badges',
    width: 120,
    height: 60,
    art: `<rect x="6" y="8" width="108" height="44" rx="22" fill="#D9EFD9" stroke="#8CBF8F" stroke-width="2.6"/><circle cx="30" cy="30" r="13" fill="#8CBF8F"/><path d="M24 30l4.5 5 8-9" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    text: [{ value: 'Done!', x: 76, y: 36, size: 19, color: '#3E7443' }],
  },
  {
    id: 'badge-yougotthis',
    name: 'You’ve got this',
    group: 'badges',
    width: 190,
    height: 76,
    art: `<path d="M34 62c-18 2-28-12-22-25 4-9 14-12 22-9 4-14 24-20 36-10 12-12 36-10 42 4 14-8 34-2 36 12 18-2 30 10 24 22-4 8-14 9-22 7z" fill="#E3EEFC" stroke="#9DB9E8" stroke-width="2.6" stroke-linejoin="round"/>`,
    text: [{ value: 'You’ve got this', x: 95, y: 49, size: 18, color: '#45649C' }],
  },

  {
    id: 'washi-gingham',
    name: 'Pink gingham',
    group: 'washi',
    width: 300,
    height: 36,
    art: tape(300, 36, 'wg', '#FFF3F6', range(0, 300, 18).map((x) => `<rect x="${x}" width="9" height="36" fill="#F193B1" opacity=".45"/>`).join('') + range(0, 36, 18).map((y) => `<rect y="${y}" width="300" height="9" fill="#F193B1" opacity=".45"/>`).join('')),
  },
  {
    id: 'washi-dots',
    name: 'Lavender dots',
    group: 'washi',
    width: 300,
    height: 36,
    art: tape(300, 36, 'wd', '#DDD0FB', range(0, 19, 1).flatMap((i) => [`<circle cx="${8 + i * 16}" cy="10" r="3.2" fill="#fff"/>`, `<circle cx="${i * 16}" cy="26" r="3.2" fill="#fff"/>`]).join('')),
  },
  {
    id: 'washi-floral',
    name: 'Little florals',
    group: 'washi',
    width: 300,
    height: 40,
    art: tape(300, 40, 'wf', '#FFF6E3', range(0, 7, 1).map((i) => blossom(20 + i * 42, i % 2 ? 26 : 15, 0.36, '#F9BFD0', '#EE94B0', i * 20) + leaf(40 + i * 42, i % 2 ? 18 : 30, 0.42, i % 2 ? 70 : -70)).join('')),
  },
  {
    id: 'washi-stripes',
    name: 'Golden stripes',
    group: 'washi',
    width: 300,
    height: 32,
    art: tape(300, 32, 'ws', '#FFF4D2', range(-40, 300, 16).map((x) => `<path d="M${x} 32l32-32h8l-32 32z" fill="#F7C95A" opacity=".7"/>`).join('')),
  },
  {
    id: 'washi-hearts',
    name: 'Tiny hearts',
    group: 'washi',
    width: 300,
    height: 34,
    art: tape(300, 34, 'wh', '#FBD0DD', range(0, 11, 1).map((i) => `<g transform="translate(${14 + i * 26} ${i % 2 ? 20 : 15}) scale(.2) rotate(${i % 2 ? 10 : -10})"><path d="${HEART}" fill="#fff"/></g>`).join('')),
  },
  {
    id: 'washi-stars',
    name: 'Night sky',
    group: 'washi',
    width: 300,
    height: 36,
    art: tape(300, 36, 'wn', '#B9A9E8', range(0, 12, 1).map((i) => sparkle(12 + i * 25, i % 3 === 0 ? 11 : i % 3 === 1 ? 25 : 17, i % 2 ? 7 : 4.5, i % 2 ? '#FDE8AE' : '#fff')).join('')),
  },
];

const byId = new Map(STICKERS.map((s) => [s.id, s]));
export const stickerById = (id: string): StickerArt | undefined => byId.get(id);

/** Standalone SVG source. `scale` sets the raster size browsers use when it is an image. */
export function stickerSvg(sticker: StickerArt, scale: number): string {
  const { width, height, art } = sticker;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * scale}" height="${height * scale}">${art}</svg>`;
}

/** A sticker shown in the interface, lettering included. */
export function StickerView({ sticker, className }: { sticker: StickerArt; className?: string }) {
  return (
    <svg viewBox={`0 0 ${sticker.width} ${sticker.height}`} className={className} aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: sticker.art }} />
      {sticker.text?.map((t) => (
        <text
          key={t.value}
          transform={`translate(${t.x} ${t.y}) rotate(${t.rotate ?? 0})`}
          textAnchor="middle"
          direction={t.rtl ? 'rtl' : 'ltr'}
          fontFamily={STICKER_FONT}
          fontWeight={t.weight ?? 700}
          fontSize={t.size}
          fill={t.color}
        >
          {t.value}
        </text>
      ))}
    </svg>
  );
}
