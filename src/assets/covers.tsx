import type { ReactNode } from 'react';
import type { CoverId } from '../types';

export interface CoverDesign {
  id: CoverId;
  name: string;
  /** Spine and label accent suggested for this cover. */
  accent: string;
  art: ReactNode;
}

const many = (count: number, make: (i: number) => ReactNode): ReactNode[] => Array.from({ length: count }, (_, i) => make(i));

function Bow({ x, y, scale, light, mid, deep }: { x: number; y: number; scale: number; light: string; mid: string; deep: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M-6 9C-14 40-30 66-52 88l22-3 9 20C-4 78 4 44 4 12zM6 9c8 31 24 57 46 79l-22-3-9 20C4 78-4 44-4 12z" fill={deep} />
      <path d="M-3 0C-16-24-44-35-55-25c-9 9-9 36 0 46C-44 31-16 23-3 2z" fill={mid} />
      <path d="M3 0C16-24 44-35 55-25c9 9 9 36 0 46C44 31 16 23 3 2z" fill={mid} />
      <path d="M-10-3c-11-9-24-13-35-12M-10 5c-11 6-22 9-32 8M10-3c11-9 24-13 35-12M10 5c11 6 22 9 32 8" fill="none" stroke={deep} strokeWidth="2" strokeLinecap="round" />
      <rect x="-11" y="-12" width="22" height="25" rx="9" fill={light} />
    </g>
  );
}

function Star4({ x, y, r, fill, opacity = 1 }: { x: number; y: number; r: number; fill: string; opacity?: number }) {
  const k = r * 0.15;
  return (
    <path
      d={`M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}z`}
      fill={fill}
      opacity={opacity}
    />
  );
}

/** The golden sun crest used on the cover and in the shelf header. */
export function SunCrest({ x = 0, y = 0, scale = 1, soft = false }: { x?: number; y?: number; scale?: number; soft?: boolean }) {
  const flame = soft ? '#F6C667' : '#F0AC33';
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      {many(8, (i) => (
        <path key={`r${i}`} transform={`rotate(${i * 45 + 22.5})`} d="M-3-25L0-50 3-25z" fill="#FAD681" />
      ))}
      {many(8, (i) => (
        <path key={`f${i}`} transform={`rotate(${i * 45})`} d="M-8-22C-12-35-4-43 3-59 3-46 13-38 8-22z" fill={flame} />
      ))}
      <circle r="23" fill="#FCDD8B" stroke={flame} strokeWidth="2.4" />
      {many(6, (i) => (
        <path key={`p${i}`} transform={`rotate(${i * 60})`} d="M0-3C-4-7-4-12 0-16 4-12 4-7 0-3z" fill={flame} />
      ))}
      <circle r="3" fill="#fff" />
    </g>
  );
}

export function Lantern({ x, y, scale = 1, opacity = 1 }: { x: number; y: number; scale?: number; opacity?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} opacity={opacity}>
      <circle r="34" fill="#FFE6A0" opacity=".28" />
      <circle r="23" fill="#FFE6A0" opacity=".35" />
      <path d="M-11-18C-5-22 5-22 11-18L16 14c0 4-6 7-16 7s-16-3-16-7z" fill="#FBD07A" />
      <path d="M-11-18C-5-14 5-14 11-18" fill="none" stroke="#E5A23C" strokeWidth="1.4" />
      <ellipse cy="15" rx="11" ry="3.4" fill="#FFF7DC" />
    </g>
  );
}

function PressedFlower({ x, y, scale, petal, core, petals = 6, turn = 0 }: { x: number; y: number; scale: number; petal: string; core: string; petals?: number; turn?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale})`}>
      {many(petals, (i) => (
        <g key={i} transform={`rotate(${(i * 360) / petals})`}>
          <path d="M0-4C-13-13-13-33 0-41 13-33 13-13 0-4z" fill={petal} opacity=".88" />
          <path d="M0-10v-22" stroke="#fff" strokeWidth="1.4" opacity=".6" />
        </g>
      ))}
      <circle r="7" fill={core} />
      <circle r="3" fill="#fff" opacity=".55" />
    </g>
  );
}

function Sprig({ x, y, scale, turn, color }: { x: number; y: number; scale: number; turn: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale})`}>
      <path d="M0 0C4-36-2-70 4-108" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" />
      {many(6, (i) => (
        <g key={i} transform={`translate(${i % 2 ? 1 : 2} ${-14 - i * 16})`}>
          <path d="M0 0C12-3 20-12 20-24 8-22 1-12 0 0z" fill={color} opacity=".8" />
          <path d="M0 0C-12-3-20-12-20-24-8-22-1-12 0 0z" fill={color} opacity=".62" />
        </g>
      ))}
    </g>
  );
}

const HEART = 'M0 12C-15 3-16-6-12-10-8-14-2-12 0-6 2-12 8-14 12-10 16-6 15 3 0 12z';

/** Cover artwork on a 300 by 400 board. The middle band is kept calm for the title label. */
export const COVERS: CoverDesign[] = [
  {
    id: 'ribbon',
    name: 'Pastel ribbon bow',
    accent: '#F193B1',
    art: (
      <>
        <rect width="300" height="400" fill="#FBDCE6" />
        {many(13, (i) => (
          <rect key={i} x={i * 24} width="12" height="400" fill="#FDE8EF" />
        ))}
        <rect y="58" width="300" height="32" fill="#F3A5BD" />
        <rect y="62" width="300" height="2" fill="#fff" opacity=".6" />
        <rect y="84" width="300" height="2" fill="#fff" opacity=".6" />
        <Bow x={156} y={74} scale={1.1} light="#FCCFDB" mid="#F08FAD" deep="#DF7296" />
      </>
    ),
  },
  {
    id: 'sun',
    name: 'Golden sun & starlight',
    accent: '#F4C04E',
    art: (
      <>
        <defs>
          <linearGradient id="cover-dusk" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7565B0" />
            <stop offset=".55" stopColor="#B08CC9" />
            <stop offset="1" stopColor="#F4B5C4" />
          </linearGradient>
        </defs>
        <rect width="300" height="400" fill="url(#cover-dusk)" />
        {many(26, (i) => (
          <circle key={i} cx={(i * 83 + 21) % 300} cy={(i * 47 + 13) % 230} r={i % 3 ? 1.2 : 2} fill="#FFF3CF" opacity={i % 2 ? 0.85 : 0.5} />
        ))}
        <SunCrest x={150} y={112} scale={1.3} />
        <Star4 x={42} y={70} r={11} fill="#FDE6A8" />
        <Star4 x={258} y={56} r={8} fill="#FDE6A8" />
        <Lantern x={56} y={318} scale={0.95} />
        <Lantern x={248} y={300} scale={0.7} opacity={0.9} />
        <Lantern x={196} y={362} scale={0.55} opacity={0.85} />
        <Lantern x={112} y={372} scale={0.42} opacity={0.75} />
      </>
    ),
  },
  {
    id: 'gingham',
    name: 'Blush gingham',
    accent: '#EE94B0',
    art: (
      <>
        <rect width="300" height="400" fill="#FFF7F8" />
        {many(8, (i) => (
          <rect key={`v${i}`} x={i * 40 + 10} width="20" height="400" fill="#F4A6BC" opacity=".5" />
        ))}
        {many(10, (i) => (
          <rect key={`h${i}`} y={i * 40 + 10} width="300" height="20" fill="#F4A6BC" opacity=".5" />
        ))}
        <circle cx="150" cy="96" r="46" fill="#FFF9FA" />
        <circle cx="150" cy="96" r="40" fill="none" stroke="#EE94B0" strokeWidth="1.6" strokeDasharray="1 6" strokeLinecap="round" />
        <path transform="translate(150 98) scale(1.9)" d={HEART} fill="#E67A9D" />
      </>
    ),
  },
  {
    id: 'florals',
    name: 'Pressed florals',
    accent: '#A9CBA4',
    art: (
      <>
        <rect width="300" height="400" fill="#FFFAEF" />
        <Sprig x={64} y={148} scale={1} turn={-16} color="#9DBE98" />
        <Sprig x={226} y={160} scale={1.1} turn={18} color="#B4CBA2" />
        <Sprig x={40} y={392} scale={0.85} turn={12} color="#B4CBA2" />
        <Sprig x={262} y={394} scale={0.9} turn={-12} color="#9DBE98" />
        <PressedFlower x={148} y={92} scale={1.2} petal="#F3A9BF" core="#EFB03E" />
        <PressedFlower x={88} y={136} scale={0.62} petal="#C5B2F3" core="#F3C766" petals={5} turn={20} />
        <PressedFlower x={212} y={60} scale={0.66} petal="#F9CE80" core="#D98A4B" petals={8} />
        <PressedFlower x={92} y={352} scale={0.8} petal="#C5B2F3" core="#F3C766" turn={10} />
        <PressedFlower x={208} y={356} scale={0.7} petal="#F6BFCE" core="#EFB03E" petals={5} />
      </>
    ),
  },
  {
    id: 'lavender',
    name: 'Lavender dreams',
    accent: '#A78BE4',
    art: (
      <>
        <defs>
          <linearGradient id="cover-lavender" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F0EBFF" />
            <stop offset="1" stopColor="#CDBDF6" />
          </linearGradient>
        </defs>
        <rect width="300" height="400" fill="url(#cover-lavender)" />
        <path d="M176 44c-38-2-68 26-66 62 2 34 34 54 66 45 11-3 20-9 27-17-34 6-60-14-61-43-1-22 13-40 34-47z" fill="#fff" opacity=".92" />
        <Star4 x={202} y={84} r={15} fill="#F7CF6C" />
        <Star4 x={232} y={124} r={7} fill="#fff" />
        <Star4 x={72} y={70} r={8} fill="#fff" />
        <path d="M0 338c26-24 56-20 74-4 20-26 62-26 80 2 20-22 56-20 70 2 22-16 54-12 76 8v54H0z" fill="#fff" opacity=".6" />
        <path d="M0 366c30-18 60-14 82 2 24-22 60-20 82 2 24-18 58-14 74 4 20-12 42-10 62 2v24H0z" fill="#fff" opacity=".85" />
      </>
    ),
  },
  {
    id: 'cream',
    name: 'Minimal warm cream',
    accent: '#E3B98A',
    art: (
      <>
        <rect width="300" height="400" fill="#FFFAF0" />
        <rect x="20" y="18" width="262" height="364" rx="12" fill="none" stroke="#E9CDA6" strokeWidth="1.6" />
        <rect x="26" y="24" width="250" height="352" rx="8" fill="none" stroke="#E9CDA6" strokeWidth=".8" />
        <path d="M151 128c0-26 4-44-2-66M150 100c-14-2-22-12-22-26 14 2 22 12 22 26zM151 88c12-3 20-12 20-25-13 2-20 12-20 25zM150 122c-12-1-21-9-23-21 13 0 21 8 23 21zM151 114c12-1 20-9 22-20-12 0-20 8-22 20z" fill="none" stroke="#C99A62" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path transform="translate(150 348) scale(.7)" d={HEART} fill="none" stroke="#D88BA0" strokeWidth="2.4" />
      </>
    ),
  },
  {
    id: 'lantern',
    name: 'Lantern lake',
    accent: '#F2B441',
    art: (
      <>
        <defs>
          <linearGradient id="cover-lake" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#4F4A86" />
            <stop offset=".62" stopColor="#8C78B4" />
            <stop offset=".63" stopColor="#6F639F" />
            <stop offset="1" stopColor="#4C4780" />
          </linearGradient>
        </defs>
        <rect width="300" height="400" fill="url(#cover-lake)" />
        {([[78, 74, 1.25, 1], [214, 52, 0.95, 1], [150, 120, 0.8, 0.95], [252, 128, 0.62, 0.9], [38, 148, 0.55, 0.85], [184, 24, 0.45, 0.8], [110, 28, 0.4, 0.75]] as const).map(([x, y, s, o]) => (
          <Lantern key={`${x}-${y}`} x={x} y={y} scale={s} opacity={o} />
        ))}
        {many(9, (i) => (
          <path key={i} d={`M${30 + ((i * 71) % 230)} ${274 + i * 13}h${18 + ((i * 13) % 26)}`} stroke="#FBD07A" strokeWidth="2.4" strokeLinecap="round" opacity={0.6 - i * 0.04} />
        ))}
      </>
    ),
  },
  {
    id: 'hearts',
    name: 'Tiny hearts',
    accent: '#E67A9D',
    art: (
      <>
        <rect width="300" height="400" fill="#FFF1F3" />
        {many(48, (i) => {
          const row = Math.floor(i / 6);
          const x = 28 + (i % 6) * 50 + (row % 2 ? 22 : 0);
          return (
            <path key={i} transform={`translate(${x} ${30 + row * 49}) rotate(${i % 2 ? 12 : -10}) scale(.62)`} d={HEART} fill={['#F3A3BA', '#D9C8FA', '#FAD58A'][(i + row) % 3]} />
          );
        })}
      </>
    ),
  },
];

export const coverById = (id: CoverId): CoverDesign => COVERS.find((c) => c.id === id) ?? COVERS[0]!;

export function CoverArt({ id, className }: { id: CoverId; className?: string }) {
  return (
    <svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      {coverById(id).art}
    </svg>
  );
}
