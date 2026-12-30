import type { ReactNode } from 'react';
import { RoadCar } from './RoadCar';
import { RoadHero } from './RoadHero';

const bombUrl = './games/mines-bomb.webp';
const capUrl = './games/mines-cap.webp';

/** Постеры лобби «Игры», 300×440. Низ темнеет под названием, важное держим выше y = 290. */
function Poster({ children }: { children: ReactNode }) {
  return <svg viewBox="0 -22 300 440" preserveAspectRatio="xMidYMid slice" aria-hidden>{children}</svg>;
}

/** Лучи из точки. */
function Rays({ x, y, fill, n = 12, opacity = 1 }: { x: number; y: number; fill: string; n?: number; opacity?: number }) {
  return (
    <g fill={fill} opacity={opacity} transform={`translate(${x} ${y})`}>
      {Array.from({ length: n }, (_, i) => <path key={i} d="M0 0L-52 -520H52Z" transform={`rotate(${(i * 360) / n + 8})`} />)}
    </g>
  );
}

const SPARK = 'M0-14Q2-2 14 0 2 2 0 14-2 2-14 0-2-2 0-14Z';
const Sparks = ({ at, fill = '#fff' }: { at: [number, number, number][]; fill?: string }) => <>{at.map(([x, y, s]) => <path key={`${x}-${y}`} d={SPARK} fill={fill} transform={`translate(${x} ${y}) scale(${s})`} />)}</>;

/** Картинка с мягкой тенью под ней. */
function Pic({ href, x, y, size, rotate = 0 }: { href: string; x: number; y: number; size: number; rotate?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <ellipse cy={size * 0.5} rx={size * 0.36} ry={size * 0.07} fill="#000" opacity="0.22" transform={`rotate(${-rotate})`} />
      <image href={href} x={-size / 2} y={-size / 2} width={size} height={size} />
    </g>
  );
}

export function RoadArt() {
  return (
    <Poster>
      <defs>
        <linearGradient id="ga-night" x2="0" y2="1"><stop stopColor="#1b1450" /><stop offset="1" stopColor="#5b3fb8" /></linearGradient>
        <linearGradient id="ga-beam" x2="0" y2="1"><stop stopColor="#fff3b0" stopOpacity=".85" /><stop offset="1" stopColor="#fff3b0" stopOpacity="0" /></linearGradient>
      </defs>
      <rect x="-200" y="-100" width="700" height="600" fill="url(#ga-night)" />
      <Sparks at={[[30, 34, 0.5], [92, 18, 0.35], [262, 30, 0.55], [214, 62, 0.35], [150, 40, 0.3]]} fill="#ffe9a3" />
      <circle cx="240" cy="66" r="24" fill="#ffe9a3" /><circle cx="250" cy="59" r="20" fill="#251a62" />
      <path d="M-200 130V92H-6V66H26V96H52V54H86V104H112V80H142V110H176V72H206V100H232V84H264V108H500V130Z" fill="#160f42" />
      <path d="M10 78h6v7h-6zM62 66h6v7h-6zM72 82h6v7h-6zM120 92h6v7h-6zM184 84h6v7h-6zM240 96h6v7h-6zM252 96h6v7h-6z" fill="#ffd021" />
      <path d="M-200 126H500V500H-200Z" fill="#39427c" />
      <path d="M-200 126H500" stroke="#8f9be0" strokeWidth="6" />
      <g fill="#fff" opacity="0.92">{[-3, -2, -1, 0, 1, 2, 3].map((i) => <path key={i} d={`M${132 + i * 44} 214H${162 + i * 44}L${176 + i * 76} 420H${118 + i * 76}Z`} />)}</g>
      <path d="M18 176L-40 350H96L52 176ZM250 158L214 330H352L284 158Z" fill="url(#ga-beam)" />
      <g transform="translate(46 122) scale(1.05)"><RoadCar variant={3} /></g>
      <g transform="translate(256 100) scale(1.05)"><RoadCar variant={0} /></g>
      <ellipse cx="152" cy="316" rx="66" ry="12" fill="#000" opacity="0.35" />
      <g transform="translate(150 318) scale(.41) translate(-334 -634)"><RoadHero /></g>
      <Pic href="./prizes/gem.webp" x={52} y={296} size={62} rotate={-14} />
      <Pic href="./prizes/ring.webp" x={250} y={292} size={62} rotate={12} />
    </Poster>
  );
}

export function UpgradeArt() {
  return (
    <Poster>
      <defs>
        <radialGradient id="ga-up" cy=".36"><stop stopColor="#8ff0ff" /><stop offset=".45" stopColor="#1f8bff" /><stop offset="1" stopColor="#1232a8" /></radialGradient>
        <linearGradient id="ga-arrow" x2="0" y2="1"><stop stopColor="#fff2a6" /><stop offset=".4" stopColor="#ffd021" /><stop offset="1" stopColor="#f39a00" /></linearGradient>
      </defs>
      <rect x="-200" y="-100" width="700" height="600" fill="url(#ga-up)" />
      <Rays x={150} y={136} fill="#fff" opacity={0.16} />
      <circle cx="150" cy="136" r="104" fill="none" stroke="#fff" strokeWidth="10" />
      <circle cx="150" cy="136" r="88" fill="#0d2a94" fillOpacity="0.5" stroke="#0b2380" strokeWidth="20" />
      <circle cx="150" cy="136" r="88" fill="none" stroke="#ffd021" strokeWidth="20" pathLength="100" strokeDasharray="38 100" transform="rotate(-160 150 136)" />
      <path d="M205 58l24-20 4 32z" fill="#fff" stroke="#0b2380" strokeWidth="5" strokeLinejoin="round" />
      <Pic href="./prizes/gem.webp" x={150} y={134} size={152} rotate={-8} />
      <path d="M116 352C190 344 228 312 232 262L212 264 244 214 278 258 258 260C254 330 200 372 120 372Z" fill="url(#ga-arrow)" stroke="#fff" strokeWidth="6" strokeLinejoin="round" />
      <Pic href="./prizes/bear.webp" x={82} y={278} size={118} rotate={8} />
      <Sparks at={[[34, 40, 1], [268, 128, 0.7], [30, 176, 0.6], [196, 30, 0.5], [262, 190, 0.8], [168, 238, 0.7]]} />
    </Poster>
  );
}

export function ArenaArt() {
  return (
    <Poster>
      <defs>
        <radialGradient id="ga-ball" cx=".38" cy=".32"><stop stopColor="#fffbe0" /><stop offset=".4" stopColor="#ffd021" /><stop offset="1" stopColor="#f08c00" /></radialGradient>
        <linearGradient id="ga-tail" x1="1" x2="0"><stop stopColor="#ffd021" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <g stroke="#fff" strokeWidth="7" strokeLinejoin="round">
        <path d="M-200 -80H176L150 168L-200 214Z" fill="#2f8bff" />
        <path d="M176 -80H500V120L150 168Z" fill="#ff4f86" />
        <path d="M150 168L500 120V500H196Z" fill="#9a5cff" />
        <path d="M150 168L196 500H-200V214Z" fill="#12b98f" />
      </g>
      <Rays x={150} y={168} fill="#fff" opacity={0.13} n={14} />
      {(
        [
          ['А', 58, 62, '#1c66cc'],
          ['М', 246, 58, '#cf2c62'],
          ['К', 48, 274, '#0a8a69'],
          ['Д', 256, 268, '#7437d6'],
        ] as const
      ).map(([name, x, y, fill]) => (
        <g key={name} transform={`translate(${x} ${y})`}>
          <circle r="32" fill={fill} stroke="#fff" strokeWidth="5" />
          <text y="11" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="30" style={{ fontFamily: 'var(--fat)' }}>{name}</text>
        </g>
      ))}
      <Pic href="./prizes/cup.webp" x={150} y={164} size={150} />
      <path d="M92 116Q150 74 214 128L200 148Q148 100 92 116Z" fill="url(#ga-tail)" opacity="0.9" />
      <circle cx="214" cy="140" r="22" fill="url(#ga-ball)" stroke="#fff" strokeWidth="5" />
      <Sparks at={[[150, 40, 0.9], [22, 148, 0.6], [276, 176, 0.7], [104, 232, 0.6], [196, 246, 0.8]]} />
    </Poster>
  );
}

export function MinesArt() {
  /** Клетка поля в перспективе. */
  const tile = (x: number, y: number, open: boolean) => (
    <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
      <rect x="-34" y="-24" width="68" height="58" rx="15" fill={open ? '#3d0a68' : '#4d1191'} />
      <rect x="-34" y="-32" width="68" height="58" rx="15" fill={open ? '#52108a' : '#b267ff'} />
      {!open && <rect x="-28" y="-29" width="56" height="9" rx="4.500" fill="#fff" opacity="0.4" />}
    </g>
  );
  return (
    <Poster>
      <defs>
        <radialGradient id="ga-mine" cy=".38"><stop stopColor="#ffd98a" /><stop offset=".28" stopColor="#ff7a3c" /><stop offset=".62" stopColor="#8a1fc4" /><stop offset="1" stopColor="#3a0b78" /></radialGradient>
      </defs>
      <rect x="-200" y="-100" width="700" height="600" fill="url(#ga-mine)" />
      <Rays x={150} y={140} fill="#ffe25a" opacity={0.22} />
      <g transform="rotate(-9 150 260)">
        {[218, 290, 362].flatMap((y, r) => [-2, -1, 0, 1, 2].map((c) => tile(150 + c * 76, y, (r === 0 && c === 0) || (r === 1 && c === -1) || (r === 0 && c === 1))))}
      </g>
      <Pic href={capUrl} x={74} y={286} size={92} rotate={-12} />
      <Pic href={capUrl} x={238} y={196} size={78} rotate={14} />
      <path d="M150 20l16 34 34-18-8 38 40-2-28 28H96L68 72l40 2-8-38 34 18Z" fill="#fff" opacity="0.5" />
      <Pic href={bombUrl} x={142} y={138} size={178} rotate={-6} />
      <Sparks at={[[40, 50, 0.9], [262, 44, 1.1], [30, 160, 0.6], [272, 122, 0.6], [206, 262, 0.8]]} fill="#fff2a6" />
    </Poster>
  );
}
